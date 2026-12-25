import { buildCompactMap } from '@/lib/pdf/quote-match';
import { calcLateRentPenalty, ToolInputError } from '@/lib/tools/calculators';

export type QuoteRef = { quote: string };
export type LedgerValue<T> = { value: T | null; ref?: QuoteRef; note?: string };
export type PaymentCycle = 'month' | 'quarter' | 'halfYear' | 'year';
export type LeaseLedger = {
  monthlyRent: LedgerValue<number>;
  depositAmount: LedgerValue<number>;
  depositMonthsCap: LedgerValue<number>;
  termMonths: LedgerValue<number>;
  startDate: LedgerValue<string>;
  endDate: LedgerValue<string>;
  paymentCycle: LedgerValue<PaymentCycle>;
  paymentDay: LedgerValue<number>;
  firstPayment: LedgerValue<'signing' | 'beforeStart'>;
  freeRentDays: LedgerValue<number>;
  increasePercent: LedgerValue<number>;
  lateRatePerTenThousand: LedgerValue<number>;
  depositReturnWorkdays: LedgerValue<number>;
  checkoutDays: LedgerValue<number>;
  noticeDays: LedgerValue<number>;
  fees: { name: string; bearer: 'tenant' | 'landlord' | 'unknown'; ref?: QuoteRef }[];
  repairRef?: QuoteRef;
};

export type PlanNode = {
  id: string;
  kind: 'signing' | 'start' | 'freeRentEnd' | 'payment' | 'increase' | 'notice' | 'end' | 'depositReturn';
  label: string;
  date?: string;
  timing: string;
  detail: string;
  amount?: number | null;
  quote?: string;
};
export type LeasePlan = {
  monthlyRent: number | null;
  deposit: number | null;
  termMonths: number | null;
  startDate: string | null;
  endDate: string | null;
  upfront: number | null;
  firstPeriodMonths: number;
  totalRent: number | null;
  lateFee30: number | null;
  annualizedRatePercent: number | null;
  nodes: PlanNode[];
  warnings: string[];
};
export type LeaseInputs = {
  monthlyRent?: number | null;
  deposit?: number | null;
  startDate?: string | null;
  termMonths?: number | null;
};

const dayMs = 86_400_000;
function matchPattern(text: string, pattern: string) {
  try { return text.match(new RegExp(pattern)); } catch { return null; }
}

function iso(date: Date) {
  return Number.isFinite(date.getTime()) && date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999
    ? date.toISOString().slice(0, 10) : null;
}
function validDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && iso(new Date(value)) === value;
}
function addDays(date: string, days: number) {
  return iso(new Date(Date.parse(date) + days * dayMs));
}
function addMonths(date: string, months: number) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return iso(d);
}
function fullMonths(start: string, end: string) {
  const until = addDays(end, 1);
  if (!until) return null;
  const a = new Date(start);
  const b = new Date(until);
  const n = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  return n > 0 && addMonths(start, n) === until ? n : null;
}

const numeric = String.raw`(\d{1,3}(?:[,，]\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+)`;
const datePattern = String.raw`(\d{4}[年./-]\d{1,2}[月./-]\d{1,2}日?)`;
function numberOf(value: string) {
  if (/^\d/.test(value)) return Number(value.replace(/[,，]/g, ''));
  let total = 0;
  let digit = 0;
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
  for (const c of value.replace(/两/g, '二').replace(/〇/g, '零')) {
    if (c === '万') {
      total = (total + digit) * 10000;
      digit = 0;
    } else if (units[c]) {
      total += (digit || 1) * units[c]!;
      digit = 0;
    } else {
      digit = digit * 10 + '零一二三四五六七八九'.indexOf(c);
    }
  }
  return total + digit;
}

function dateOf(value?: string) {
  if (!value) return null;
  const date = value.match(/\d+/g)?.map(n => n.padStart(2, '0')).join('-');
  return validDate(date) ? date : null;
}

