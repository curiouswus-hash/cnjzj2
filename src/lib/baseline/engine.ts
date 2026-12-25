import { dedupeContractClauses, segmentContractClauses } from './segment';
import type { Baseline, BaselineClause, BaselineDiff, BaselineResult, ContractClause, DiffSegment } from './types';

const gap = -0.35;
const minMatch = 0.45;
const unchanged = 0.88;

function normalize(text: string) {
  return text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
}

function trigrams(text: string) {
  const chars = Array.from(normalize(text));
  const grams = new Set<string>();
  for (let i = 0; i + 2 < chars.length; i++) grams.add(chars[i]! + chars[i + 1]! + chars[i + 2]!);
  return grams;
}

function similarity(a: Set<string>, b: Set<string>) {
  let common = 0;
  for (const gram of a) if (b.has(gram)) common++;
  return common / (a.size + b.size - common || 1);
}

type Alignment = { original?: BaselineClause; user?: ContractClause; score: number };

function align(originals: BaselineClause[], users: ContractClause[]): Alignment[] {
  const a = originals.map(({ text }) => trigrams(text));
  const b = users.map(({ quote }) => trigrams(quote));
  const scores = a.map((left) => b.map((right) => similarity(left, right)));
  const dp = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i + j) * gap));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const score = scores[i - 1]![j - 1]!;
      dp[i]![j] = Math.max(dp[i - 1]![j]! + gap, dp[i]![j - 1]! + gap,
        score >= minMatch ? dp[i - 1]![j - 1]! + score : -Infinity);
    }
  }

  const pairs: Alignment[] = [];
  let i = a.length;
  let j = b.length;
  while (i || j) {
    const score = scores[i - 1]?.[j - 1] ?? 0;
    if (score >= minMatch && dp[i]![j] === dp[i - 1]![j - 1]! + score) {
      pairs.push({ original: originals[--i], user: users[--j], score });
    } else if (j && (!i || dp[i]![j] === dp[i]![j - 1]! + gap)) {
      pairs.push({ user: users[--j], score: 0 });
    } else {
      pairs.push({ original: originals[--i], score: 0 });
    }
  }
  return pairs.reverse();
}

export function diffChars(before: string, after: string): DiffSegment[] {
  const a = Array.from(before);
  const b = Array.from(after);
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? 1 + lcs[i + 1]![j + 1]! : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const parts: DiffSegment[] = [];
  function append(type: DiffSegment['type'], text: string) {
    const last = parts[parts.length - 1];
    if (last?.type === type) last.text += text;
    else parts.push({ type, text });
  }
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      append('same', a[i++]!);
      j++;
    } else if (i < a.length && (j === b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      append('removed', a[i++]!);
    } else {
      append('added', b[j++]!);
    }
  }
  return parts;
}

const burdens = ['违约金', '服务期', '单方解除', '提前解除', '试用期', '户口', '报到时间', '竞业', '赔偿', '无条件', '放弃', '不得', '必须', '须在', '延长', '扣', '押金',
  '租金', '保证金', '退租', '转租', '维修', '滞纳金', '逾期'];
const benefits = ['补贴', '补助', '奖金', '承诺落户', '协助落户', '办理落户', '承诺解决落户', '培训', '晋升', '带薪', '双休', '加班费', '保险',
  '免租', '减租', '退还', '提前通知', '补偿'];
const protections = ['甲方应', '不得', '有权', '协助', '社保', '生效', '双方签字', '对方同意', ...benefits];
const topics: Record<string, string> = {
  须在: '履行期限', 必须: '强制性要求', 不得: '行为限制', 扣: '款项扣减', 放弃: '权利放弃',
  延长: '期限延长', 无条件: '无条件履行', 甲方应: '甲方义务', 有权: '权利约定',
};

// Only infer a numeric direction when the label, unit and surrounding text agree.
function amountChange(before: string, after: string, reference: string): Pick<BaselineDiff, 'direction' | 'reason'> | undefined {
  const pattern = /(违约金|实习报酬|租金|保证金|每日万分之)(?:为)?(?:人民币)?(\d+(?:\.\d+)?|[零一二三四五六七八九壹贰叁肆伍陆柒捌玖])([万千百]?元|(?=的|[，。；]|$))/u;
  const read = (text: string) => {
    const compact = text.normalize('NFKC').replace(/\s/gu, '');
    const match = compact.match(pattern);
    if (!match || (!match[3] && match[1] !== '每日万分之')) return;
    const token = match[2]!;
    const digit = Math.max('零一二三四五六七八九'.indexOf(token), '零壹贰叁肆伍陆柒捌玖'.indexOf(token));
    const value = digit < 0 ? Number(token) : digit;
    return { label: match[1], value, rest: compact.replace(pattern, '$1#$3') };
  };
  const a = read(before);
  const b = read(after);
  if (!a || !b || a.rest !== b.rest || a.value === b.value) return;
  const higher = b.value > a.value;
  const label = a.label === '每日万分之' ? '每日费率' : a.label;
  return {
    direction: (a.label === '实习报酬' ? !higher : higher) ? 'more_burden' : 'less_burden',
    reason: `相对${reference}，${label}${higher ? '提高' : '降低'}，请核对金额、计算方式和承担方。`,
  };
}

