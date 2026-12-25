import { buildCompactMap } from '@/lib/pdf/quote-match';

type TextRange = { start: number; end: number };

export type ConsistencyFinding = {
  level: 'medium' | 'info';
  title: string;
  first: TextRange;
  second: TextRange;
  conflict: string;
  advice: string;
};

const digitValues = new Map(
  ['零〇', '一壹', '二贰貳两兩', '三叁參', '四肆', '五伍', '六陆陸', '七柒', '八捌', '九玖']
    .flatMap((forms, value) => [...forms].map((form) => [form, BigInt(value)] as const)),
);
const zero = BigInt(0);
const one = BigInt(1);
const ten = BigInt(10);
const hundred = BigInt(100);
const thousand = BigInt(1_000);
const tenThousand = BigInt(10_000);
const hundredMillion = BigInt(100_000_000);
const smallUnits: Record<string, bigint> = { 十: ten, 拾: ten, 百: hundred, 佰: hundred, 千: thousand, 仟: thousand };
const chineseDigits = '零〇一二两三四五六七八九十百千萬万億亿壹贰貳兩叁參肆伍陆陸柒捌玖拾佰仟';

function chineseInteger(raw: string): bigint {
  const text = raw.replaceAll('萬', '万').replaceAll('億', '亿');
  for (const [unit, scale] of [['亿', hundredMillion], ['万', tenThousand]] as const) {
    const index = text.indexOf(unit);
    if (index !== -1) return chineseInteger(text.slice(0, index)) * scale + chineseInteger(text.slice(index + 1));
  }

  let total = zero;
  let digits: bigint | undefined;
  for (const char of text) {
    const value = digitValues.get(char);
    if (value !== undefined) {
      digits = (digits ?? zero) * ten + value;
    } else {
      total += (digits ?? one) * smallUnits[char]!;
      digits = undefined;
    }
  }
  return total + (digits ?? zero);
}

const ordinalNumber = String.raw`[\d０-９${chineseDigits}]{1,8}`;
const heading = String.raw`附件(?:${ordinalNumber}|[：:])|附录|补充协议[：:]|(?:填写|签订|使用)说明[：:]?|第 *${ordinalNumber} *[章节]`;
const labels = [
  `第 *${ordinalNumber} *条`,
  `[${chineseDigits}]{1,8}[、．.]`,
  `[（(]${ordinalNumber}[）)]`,
  String.raw`[\d０-９]{1,3}(?:[．.][\d０-９]{1,3}){1,4}(?=[^\S\r\n]*[\p{Script=Han}])`,
  String.raw`[\d０-９]{1,3}[、．.](?![\d０-９])`,
].join('|');
// PDF 可能把“附件：”与第一项合到同一行，仍让第一项进入冒号后的编号重置逻辑。
const numbering = new RegExp(
  String.raw`(?:^|(?<=[。；;])|(?<=^[^\S\r\n]*附件[：:]))[^\S\r\n]*(?:(?<boundary>${heading})|(?<marker>${labels}))(?![0-9０-９]|[.．][0-9０-９])`, 'gmu',
);

type Ordinal = { number: number; range: TextRange };

const bodyHeading = new RegExp(String.raw`^[^\S\r\n]*(?:一、\s*基本信息|第 *${ordinalNumber} *条)`, 'mu');

const sectionHeading = /说明|目录|名词(?:术语)?解释|术语(?:解释|定义)?|释义|附件(?:[一二三四五六七八九十\d]+)?|附录|补充协议(?:内容)?|第[一二三四五六七八九十]+部分|基本信息|甲方权利与义务|乙方权利与义务|丙方权利与义务|双方权利与义务|协议解除|合同解除|附则|其他约定|其他事项|特别约定|签署页|签字盖章页|签约委托书|知情同意书|双方约定|备注|补充约定|另行约定|约定事项|就业协议|三方协议/u;

