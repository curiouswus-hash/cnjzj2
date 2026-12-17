import { z } from 'zod';

export class ToolInputError extends Error {}

const disclaimer = '仅供计算参考，不构成法律意见。';
const contractType = z.enum(['labor', 'tripartite', 'internship', 'lease'], { error: '合同类型不受支持' });
const number = z.number({ error: '请输入有限数字' }).nonnegative('数值不能为负数');
const months = number.int('月数应为整数').nullish();
const flag = z.boolean({ error: '请使用布尔值' }).optional();
const probation = z.strictObject({
  contractType: contractType.optional(),
  contractTermMonths: months.describe('劳动合同期限（月），未明确时留空'),
  isOpenEnded: flag.describe('是否无固定期限'),
  isTaskBased: flag.describe('是否以完成一定工作任务为期限'),
});
const service = z.strictObject({
  contractType: contractType.optional(),
  trainingCost: number.nullish().describe('实际专项培训费（元），不要填约定违约金'),
  serviceMonths: months.describe('约定服务期（月）'),
  servedMonths: number.int('月数应为整数').optional().describe('已履行月数，默认 0'),
});
const lateRent = z.strictObject({
  dailyRatePerTenThousand: number.positive('日费率必须大于 0').max(100, '日费率不得超过万分之一百').describe('日万分之几，例如日万分之三填 3'),
  rent: number.nullish().describe('计收违约金的租金（元）'),
  days: number.int('天数应为整数').nullish().describe('逾期天数'),
  contractType: contractType.optional(),
});
const overtime = z.strictObject({
  monthlyWage: number.nullish().describe('计薪月工资（元）'),
  hours: number.positive('加班小时数必须大于 0'),
  dayType: z.enum(['workday', 'restday', 'holiday'], { error: '请选择工作日、休息日或法定节假日' }),
  contractType: contractType.optional(),
});

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new ToolInputError('计算参数有误：' + (issue.code === 'unrecognized_keys' ? '存在未知字段' : issue.message));
  }
  return parsed.data;
}

