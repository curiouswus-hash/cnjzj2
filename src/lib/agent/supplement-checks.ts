import { normalizeRiskDraft, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { buildCompactMap } from '@/lib/pdf/quote-match';
import type { ContractType, RiskItem } from '@/lib/types';
import { otherReviewDimension } from './plan-rules';

export type SupplementRisk = RiskDraft & Pick<RiskItem, 'confidence'> & {
  quoteRange: NonNullable<RiskItem['quoteRange']>;
  dimensionId: string;
  statute: null;
};

function amount(match: RegExpExecArray): number {
  const digits = match[1]!;
  if (/[.．]\d+元/u.test(match[0])) return NaN;
  const value = Number(digits.replaceAll(',', ''));
  return Number.isSafeInteger(value) && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(digits) ? value : NaN;
}

export function findSupplementRisks(fullText: string, contractType: ContractType): SupplementRisk[] {
  const { compact, map } = buildCompactMap(fullText);
  const risks: SupplementRisk[] = [];

  function add(match: RegExpExecArray, title: string, issue: string, advice: string,
    matchEnd = match.index + match[0].length, level: 'medium' | 'high' = 'medium') {
    const start = map[match.index]!;
    const end = map[matchEnd - 1]! + 1;
    const quote = fullText.slice(start, end);
    const parsed = RiskDraftSchema.safeParse({ level, title, issue, advice, quote, statuteId: null });
    if (parsed.success) risks.push(normalizeRiskDraft({
      ...parsed.data, quoteRange: { start, end }, dimensionId: otherReviewDimension.id, statute: null,
    }));
  }

  if (contractType !== 'lease') {
    const trial = /试用(?:期)?(?:起薪|工资|为)?[^。；]{0,14}?起薪[^。；]{0,10}?([\d,]+)元/u.exec(compact);
    const regular = /转正(?:起薪|工资)[^。；]{0,10}?([\d,]+)元/u.exec(compact);
    const trialPay = trial ? amount(trial) : NaN;
    const regularPay = regular ? amount(regular) : NaN;
    if (trial && regular && regularPay > 0 && trialPay / regularPay < 0.8) {
      const ratio = Math.floor(trialPay * 1000 / regularPay) / 10;
      const first = trial.index < regular.index ? trial : regular;
      const last = first === trial ? regular : trial;
      add(first, '试用期起薪低于转正工资 80%',
        `试用期起薪 ${trialPay} 元仅为转正工资 ${regularPay} 元的 ${ratio}%，明显偏低。此阶段预设试用期可能存在条款错位。后续劳动合同如以约定工资为基准，试用期工资不得低于该基准的 80%。`,
        '请将试用期留到签劳动合同时协商，核对同岗最低档工资、合同约定工资和当地最低工资标准。',
        last.index + last[0].length);
    }
    const pay = /实习报酬[^。；]{0,16}?([\d,]+)元\/月/u.exec(compact);
    if (contractType === 'internship' && pay && amount(pay) <= 1000) {
      add(pay, '实习报酬明显偏低',
        `实习报酬 ${amount(pay)} 元/月，请核实是否低于当地最低工资标准及同类岗位水平。适用标准还要结合实习性质和工时判断。`,
        '请学校和单位列明同岗报酬、实际工时及计薪方式，协商提高月报酬并写入协议。');
    }
    return risks;
  }

  // Keep the consequence (amount, bill restriction or deposit) in the same quoted clause.
  function clauseEnd(match: RegExpExecArray) {
    const end = match.index + match[0].length;
    return end + /^[^。；;]{0,60}/u.exec(compact.slice(end))![0].length;
  }

  const repair = /一切维修费用.{0,50}?由乙方承担|维修费用.{0,30}?均由乙方承担/u.exec(compact);
  const tenantDamage = /(?:过错|人为|不当|损坏|损毁|自行改造)[^。；;]{0,20}$/u;
  if (repair && !/[。；;]|(?:不|非|不得)由乙方/u.test(repair[0])
    && !tenantDamage.test(compact.slice(0, repair.index))) {
    add(repair, '维修费用全部由乙方承担',
      '约定全部维修费用由乙方承担，可能让承租人负担非本人原因造成的重大维修开支。',
      '改为甲方承担正常损耗和主体结构维修，乙方仅承担因自身过错造成的维修费用，并约定报修时限。',
      repair.index + repair[0].length, 'high');
  }

  const rent = /按上一年度租金的\d+%递增|随时调[租整]|根据市场行情调整租金/u.exec(compact);
  if (rent && !/(?:不得|不能|无权)$/u.test(compact.slice(0, rent.index))) {
    const rate = rent[0].match(/\d+%/u)?.[0];
    const adjustment = /^；甲方有权[^。；]{0,16}根据市场行情调整租金[^。；]{0,24}/u.exec(compact.slice(clauseEnd(rent)));
    const end = clauseEnd(rent) + (adjustment?.[0].length ?? 0);
    const detail = rate ? `租金按上一年度租金递增 ${rate}${adjustment ? '，甲方还可按行情调整租金' : ''}` : '租金可按行情或随时调整';
    if (rate || /租金|调租/u.test(compact.slice(Math.max(0, rent.index - 8), end))) {
      add(rent, '租金递增或甲方可单方调租', detail + '，后续租金负担可能增加。',
        '列明各年度租金，删除甲方单方调租权，约定调价前书面通知并经双方签字同意。', end);
    }
  }

  const utilities = /水费.{0,16}?元\/吨.{0,16}?电费.{0,16}?元\/度/u.exec(compact);
  const bill = /不得(?:要求)?查看原始账单/u.exec(compact);
  const combined = utilities && bill && bill.index > utilities.index && bill.index + bill[0].length <= clauseEnd(utilities);
  if (utilities) {
    add(utilities, '水电燃气加价计收',
      '水费、电费按约定单价收取，' + (combined ? '乙方不得查看原始账单，' : '') + '需核对是否存在加价计收。',
      '改为按实际用量和供应商账单结算，甲方每期提供原始账单和抄表记录。', clauseEnd(utilities));
  }
  if (bill && !combined) {
    add(bill, '不得查看原始账单', '限制查看原始账单，承租人难以核实收费依据和实际用量。',
      '删除限制查账的约定，要求出租人在收款前出示原始账单和分摊明细。');
  }

  const use = /不得.{0,10}?(?:做饭|饲养|养).{0,28}?(?:押金|扣除|罚款)/u.exec(compact);
  if (use && !/[。；;]/u.test(use[0])) {
    const end = clauseEnd(use);
    const clause = compact.slice(use.index, end);
    if (/扣|罚款/u.test(clause) && !/(?:不得|不予|不再|不能|不)[^，；。]{0,4}(?:扣|罚款)/u.test(clause)) {
      add(use, '禁止做饭/养宠并扣押金', '约定违反居住限制即可扣款或罚款，扣费可能超出实际损失。',
        '逐项约定允许的居住行为，删除固定罚款，押金仅凭可核实的实际损失明细扣减。', end);
    }
  }

  const annual = /一次性支付全年租金|一次性支付.{0,8}?年租金/u.exec(compact);
  if (annual && !/半年租金/u.test(annual[0])
    && !/(?:不得|无需|不必|禁止)(?:要求乙方|要求承租人)?$/u.test(compact.slice(0, annual.index))) {
    add(annual, '一次性支付全年租金', '一次性支付全年租金会占用大笔资金，提前退租时可能难以追回剩余租金。',
      '改为按月或按季付款，单列押金，约定提前退租时剩余租金的计算方式和退款期限。', clauseEnd(annual));
  }
  return risks;
}