function recentHeading(text: string) {
  // 竖排标题可能被逐字拆行，页码和装饰线不应打断标题。
  return text.split(/[\r\n]+/u)
    .map(line => line.replace(/\s+/gu, ''))
    .filter(line => line.length > 0 && line.length <= 24 && !/^(?:[—\-–\d]+|第?\d+页)$/u.test(line)
      && !/^[\p{P}\p{S}]+$/u.test(line) && !/[。；;，,、：:！!？?]/u.test(line))
    .slice(-8).join('');
}

function checkNumbering(text: string, allowGap = true): ConsistencyFinding[] {
  const findings: ConsistencyFinding[] = [];
  const sequences = new Map<string, { last?: Ordinal; seen: Map<number, TextRange> }>();
  function resetList(style: string) {
    if (style === 'section') sequences.delete('section');
    else {
      sequences.delete('list');
      sequences.delete('item');
    }
  }
  let newChapter = false;
  let reportedDuplicate = false;
  let lastLineEnd = 0;
  const firstHeading = text.search(bodyHeading);
  const bodyStart = firstHeading > 0 && /^\s*(?:(?:使用|填写|签订)?说明|目录|名词(?:术语)?解释)/mu.test(text.slice(0, firstHeading))
    ? firstHeading : 0;
  for (const match of text.matchAll(numbering)) {
    if (match.index < bodyStart) continue;
    const { marker, boundary } = match.groups!;
    if (boundary) {
      if (/^第/u.test(boundary)) {
        newChapter = true;
        for (const style of sequences.keys()) if (style !== 'article') sequences.delete(style);
      } else {
        sequences.clear();
        newChapter = false;
      }
      continue;
    }
    if (!marker) continue;

    const end = match.index + match[0].length;
    // 只检查两条编号行之间的独立标题，避免把上一条正文当成章节边界。
    const between = text.slice(lastLineEnd, match.index);
    if (end > lastLineEnd) {
      const newline = text.indexOf('\n', end);
      lastLineEnd = newline < 0 ? text.length : newline;
    }
    const start = end - marker.length;
    const rest = text.slice(end, end + 24);
    const normalized = marker.normalize('NFKC').replace(/\s+/gu, '');
    let style = 'list';
    let ordinal = normalized.replace(/[第条()、.]/gu, '');
    if (normalized.startsWith('第')) {
      if (/^[^\S\r\n]*(?:的|中|至|所述|所列|所载|规定的|约定的)/u.test(rest)) continue;
      for (const key of sequences.keys()) if (key !== 'article' && key !== 'section') sequences.delete(key);
      style = 'article';
    } else if (normalized.startsWith('(')) {
      style = 'item';
    } else if (/^[\d]+(?:\.\d+)+$/u.test(normalized)) {
      if (/^[^\S\r\n]*(?:[年月日]|万元|元|亿元|%|％)/u.test(rest)) continue;
      const parts = normalized.split('.');
      ordinal = parts.pop()!;
      style = `decimal:${parts.join('.')}`;
      sequences.delete('item');
      sequences.delete('list');
    } else if (!/^\d/u.test(normalized)) {
      style = 'section';
      for (const key of sequences.keys()) if (key !== 'article' && key !== 'section') sequences.delete(key);
    } else {
      sequences.delete('item');
    }
    const isList = style === 'section' || style === 'list' || style === 'item';
    if (isList && between && sectionHeading.test(recentHeading(between))) resetList(style);
    // A heading still starts a new list, but its own number is not a clause.
    const line = rest.split(/[\r\n]/u, 1)[0]!.trim();
    if (line.length <= 8 && !/\p{P}/u.test(line)) {
      // A skipped heading between two clauses is not evidence of a numbering gap.
      const sequence = sequences.get(style);
      if (sequence) delete sequence.last;
      continue;
    }
    const number = /^\d+$/u.test(ordinal) ? Number(ordinal) : Number(chineseInteger(ordinal));
    if (!Number.isSafeInteger(number) || number < 1) continue;

    if (number === 1 && isList) {
      // 短章节中不能重复使用上次起号之前的标题，否则会漏掉同章重复。
      const from = sequences.get(style)?.seen.get(1)?.end ?? 0;
      const recent = text.slice(Math.max(from, start - 240), start);
      if (sectionHeading.test(recentHeading(recent).slice(-60))) resetList(style);
    }

    if (style === 'article') {
      if (newChapter && number === 1) sequences.delete(style);
      newChapter = false;
    } else if (number === 1 && (style === 'list' || style === 'item')) {
      const lead = text.slice(Math.max(0, start - 100), start).split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^\d+$/u.test(line)).at(-1) ?? '';
      if (/[：:]$|^[甲乙丙]方$/u.test(lead)) sequences.delete(style);
    }

    const excerpt = /^[^\r\n。；;]{0,18}/u.exec(rest)![0].trimEnd();
    const range = { start, end: end + excerpt.length };
    const sequence = sequences.get(style) ?? { seen: new Map<number, TextRange>() };
    const duplicate = sequence.seen.get(number);
    if (duplicate && !reportedDuplicate) {
      reportedDuplicate = true;
      findings.push({
        level: 'info', title: '条款编号重复', first: duplicate, second: range,
        conflict: '同一组条款使用了相同编号。',
        advice: '为两处条款分配不同编号，并同步更新引用这些条款的位置。',
      });
    } else if (allowGap && !duplicate && sequence.last && number > sequence.last.number + 1) {
      findings.push({
        level: 'info', title: '条款编号跳号', first: sequence.last.range, second: range,
        conflict: '这两条相邻条款的编号不连续。',
        advice: '核对是否漏列条款，再补齐缺失条款或连续编号，并更新正文的引用。',
      });
    }
    sequence.seen.set(number, duplicate ?? range);
    sequence.last = { number, range };
    sequences.set(style, sequence);
  }
  return findings;
}