function round2(value: number) {
  if (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER / 100) throw new ToolInputError('计算结果超出精度范围');
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calcProbationLimit(input: z.input<typeof probation>) {
  const { contractType = 'labor', contractTermMonths: term, isOpenEnded, isTaskBased } = parse(probation, input);
  const applicable = contractType === 'labor';
  let maxMonths: number | null;
  let rule: string;
  if (isTaskBased || (term != null && term < 3)) {
    maxMonths = 0;
    rule = '以完成一定工作任务为期限或期限不满三个月，不得约定试用期。';
  } else if (isOpenEnded || (term != null && term >= 36)) {
    maxMonths = 6;
    rule = '三年以上固定期限或无固定期限，最多六个月。';
  } else if (term == null) {
    maxMonths = null;
    rule = '需补充劳动合同期限，无法确定试用期上限。';
  } else if (term < 12) {
    maxMonths = 1;
    rule = '满三个月不满一年，最多一个月。';
  } else {
    maxMonths = 2;
    rule = '满一年不满三年，最多两个月。';
  }
  const notes = [
    '同一用人单位与同一劳动者只能约定一次试用期。',
    '试用期计入劳动合同期限。仅约定试用期的，试用期不成立，该期限为劳动合同期限。',
    '已履行的超出法定试用期部分，依第八十三条按试用期满月工资标准支付赔偿金。',
    disclaimer,
  ];
  if (maxMonths === null) notes.unshift(rule);
  if (!applicable) notes.unshift('三方就业协议或实习协议约定试用期属于条款错位。试用期规则适用于建立劳动关系后的劳动合同，不直接适用于本协议。上限取决于后续劳动合同期限，不能仅凭本协议判定超限。');
  return { applicable, referenceOnly: !applicable, maxMonths, rule, law: '《中华人民共和国劳动合同法》第十九条', notes };
}

export function calcServicePeriodPenalty(input: z.input<typeof service>) {
  const { contractType = 'labor', trainingCost, serviceMonths, servedMonths = 0 } = parse(service, input);
  const applicable = contractType === 'labor';
  const notes = [
    '须有实际专项培训费用和专业技术培训，违约金不得超过未履行服务期分摊的培训费用。',
    '约定服务期不影响正常工资调整。',
    '除本法第二十二条、第二十三条规定的情形外，不得约定由劳动者承担违约金。',
    disclaimer,
  ];
  let maxPenalty: number | null;
  if (!trainingCost) {
    maxPenalty = 0;
    notes.unshift('未发现专项培训费用，暂按零计算。劳动关系下确无专项培训费用时，不得约定服务期违约金。');
  } else if (!serviceMonths) {
    maxPenalty = null;
    notes.unshift('需补充服务期年限。');
  } else {
    const unserved = serviceMonths - Math.min(servedMonths, serviceMonths);
    maxPenalty = round2(trainingCost * unserved / serviceMonths);
  }
  if (!applicable) notes.unshift('本协议不直接适用劳动合同法第二十二条。服务期及违约金的效力和调减问题需结合民法典、就业协议或实习管理规则判断。本结果仅作后续订立劳动合同时的参照，不判定本协议违约责任。');
  return { applicable, referenceOnly: !applicable, maxPenalty, formula: '培训费用 × 未履行服务期 / 总服务期', law: '《中华人民共和国劳动合同法》第二十二条', notes };
}

export function calcLateRentPenalty(input: z.input<typeof lateRent>) {
  const { rent, dailyRatePerTenThousand: rate, days, contractType = 'lease' } = parse(lateRent, input);
  const applicable = contractType === 'lease';
  const annualizedRatePercent = round2(rate / 10000 * 365 * 100);
  const penalty = rent == null || days == null ? null : round2(rent * rate / 10000 * days);
  const notes = [
    '违约金过分高于实际损失时，可请求法院或仲裁机构适当减少。',
    '仅按合同约定日费率作单利折算，不判断条款效力。',
    '保障性住房另有规定的，从其规定。', disclaimer,
  ];
  if (penalty === null) notes.unshift('计算金额需同时提供租金和逾期天数。');
  if (!applicable) notes.unshift('仅房屋租赁合同适用，其他协议仅作参照。');
  return { applicable, referenceOnly: !applicable, penalty, annualizedRatePercent,
    formula: '租金 × 日万分之几 ÷ 10000 × 天数', law: '《中华人民共和国民法典》第五百八十五条', notes };
}

export function calcOvertimeReference(input: z.input<typeof overtime>) {
  const { monthlyWage, hours, dayType, contractType = 'labor' } = parse(overtime, input);
  const applicable = contractType === 'labor';
  const multiplier = { workday: 1.5, restday: 2, holiday: 3 }[dayType];
  const hourly = monthlyWage == null ? null : monthlyWage / 21.75 / 8;
  const notes = [
    '按标准工时制折算，小时工资为月工资 ÷ 21.75 ÷ 8。休息日按不能安排补休的情形计算。',
    '计薪天数依据人社部发〔2025〕2号。', disclaimer,
  ];
  if (hourly === null) notes.unshift('需补充月工资，无法计算金额。');
  if (contractType === 'internship') {
    notes.unshift('实习协议不直接适用《劳动法》第四十四条加班费标准。岗位实习按《职业学校学生实习管理规定》第十七条判断，原则上不得安排休息日、法定节假日实习及加班、夜班。专业和岗位有特殊要求的，须事先报上级主管部门备案。');
  } else if (!applicable) notes.unshift('本协议不直接适用劳动法加班费标准，本结果仅作劳动合同情形参照。');
  return { applicable, referenceOnly: !applicable, hourlyWage: hourly === null ? null : round2(hourly),
    multiplier, amount: hourly === null ? null : round2(hourly * multiplier * hours),
    law: '《中华人民共和国劳动法》第四十四条', notes };
}

// Both transports publish the same input schema and call the same validated functions.
function define<S extends z.ZodObject>(schema: S, label: string, calculate: (input: z.output<S>) => object) {
  return {
    schema, description: label + '。确定性法律计算器，仅计算参考，不构成法律意见。',
    run: (input: unknown) => calculate(parse(schema, input)),
  };
}

export const calculators = {
  calcProbationLimit: define(probation, '计算试用期上限，仅劳动合同直接适用，其他协议仅供参照', calcProbationLimit),
  calcServicePeriodPenalty: define(service, '按专项培训费用和剩余服务期计算违约金上限，仅劳动合同直接适用。三方、实习、租房协议仅作参照，不直接适用劳动合同法第22条', calcServicePeriodPenalty),
  calcLateRentPenalty: define(lateRent, '折算租金逾期违约金及简单年化率，仅租房合同适用，其他协议仅供参照', calcLateRentPenalty),
  calcOvertimeReference: define(overtime, '按月工资、工时和日期类型计算加班费，仅劳动合同直接适用，其他协议仅供参照', calcOvertimeReference),
};