function readFees(text: string, ref: (match: RegExpMatchArray) => QuoteRef) {
  const fees = new Map<string, LeaseLedger['fees'][number]>();
  const names = /水电费|水费|电费|燃气费|煤气费|太阳能热水使用费|中水使用费|物业管理费|物业费|网络服务费|网络费|网费|供暖费|取暖费|停车费|卫生费/g;
  for (const sentence of text.matchAll(/[^。；！？]+[。；！？]?/g)) {
    // Split independent allocations, but keep lists such as 水费、电费、燃气费 together.
    for (const clause of sentence[0].split(/[,，](?=(?:甲方|乙方|出租人|承租人|[^，,。]{1,16}由[甲乙]方))/)) {
      const party = clause.match(/(甲方|乙方|出租人|承租人)(?:应当|应|须|自行|负责|承担|支付|缴纳|缴交|负担)/)?.[1]
        ?? clause.match(/由(甲方|乙方|出租人|承租人)/)?.[1];
      const bearer = !party ? 'unknown' : /乙方|承租人/.test(party) ? 'tenant' : 'landlord';
      for (const name of clause.match(names) ?? []) {
        const previous = fees.get(name);
        if (!previous || (previous.bearer === 'unknown' && party)) {
          fees.set(name, { name, bearer, ref: ref(sentence) });
        }
      }
    }
  }
  return [...fees.values()];
}

const depositRatio = new RegExp('(?:租赁保证金|押金|保证金)(?:为|相当于|按|：|:)?(?:'
  + numeric + '个?月(?:的)?租金|月租金(?:总额)?的?' + numeric + '倍)');
function rentMultiple(match: RegExpMatchArray) {
  return numberOf(match[1] ?? match[2]!);
}
const freePeriod = new RegExp('免租期(?:为|共|：|:)?' + numeric + '(天|日|个?月)');

function freeDays(match: RegExpMatchArray, start: string | null) {
  const n = numberOf(match[1]!);
  if (!Number.isSafeInteger(n)) return null;
  if (!match[2]!.endsWith('月')) return n;
  const until = start && addMonths(start, n);
  return until && start ? (Date.parse(until) - Date.parse(start)) / dayMs : null;
}

