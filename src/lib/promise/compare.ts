import { calcProbationLimit } from '@/lib/tools/calculators';
import {
  PROMISE_FIELDS, type CompareStatus, type PromiseComparison, type PromiseFieldKey,
  type PromiseRow, type PromiseSeverity, type PromiseTerms,
} from './types';

const compact = (s: string) => s.normalize('NFKC').replace(/\s+/g, '');
const digits = '零一二三四五六七八九';
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const aliases: Record<string, string> = {
  〇: '零', 壹: '一', 贰: '二', 两: '二', 叁: '三', 肆: '四', 伍: '五', 陆: '六',
  柒: '七', 捌: '八', 玖: '九', 拾: '十', 佰: '百', 仟: '千', 萬: '万', 圆: '元',
};

function numericText(value: string) {
  return compact(value).replace(/[〇壹贰两叁肆伍陆柒捌玖拾佰仟萬圆]/g, c => aliases[c]!)
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
}

function numberOf(token: string): number {
  if (token.includes('万')) {
    const [high, low] = token.split('万');
    return numberOf(high!) * 10000 + (low ? numberOf(low) : 0);
  }
  if (/^\d/.test(token)) return Number(token);
  let total = 0;
  let current = 0;
  for (const c of token) {
    const unit = units[c];
    if (unit) {
      total += (current || 1) * unit;
      current = 0;
    } else {
      current = current * 10 + digits.indexOf(c);
    }
  }
  return total + current;
}