const chineseDigit = '[零〇壹贰貳叁參肆伍陆陸柒捌玖]';
const fraction = String.raw`(?:${chineseDigit}角)?(?:[零〇]?${chineseDigit}分)?`;
// 必须以数字起头（零/一/十/壹/伍…），不能从「万/亿」起匹配，避免把「5万元」里的「万元」当成独立大写金额。
const upperInteger = '[零〇一二两兩三四五六七八九十百千壹贰貳叁參肆伍陆陸柒捌玖拾佰仟][零〇一二两兩三四五六七八九十百千壹贰貳叁參肆伍陆陸柒捌玖拾佰仟万萬亿億]{0,31}';
const arabicDigit = '[0-9０-９]';
// 阿拉伯数字 + 中文单位（5万元整、5.5万元、50,000.00元整），按完整金额解析。
const arabicUpper = String.raw`(?<!${arabicDigit})(?:${arabicDigit}{1,3}(?:[,，]${arabicDigit}{3}){1,5}|${arabicDigit}{1,18})(?:[.．]${arabicDigit}{1,2})?[万萬亿億]?[元圆圓][整正]?`;
const uppercase = String.raw`(?:${upperInteger}[元圆圓]${fraction}[整正]?|${arabicUpper}|(?:${chineseDigit}角(?:[零〇]?${chineseDigit}分)?|${chineseDigit}分)[整正]?)`;
const lowercase = String.raw`(?<!${arabicDigit})[¥￥]?(?:${arabicDigit}{1,3}(?:[,，]${arabicDigit}{3}){1,5}|${arabicDigit}{1,18})(?:[.．]${arabicDigit}{1,2})?(?:[万萬亿億]?[元圆圓])?[整正]?(?!${arabicDigit}|[,.，．]${arabicDigit})`;
const upperLabel = '[（(]?大写[）)]?[:：]?';
const lowerLabel = '[（(]?小写[）)]?[:：]?';
const upperAmount = `(?<upper>${uppercase})`;
const lowerAmount = `(?<lower>${lowercase})`;
const sameAmount = [
  `${upperAmount}[（(](?:人民币)?(?:${lowerLabel}(?:人民币)?)?${lowerAmount}[）)]`,
  `${lowerAmount}[（(](?:人民币)?(?:${upperLabel}(?:人民币)?)?${upperAmount}[）)]`,
  `${upperLabel}(?:人民币)?${upperAmount}[,，、/；;]?(?:人民币)?${lowerLabel}(?:人民币)?${lowerAmount}`,
  `${lowerLabel}(?:人民币)?${lowerAmount}[,，、/；;]?(?:人民币)?${upperLabel}(?:人民币)?${upperAmount}`,
].map((pattern) => new RegExp(pattern, 'dgu'));