export function extractLeaseLedger(fullText = ''): LeaseLedger {
  const { compact: text, map } = buildCompactMap(fullText);
  // Match across PDF line breaks, then slice the original, including all intervening whitespace.
  function ref(match: RegExpMatchArray): QuoteRef {
    const i = match.index!;
    return { quote: fullText.slice(map[i]!, map[i + match[0].length - 1]! + 1) };
  }
  function field<T>(match: RegExpMatchArray | null, value: T | null): LedgerValue<T> {
    return match ? { value, ref: ref(match) } : { value: null };
  }
  function quantity(before: string, after: string, integer = true) {
    const m = text.match(new RegExp(before + numeric + after));
    const n = m ? numberOf(m[1]!) : NaN;
    return field(m, Number.isSafeInteger(Math.round(n * 100)) && (!integer || Number.isSafeInteger(n)) ? n : null);
  }
  const monthlyRent = quantity('(?:月租金(?:总额)?|每月租金|租金(?:为|：|:)?每月)(?:为|：|:)?(?:人民币|[¥￥])?', '元(?![/／每]平)', false);
  const depositAmount = quantity('(?:租赁保证金|押金|保证金)(?:为|：|:)?(?:人民币|[¥￥])?', '元', false);
  const ratio = text.match(depositRatio);
  if (!depositAmount.ref && ratio) {
    depositAmount.ref = ref(ratio);
    depositAmount.note = '按约定的月租金倍数计算';
    if (monthlyRent.value != null) depositAmount.value = roundMoney(monthlyRent.value * rentMultiple(ratio));
  }
  const depositMonthsCap = quantity('(?:不超过|不得超过|至多为)月租金(?:总额)?的?', '倍');
  const duration = matchPattern(text, '(?:租赁(?:合同)?期限|(?<!免|续)租期)(?:为|共|：|:)?(?!\\d{4}年)' + numeric + '(年|个?月)(?!以上|以下|以内)');
  const months = duration ? numberOf(duration[1]!) * (duration[2] === '年' ? 12 : 1) : 0;
  const termMonths = field(duration, Number.isSafeInteger(months) && months > 0 ? months : null);
  const dateRange = datePattern + '(?:起)?(?:至|到|—|~|～)' + datePattern;
  const dates = matchPattern(text, '(?:租赁(?:合同)?期限|(?<!免|续)租期)(?:为|：|:)?自?' + dateRange)
    ?? matchPattern(text, '(?<!免租期|续租期|申请期)自' + dateRange);
  const blankDates = text.match(/(?:租赁(?:合同)?期限|租期)(?:为|：|:)?自?_*年_*月_*日至_*年_*月_*日/);
  const start = dates ?? text.match(new RegExp('(?:起租日|租赁开始日期)(?:为|：|:)?' + datePattern)) ?? blankDates;
  const end = dates ?? text.match(new RegExp('(?:到期日|租赁结束日期)(?:为|：|:)?' + datePattern)) ?? blankDates;
  const startDate = field(start, dateOf(start?.[1]));
  const endDate = field(end, dateOf(end?.[dates ? 2 : 1]));
  if (startDate.value && endDate.value && termMonths.value == null) {
    termMonths.value = fullMonths(startDate.value, endDate.value);
    if (termMonths.value) termMonths.ref = startDate.ref;
  }

  const paymentDay = quantity('每月(?:的)?', '(?:日|号)(?:前|支付|缴纳|交租)');
  if (paymentDay.value != null && (paymentDay.value < 1 || paymentDay.value > 31)) paymentDay.value = null;
  const cycle = text.match(/(?:租金(?:支付方式[：:]?|为|[：:])?)?(?:按(半年|季度?|年|月)(?!租金|递增|增长)(?:收取|缴纳|支付|付)?|(半年|季度?|年|月)付)(?:，当月缴纳)?/);
  const unit = cycle?.[1] ?? cycle?.[2];
  const paymentCycle = field<PaymentCycle>(cycle, unit === '半年' ? 'halfYear' : unit === '年' ? 'year'
    : unit?.startsWith('季') ? 'quarter' : 'month');
  if (!cycle && paymentDay.value) {
    paymentCycle.value = 'month';
    paymentCycle.ref = paymentDay.ref;
  }
  const first = text.match(/(?:乙方应于)?(?:本合同签订时|签订本合同时|签约(?:时|当日)|签订合同(?:时|当日)|起租前|入住前|租赁期开始前)(?:向甲方)?(?:支付|交纳|缴纳|付清|缴清|交付)(?:首月|首期|第一个月)(?:的)?租金(?:，[^。；]{0,45}实际租住天数计算)?/);
  const firstPayment = field<'signing' | 'beforeStart'>(first, first?.[0].includes('前') ? 'beforeStart' : 'signing');
  if (first?.[0].includes('实际租住天数计算')) firstPayment.note = '首尾月按实际租住天数计租，试算暂按整月。';
  const free = text.match(freePeriod);
  const freeRentDays = field(free, free ? freeDays(free, startDate.value) : null);
  if (free && freeRentDays.value == null) freeRentDays.note = '按自然月计算，需补充起租日';
  // 只把与日费率直接相连的缴租条件纳入引文，避免跨过并列的押金或其他费用。
  const overdueRent = /(?:逾期|迟延)(?:支付|缴纳)租金(?:数额)?的?[,，]?(?:应当|应)?/;
  const lateRatePerTenThousand = quantity(
    '(?:' + overdueRent.source + '|逾期(?:租金)?|月租金的?)?(?:按(?:照)?日租金的|(?:每日|每天|按日|按照日|按天)按?)万分之',
    '(?:的标准(?:向甲方缴纳违约金|承担违约责任))?', false,
  );
  if (lateRatePerTenThousand.ref) {
    const rateText = buildCompactMap(lateRatePerTenThousand.ref.quote).compact;
    const rentBase = overdueRent.test(rateText) || /^(?:逾期租金|月租金|逾期(?:每日|每天|按日))/u.test(rateText);
    if (/日租金的/u.test(rateText) || !rentBase) {
      lateRatePerTenThousand.note = '计费基数需确认';
    }
  }
  const repair = text.match(/(?:甲乙双方|甲方|乙方|出租人|承租人)[^。；]{0,45}?(?:维修责任划分表|负责维修|负责[^。；]{0,15}维修|承担[^。；]{0,15}维修责任)[^。；]{0,46}[。；]?/);
  return {
    monthlyRent, depositAmount, depositMonthsCap, termMonths, startDate, endDate, paymentCycle, paymentDay,
    firstPayment, freeRentDays,
    increasePercent: quantity('(?:每年|每满一年|每满12个月)(?:租金)?(?:递增|上涨|增加)', '[%％]', false),
    lateRatePerTenThousand,
    depositReturnWorkdays: quantity('(?:办理完(?:成)?退房手续|退房|退租|租赁期满|合同解除)(?:之日)?(?:后|起)?', '个?工作日(?:以)?内[^。；]{0,80}?(?:退还|返还)(?:押金|保证金|给乙方)?'),
    checkoutDays: quantity('(?:自)?(?:本)?合同解除(?:之日起|后|之日后)', '(?:日|天)(?:以)?内办理(?:完成|完)?退房手续'),
    noticeDays: quantity('提前', '(?:日|天)(?:以)?(?:书面(?:形式)?)?通知'),
    fees: readFees(text, ref),
    ...(repair && { repairRef: ref(repair) }),
  };
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

const cycles = {
  month: { months: 1, label: '按月收取' },
  quarter: { months: 3, label: '按季收取' },
  halfYear: { months: 6, label: '每半年收取' },
  year: { months: 12, label: '按年收取' },
};

export function buildLeasePlan(ledger: LeaseLedger, inputs: LeaseInputs = {}): LeasePlan {
  const warnings: string[] = [];
  let manual = false;
  function input(key: 'monthlyRent' | 'deposit' | 'termMonths', label: string) {
    if (!(key in inputs)) return null;
    const n = inputs[key];
    const cents = (n ?? 0) * 100;
    if (n == null || !Number.isSafeInteger(Math.round(cents)) || Math.abs(cents - Math.round(cents)) > 1e-6
      || n < 0 || (key === 'termMonths' && (!Number.isSafeInteger(n) || n < 1))) {
      warnings.push(label + '输入无效或为空，已忽略。');
      return null;
    }
    manual = true;
    return key === 'termMonths' ? n : roundMoney(n);
  }
  const rentInput = input('monthlyRent', '月租金');
  const depositInput = input('deposit', '押金');
  const termInput = input('termMonths', '租赁期限');
  const monthlyRent = rentInput ?? (ledger.monthlyRent.value == null ? null : roundMoney(ledger.monthlyRent.value));
  const termMonths = termInput ?? ledger.termMonths.value;
  let startDate = ledger.startDate.value;
  const startInput = inputs.startDate;
  const startChanged = validDate(startInput);
  if (startChanged) {
    startDate = startInput;
    manual = true;
  } else if ('startDate' in inputs) warnings.push('起租日输入无效或为空，已忽略。');
  if (manual) warnings.push('已按手动输入试算，未修改合同原文。');
  if (monthlyRent == null) warnings.push('合同未填写月租金。');
  if (!termMonths) warnings.push('合同未填写租赁期限或无法确定整月数。');
  if (!startDate) warnings.push('合同未填写起租日。');

  const ratio = ledger.depositAmount.ref?.quote.replace(/\s/g, '').match(depositRatio);
  const cap = ledger.depositMonthsCap.value;
  let deposit = depositInput ?? (ledger.depositAmount.value == null ? null : roundMoney(ledger.depositAmount.value));
  if (depositInput == null && monthlyRent != null && ratio) {
    deposit = roundMoney(monthlyRent * rentMultiple(ratio));
  }
  if (deposit == null && cap != null && monthlyRent != null) {
    deposit = roundMoney(monthlyRent * cap);
    warnings.push('押金未填写，按合同上限试算，实际金额待确认。');
  }
  if (deposit != null && monthlyRent != null && monthlyRent > 0 && cap != null && deposit > roundMoney(monthlyRent * cap)) {
    warnings.push('押金超过合同写明的上限，请核对。');
  }

  const cycle = ledger.paymentCycle.value;
  const firstPeriodMonths = cycles[cycle ?? 'month'].months;
  if (!cycle && monthlyRent != null) warnings.push('付款周期未明确，暂按首期 1 个月租金试算。');
  const firstRent = monthlyRent == null ? null : roundMoney(monthlyRent * firstPeriodMonths);
  const upfront = firstRent == null || deposit == null ? null : roundMoney(firstRent + deposit);
  const increase = ledger.increasePercent.value ?? 0;
  let totalRent: number | null = null;
  if (monthlyRent != null && termMonths != null) {
    // Sum complete years and the remainder separately, without iterating over user input.
    const years = Math.floor(termMonths / 12);
    const growth = increase / 100;
    const cumulative = years * Math.log1p(growth);
    const fullYears = growth ? Math.expm1(cumulative) / growth : years;
    const total = monthlyRent * (12 * fullYears + (termMonths % 12) * Math.exp(cumulative));
    if (Number.isSafeInteger(Math.round(total * 100))) totalRent = roundMoney(total);
    else warnings.push('总租金超出测算范围，请核对输入。');
  }
  const free = ledger.freeRentDays.ref?.quote.replace(/\s/g, '').match(freePeriod);
  const freeRentDays = free ? freeDays(free, startDate) : ledger.freeRentDays.value;
  if (freeRentDays || free) warnings.push('名义租金未扣减免租期。');
  const { value: rate, note: rateNote } = ledger.lateRatePerTenThousand;
  let late = null;
  if (rate != null) {
    try {
      if (rateNote) warnings.push(rateNote + '，未按月租金试算逾期费用。');
      late = calcLateRentPenalty({ rent: rateNote ? null : monthlyRent, dailyRatePerTenThousand: rate, days: 30, contractType: 'lease' });
    } catch (error) {
      if (!(error instanceof ToolInputError)) throw error;
      warnings.push('逾期费用超出测算范围，请核对租金和费率。');
    }
  }
  if (late) warnings.push('违约金测算仅供参考，过分高于实际损失可请求适当减少。');

  const until = startDate && termMonths ? addMonths(startDate, termMonths) : null;
  const calculatedEnd = until ? addDays(until, -1) : null;
  const endDate = (startChanged || termInput != null) && startDate && termMonths
    ? calculatedEnd : ledger.endDate.value ?? calculatedEnd;
  if (startDate && termMonths && !calculatedEnd) warnings.push('到期日超出日期范围，请核对租赁期限。');

  const nodes: PlanNode[] = [];
  function node(kind: PlanNode['kind'], label: string, timing: string, detail: string,
    ref?: QuoteRef, date?: string | null, amount?: number | null) {
    nodes.push({ id: kind, kind, label, timing, detail, quote: ref?.quote, date: date ?? undefined, amount });
  }
  const first = ledger.firstPayment;
  if (first.value) {
    const signing = first.value === 'signing';
    const period = firstPeriodMonths === 1 ? '首月' : '首期';
    node('signing', signing ? '签约缴费' : '起租前缴费', signing ? '签约日' : '起租前',
      (signing ? '签约时' : '起租前') + '缴纳' + period + '租金（及押金）。' + (first.note ?? ''), first.ref, null, upfront);
  }
  node('start', '起租日', '按合同约定', startDate ? '租赁期开始。' : '合同未填写起租日，可按合同约定补充。', ledger.startDate.ref, startDate);
  if (freeRentDays || (free && freeRentDays == null)) {
    node('freeRentEnd', '免租期结束', '按合同约定', freeRentDays
      ? `按起租日起 ${freeRentDays} 天试算，次日起计租。` : '按合同约定的自然月计算，请补充起租日。',
      ledger.freeRentDays.ref, startDate && freeRentDays ? addDays(startDate, freeRentDays - 1) : null);
  }
  const day = ledger.paymentDay.value;
  if (cycle || day) {
    node('payment', '支付租金', cycle ? cycles[cycle].label : '按合同约定',
      day ? `每月 ${day} 日前支付租金。` : `每期 ${firstPeriodMonths} 个月，具体缴纳日按合同约定。`,
      ledger.paymentDay.ref ?? ledger.paymentCycle.ref, null, firstRent);
  }
  if (increase > 0) {
    node('increase', '租金递增', '每满 12 个月', `每满 12 个月递增 ${increase}%。`,
      ledger.increasePercent.ref, startDate && (!termMonths || termMonths > 12) ? addMonths(startDate, 12) : null);
  }
  const notice = ledger.noticeDays.value;
  if (notice) {
    node('notice', '到期前通知', `提前 ${notice} 日`, `按到期日前 ${notice} 日试算，请核对通知方式和适用条件。`,
      ledger.noticeDays.ref, endDate && addDays(endDate, -notice));
  }
  node('end', '到期日', '按合同约定', !endDate ? '请补充起租日和租赁期限。'
    : endDate === ledger.endDate.value ? '合同写明的到期日。' : '按起租日和租赁期限试算，含到期当天。',
    ledger.endDate.ref ?? ledger.termMonths.ref ?? ledger.startDate.ref, endDate);
  const refund = ledger.depositReturnWorkdays;
  if (refund.value != null) {
    const interest = refund.ref?.quote.replace(/\s/g, '').includes('无息') ? '无息' : '';
    node('depositReturn', '押金退还', '退房后', `办理完退房手续后 ${refund.value} 个工作日内${interest}退还（按合同约定）。`, refund.ref);
  }
  return {
    monthlyRent, deposit, termMonths, startDate, endDate, upfront, firstPeriodMonths, totalRent,
    lateFee30: late?.penalty ?? null, annualizedRatePercent: late?.annualizedRatePercent ?? null, nodes, warnings,
  };
}