function assess(type: BaselineDiff['type'], before: string, after: string, reference: string, target: string): Pick<BaselineDiff, 'direction' | 'reason'> {
  const oldText = normalize(before);
  const newText = normalize(after);
  // Count changes across LCS boundaries, e.g. 甲乙双方签字 → 甲方签字 retains 方签字.
  const added = (term: string) => newText.split(term).length > oldText.split(term).length;
  const removed = (term: string) => oldText.split(term).length > newText.split(term).length;
  if (type === 'missing') {
    return protections.some(removed)
      ? { direction: 'more_burden', reason: `${reference}有该约定，${target}未体现，可能减少对你的保护。` }
      : { direction: 'neutral', reason: `${reference}有该约定，${target}未体现，影响需结合其他条款判断。` };
  }
  const positive = type === 'added' ? benefits : protections;
  const prefix = type === 'added' ? `${reference}无此约定；` : `相对${reference}，`;
  const changes = [
    [burdens.filter(added), '新增', 'more_burden', '可能加重乙方义务'],
    [positive.filter(removed), '删减', 'more_burden', '可能减少乙方保障'],
    [positive.filter(added), '新增', 'less_burden', '可能增加乙方保障'],
    [burdens.filter(removed), '删减', 'less_burden', '可能减轻乙方义务'],
  ] as const;
  for (const [terms, action, direction, effect] of changes) {
    if (!terms.length) continue;
    const subjects = terms.map((term) => topics[term] ?? term).join('、');
    return { direction, reason: prefix + action + '内容涉及' + subjects + '，' + effect + '。' };
  }
  return { direction: 'neutral', reason: prefix + '暂未发现乙方义务或保障有明确增减。' };
}

function describe({ original, user, score }: Alignment, reference: string, target: string, detectSmallEdits?: boolean): BaselineDiff {
  const before = original?.text ?? '';
  const after = user?.quote ?? '';
  const type = !original ? 'added' : !user ? 'missing' : 'modified';
  const label = { added: '新增', modified: '改写', missing: '缺失' }[type];
  const sentence = (after || before).replace(/\s/gu, '').split(/[。；！？]/u)[0]!;
  const title = user?.section === 'remarks' && type === 'added'
    ? label + sentence.split('：')[0]!.slice(0, 16)
    : label + '：' + sentence;
  let assessment = assess(type, before, after, reference, target);
  if (detectSmallEdits) {
    // The signer may be 丙方 in a three-party internship agreement.
    assessment.reason = assessment.reason.replace('乙方', '签约方');
    if (type === 'modified' && assessment.direction === 'neutral') {
      assessment = amountChange(before, after, reference) ?? assessment;
    }
  }
  return {
    id: original?.id ?? 'added-' + user!.quoteRange.start,
    type, title: title.slice(0, 40),
    confidence: type === 'modified' && score < 0.7 ? 'medium' : 'high',
    ...assessment,
    baselineClause: original && {
      id: original.id, article: original.article, text: before,
      ...(original.quoteRange && { quoteRange: original.quoteRange }),
    },
    userClause: user && { article: user.article, quote: after, quoteRange: user.quoteRange },
    segments: type === 'modified' ? diffChars(before, after)
      : [{ type: user ? 'added' : 'removed', text: after || before }],
  };
}

export function diffContract(
  fullText: string,
  baseline: Baseline,
  options: {
    clauses?: ContractClause[]; reference?: string; target?: string; detectSmallEdits?: boolean;
    normalizeEdit?: (text: string) => string;
  } = {},
): BaselineResult {
  const { clauses, ...metadata } = baseline;
  const users = dedupeContractClauses(options.clauses ?? segmentContractClauses(fullText));
  const reference = options.reference ?? '示范文本';
  const target = options.target ?? '你的合同';
  const normalizeEdit = options.normalizeEdit ?? normalize;
  // Repeated text can have high set similarity despite an implausible length.
  // Exclude these low-confidence pairs before allocating the character LCS table.
  const diffs = users.length ? align(clauses, users).filter(({ score, original, user }) => {
    const changed = !original || !user || normalizeEdit(original.text) !== normalizeEdit(user.quote);
    return (score < unchanged || (options.detectSmallEdits && changed))
      && (!original || !user || original.text.length * user.quote.length <= 1_000_000);
  }).map(pair => describe(pair, reference, target, options.detectSmallEdits)) : [];
  const summary = {
    baselineName: baseline.name, baselineVersion: baseline.version, baselineSource: baseline.source,
    added: 0, modified: 0, missing: 0, moreBurden: 0, lessBurden: 0, neutral: 0,
  };
  for (const { type, direction } of diffs) {
    summary[type]++;
    if (direction === 'more_burden') summary.moreBurden++;
    else if (direction === 'less_burden') summary.lessBurden++;
    else summary.neutral++;
  }
  return { baseline: metadata, summary, diffs };
}
