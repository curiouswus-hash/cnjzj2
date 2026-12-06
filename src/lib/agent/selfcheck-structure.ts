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
const numbering = new RegExp(
  String.raw`(?:^|(?<=[。；;]))[^\S\r\n]*(?:(?<boundary>${heading})|(?<marker>${labels}))(?![0-9０-９]|[.．][0-9０-９])`, 'gmu',
);

type Ordinal = { number: number; range: TextRange };

function checkNumbering(text: string): ConsistencyFinding[] {
  const findings: ConsistencyFinding[] = [];
  const sequences = new Map<string, { last?: Ordinal; seen: Map<number, TextRange> }>();
  let newChapter = false;
  for (const match of text.matchAll(numbering)) {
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
    const number = /^\d+$/u.test(ordinal) ? Number(ordinal) : Number(chineseInteger(ordinal));
    if (!Number.isSafeInteger(number) || number < 1) continue;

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
    if (duplicate) {
      findings.push({
        level: 'info', title: '条款编号重复', first: duplicate, second: range,
        conflict: '同一组条款使用了相同编号。',
        advice: '为两处条款分配不同编号，并同步更新引用这些条款的位置。',
      });
    } else if (sequence.last && number > sequence.last.number + 1) {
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
const upperInteger = '[零〇壹贰貳叁參肆伍陆陸柒捌玖拾佰仟万萬亿億]{1,32}';
const uppercase = String.raw`(?:${upperInteger}[元圆圓]${fraction}|(?:${chineseDigit}角(?:[零〇]?${chineseDigit}分)?|${chineseDigit}分))[整正]?`;
const arabicDigit = '[0-9０-９]';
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

function checkAmounts(text: string): ConsistencyFinding[] {
  const { compact, map } = buildCompactMap(text);
  const findings: ConsistencyFinding[] = [];
  const seen = new Set<number>();
  for (const pattern of sameAmount) {
    for (const match of compact.matchAll(pattern)) {
      const { upper, lower } = match.groups!;
      const { upper: upperRange, lower: lowerRange } = match.indices!.groups!;
      if (uppercaseCents(upper!) === lowercaseCents(lower!)) continue;
      const firstStart = upperRange![0];
      if (seen.has(firstStart)) continue;
      seen.add(firstStart);
      const [a, b] = [upperRange!, lowerRange!].sort(([first], [second]) => first - second);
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

export function findStructuralConflicts(fullText: string): ConsistencyFinding[] {
  return [...checkNumbering(fullText), ...checkAmounts(fullText)];
}