function uppercaseCents(amount: string): bigint {
  const [integer, fraction] = amount.replace(/[整正]$/u, '').split(/[元圆圓]/u);
  const decimal = fraction ?? integer!;
  const jiao = decimal.match(/(.)角/u)?.[1];
  const fen = decimal.match(/(.)分/u)?.[1];
  return (fraction !== undefined ? chineseInteger(integer!) * hundred : zero)
    + (jiao ? chineseInteger(jiao) * ten : zero)
    + (fen ? chineseInteger(fen) : zero);
}

function lowercaseCents(amount: string): bigint {
  const [integer, fraction = ''] = amount.normalize('NFKC').replace(/[^0-9.]/gu, '').split('.');
  const scale = /[亿億]/u.test(amount) ? hundredMillion : /[万萬]/u.test(amount) ? tenThousand : one;
  return (BigInt(integer!) * hundred + BigInt(fraction.padEnd(2, '0'))) * scale;
}

function arabicUpperCents(amount: string): bigint {
  const text = amount.normalize('NFKC').replace(/[整正]$/u, '');
  const match = text.match(/^([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*([万萬亿億])?\s*[元圆圓]$/u);
  if (!match) return BigInt(-1);
  const unit = match[2] ?? '';
  const scale = /[亿億]/u.test(unit) ? hundredMillion : /[万萬]/u.test(unit) ? tenThousand : one;
  const [integer, decimal = ''] = match[1]!.replace(/,/g, '').split('.');
  return (BigInt(integer!) * hundred + BigInt(decimal.padEnd(2, '0'))) * scale;
}

function upperCents(amount: string) {
  return /^[0-9０-９]/u.test(amount.normalize('NFKC')) ? arabicUpperCents(amount) : uppercaseCents(amount);
}

function checkAmounts(text: string): ConsistencyFinding[] {
  const { compact, map } = buildCompactMap(text);
  const findings: ConsistencyFinding[] = [];
  const seen = new Set<number>();
  for (const pattern of sameAmount) {
    for (const match of compact.matchAll(pattern)) {
      const { upper, lower } = match.groups!;
      const { upper: upperRange, lower: lowerRange } = match.indices!.groups!;
      if (upperCents(upper!) === lowercaseCents(lower!)) continue;
      // 两边都带「元」时，正反两种写法可能同时命中同一对金额。
      const [a, b] = [upperRange!, lowerRange!].sort(([first], [second]) => first - second);
      if (seen.has(a![1])) continue;
      seen.add(a![1]);
      findings.push({
        level: 'medium', title: '金额大小写不一致',
        first: { start: map[a![0]]!, end: map[a![1] - 1]! + 1 },
        second: { start: map[b![0]]!, end: map[b![1] - 1]! + 1 },
        conflict: '同一笔款项的大写和小写金额不同。',
        advice: '核对这笔款项的实际金额，再把大写和小写改为同一数值。',
      });
    }
  }
  return findings;
}

export function findStructuralConflicts(fullText: string, options?: { numberingGap?: boolean }): ConsistencyFinding[] {
  return [...checkNumbering(fullText, options?.numberingGap), ...checkAmounts(fullText)];
}