function months(value: string) {
  // Calendar years and months in a date are not durations.
  const text = numericText(value).replace(/[0-9零一二三四五六七八九]{4}年(?:[0-9一二三四五六七八九十]+月)?/g, '');
  if (/无固定期限|一定工作任务|[0-9一二三四五六七八九十](?:至|到|[-~—])/.test(text)) return null;
  const token = /(\d+(?:\.\d+)?|[零一二三四五六七八九十百千]+|半)(年半?|个?月)/g;
  const match = token.exec(text);
  if (!match) return null;
  const n = match[1] === '半' ? 0.5 : numberOf(match[1]!);
  let total = n;
  if (match[2]!.startsWith('年')) {
    total = n * 12 + (match[2] === '年半' ? 6 : 0);
    const extra = token.exec(text);
    if (extra?.index === match.index + match[0].length && extra[2]!.endsWith('月')) {
      total += numberOf(extra[1]!);
    }
  }
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

function amount(value: string) {
  const text = numericText(value);
  if (/[至~～—-]/.test(text)) return null;
  const money = /(?:(\d+(?:\.\d+)?万?|[零一二三四五六七八九十百千]+(?:万[零一二三四五六七八九十百千]*)?)(?:元|$))|(\d+(?:\.\d+)?万|[零一二三四五六七八九十百千]+万[零一二三四五六七八九十百千]*)/g;
  const amounts = new Set<number>();
  for (const m of text.matchAll(money)) {
    const n = Math.round(numberOf((m[1] ?? m[2])!) * 100) / 100;
    if (Number.isFinite(n)) amounts.add(n);
  }
  return amounts.size === 1 ? [...amounts][0]! : null;
}

function payBasis(value: string) {
  const s = compact(value);
  const period = /年薪|年工资|每年|\/年/.test(s) ? '年' : /日薪|每天|每日|\/[天日]/.test(s) ? '日'
    : /时薪|每小时|\/小时/.test(s) ? '小时' : '月';
  const tax = s.match(/税前|税后/)?.[0];
  return { period, tax, trial: s.includes('试用期') };
}

function judgement(status: CompareStatus, severity: PromiseSeverity, explanation: string, question?: string) {
  return { status, severity, explanation, question };
}

const match = (reason = '两份文件的约定一致。') => judgement('match', 'none', reason);
const negativeHukou = /不承诺|不解决|不予解决|迁回原籍/;

function insuranceText(value: string) {
  return value.replace(/按(?:照)?国家(?:有关|相关)?规定|依法/g, '')
    .replace(/甲方|为乙方/g, '').replace(/社会保险费?/g, '社保').replace(/。$/, '');
}

function compareField(key: PromiseFieldKey, label: string, a: string, b: string) {
  if (!a && !b) return judgement('unknown', 'none', '两份文件均未写明。');
  const burden = key === 'servicePeriod' || key === 'penalty';
  if (key === 'hukou' && negativeHukou.test(compact(a)) && (!b || negativeHukou.test(compact(b)))) {
    return match('三方已明确不承诺落户，劳动合同未作承诺，二者不冲突。');
  }
  if (key === 'other' && (!a || !b)) return judgement('unknown', 'info', '仅一份文件写明其他约定，请核对原文。');
  if (!a) {
    if (burden || key === 'probation') {
      const n = key === 'penalty' ? null : months(b);
      const term = n == null ? b : `${n} 个月`;
      return judgement('new_burden', burden ? 'high' : 'medium', `三方未约定${label}，劳动合同新增 ${term}。`,
        `三方未约定${label}，劳动合同为 ${term}，依据是什么？`);
    }
    return judgement('unknown', 'info', '三方未明确，以劳动合同为准。');
  }
  if (!b) {
    if (burden) return judgement('different', 'medium', '三方有约定，劳动合同未写，需确认是否仍需履行。',
      `三方约定的${label}（${a}）在劳动合同中未写明，是否仍需履行？`);
    if (key === 'probation') return judgement('better', 'info', '劳动合同未写试用期，请确认是否取消。', '劳动合同未写试用期，是否确认入职即转正？');
    if (key === 'hukou') return judgement('missing', 'high', '三方的落户承诺未在劳动合同中体现。',
      '三方约定了落户安排，劳动合同未体现，入职后如何落实？');
    return judgement('missing', key === 'salary' ? 'high' : 'medium', `三方约定了${label}，劳动合同未写明。`,
      `三方约定的${label}为“${a}”，能否补充到劳动合同中？`);
  }

  const x = compact(a);
  const y = compact(b);
  const details = `三方为 ${a}，劳动合同为 ${b}`;
  if (x === y) return match();
  if (key === 'socialInsurance' && insuranceText(x) === insuranceText(y)) {
    return match('两份文件的社保缴纳约定一致。');
  }
  if (key === 'position' || key === 'location' || key === 'reportDate') {
    if (x.includes(y) || y.includes(x)) return match('两份文件的表述相同或相互包含。');
    return judgement('different', 'medium', details + '，需确认是否协商一致。', details + '，是否属于协商变更？请书面确认。');
  }
  if (key === 'hukou') {
    if (negativeHukou.test(y)) return judgement('downgrade', 'high', '三方有落户承诺，劳动合同改为不承诺。',
      '三方约定了落户安排，劳动合同却未承诺，入职后如何落实？');
    if (negativeHukou.test(x)) return judgement('better', 'info', '劳动合同新增落户安排，请核对办理条件。');
  }

  if (key === 'salary' || burden || key === 'probation' || key === 'contractTerm') {
    const money = key === 'salary' || key === 'penalty';
    const parse = money ? amount : months;
    const before = parse(a);
    const after = parse(b);
    if (before == null || after == null) {
      return judgement('different', key === 'contractTerm' ? 'info' : 'medium', details + '，无法直接比较，请核对口径。');
    }
    if (key === 'salary') {
      const basis = payBasis(a);
      const next = payBasis(b);
      if (basis.period !== next.period || basis.trial !== next.trial || (basis.tax && next.tax && basis.tax !== next.tax)) {
        return judgement('different', 'medium', details + '，请核对计薪口径。');
      }
      if (after === before) return match(`两份文件的${basis.period}薪均为 ${before} 元。`);
      if (after < before) return judgement('downgrade', 'high', `三方约定 ${a}，劳动合同为 ${b}，差额需书面确认。`,
        `三方约定${basis.period}薪 ${before} 元，劳动合同写 ${after} 元，差额如何补发或调整？`);
      return judgement('better', 'info', details + '，劳动报酬提高。', '劳动合同提高了报酬，能否书面确认新的薪资标准？');
    }
    if (before === after) return match(`两份文件的${label}均为 ${before} ${money ? '元' : '个月'}。`);
    if (key === 'contractTerm') return judgement('different', 'info', details + '，请核对合同期限。', `三方约定合同期限为 ${a}，劳动合同为 ${b}，以哪个为准？`);
    if (after < before) return judgement('better', 'info', details + `，${label}${money ? '降低' : '缩短'}。`,
      `劳动合同中的${label}调整为 ${b}，能否书面确认按新约定执行？`);
    return judgement('downgrade', 'high', details + `，${label}${money ? '增加' : '延长'}，需书面确认。`,
      key === 'probation' ? `三方约定试用期 ${before} 个月，劳动合同为 ${after} 个月，以哪个为准？`
        : `三方约定${label} ${a}，劳动合同为 ${b}，依据是什么？`);
  }
  return judgement('different', key === 'socialInsurance' || key === 'workHours' ? 'medium' : 'info',
    details + '，请核对具体约定。');
}

function checkLimit(result: ReturnType<typeof judgement>, labor: PromiseTerms) {
  const term = compact(labor.contractTerm.value ?? '');
  const isOpenEnded = /无固定期限/.test(term);
  const isTaskBased = /一定工作任务/.test(term);
  const contractTermMonths = months(term);
  const { maxMonths } = calcProbationLimit({ contractType: 'labor', contractTermMonths, isOpenEnded, isTaskBased });
  if (maxMonths == null) return { ...result, explanation: result.explanation + '合同期限未明确，无法核对法定上限。' };
  const trial = months(labor.probation.value!);
  if (trial == null || trial <= maxMonths) return result;
  const duration = isTaskBased ? '以完成一定工作任务为期限' : isOpenEnded ? '无固定期限' : `期限 ${contractTermMonths} 个月`;
  const prefix = result.status === 'match' ? '两份文件的试用期约定一致，但' : result.explanation;
  return judgement('downgrade', 'high',
    prefix + `按劳动合同${duration}，法定试用期上限为 ${maxMonths} 个月（《劳动合同法》第十九条），约定的 ${trial} 个月超过法定上限。`,
    `劳动合同${duration}，试用期 ${trial} 个月超过法定上限 ${maxMonths} 个月，如何调整？`);
}

export function comparePromiseTerms(tripartite: PromiseTerms, labor: PromiseTerms): PromiseComparison {
  const counts = { high: 0, medium: 0, info: 0, none: 0, unclear: 0 };
  const questions: Record<PromiseSeverity, string[]> = { high: [], medium: [], info: [], none: [] };
  const rows = PROMISE_FIELDS.map(({ key, label }): PromiseRow => {
    const comparable = (term: string | null) => {
      const value = term?.trim() ?? '';
      // An explicit statement of omission can still be useful evidence in the UI.
      return key === 'hukou' && /未(?:明确)?约定|未作约定|未涉及/.test(compact(value)) ? '' : value;
    };
    const a = comparable(tripartite[key].value);
    const b = comparable(labor[key].value);
    const result = compareField(key, label, a, b);
    const { question, ...row } = key === 'probation' && b ? checkLimit(result, labor) : result;
    counts[row.severity]++;
    if (row.severity === 'none' && row.status === 'unknown') counts.unclear++;
    if (row.status !== 'match' && row.status !== 'unknown') {
      questions[row.severity].push(question ?? '劳动合同与三方约定不一致的地方，以哪份为准？请书面说明。');
    }
    return { key, label, tripartite: tripartite[key], labor: labor[key], ...row };
  });
  const { high, medium } = counts;
  const headline = high > 0
    ? (medium > 0 ? `发现 ${high} 处高危、${medium} 处需核对，建议入职前书面确认` : `发现 ${high} 处需要重点确认，建议入职前书面确认`)
    : medium > 0 ? `有 ${medium} 处需要核对` : '未发现明显缩水，仍需核对空白、附件与口头承诺';
  return { rows, ...counts, headline, questions: [...new Set([...questions.high, ...questions.medium, ...questions.info])].slice(0, 5) };
}

const statusLabels = {
  match: '一致', better: '更好', different: '不一致',
  missing: '劳动合同缺失', new_burden: '新增负担', unknown: '未明确',
};

export function promiseStatusLabel(row: Pick<PromiseRow, 'key' | 'status' | 'explanation'>): string {
  if (row.status !== 'downgrade') return statusLabels[row.status];
  switch (row.key) {
    case 'probation': return row.explanation.includes('超过法定上限') ? '超过法定上限' : '试用期延长';
    case 'salary': return '报酬降低';
    case 'penalty': return '违约金提高';
    case 'servicePeriod': return '服务期延长';
    case 'hukou': return '落户承诺缩水';
    default: return '可能更不利';
  }
}

export function splitRows(rows: readonly PromiseRow[]) {
  const visible: PromiseRow[] = [];
  const remaining: PromiseRow[] = [];
  for (const row of rows) {
    if (row.severity === 'high' || row.severity === 'medium' || row.status === 'different' || row.status === 'missing') {
      visible.push(row);
    } else {
      remaining.push(row);
    }
  }
  return { visible, remaining };
}
