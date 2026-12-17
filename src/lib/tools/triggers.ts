import type { ContractType, ToolTrace } from '../types';
import { calcLateRentPenalty, calcOvertimeReference, calcProbationLimit, calcServicePeriodPenalty, ToolInputError } from './calculators';

export type { ToolTrace } from '../types';

function numeric(raw?: string): number | null {
  if (!raw) return null;
  const value = Number(raw.replace(/,/g, ''));
  if (Number.isFinite(value)) return value;
  const digit = (char: string) => '零一二三四五六七八九'.indexOf(char.replace('两', '二'));
  if (raw === '一百') return 100;
  if (/^[一二两三四五六七八九]?十[一二三四五六七八九]?$/u.test(raw)) {
    const [tens, ones] = raw.split('十');
    return (tens ? digit(tens) : 1) * 10 + (ones ? digit(ones) : 0);
  }
  return raw.length === 1 && digit(raw) >= 0 ? digit(raw) : null;
}

function termMonths(match: RegExpMatchArray | null) {
  const amount = numeric(match?.[1]);
  // A start date such as 自2026年9月1日 is not a duration.
  if (amount == null || (match?.[2] === '年' && amount >= 1000)) return null;
  return amount * (match?.[2] === '年' ? 12 : 1);
}

export function runToolTriggers(text: string, contractType: ContractType): ToolTrace[] {
  const source = text.normalize('NFKC').replace(/[ \t]/gu, '');
  const traces = new Map<string, ToolTrace>();
  function add(build: () => ToolTrace) {
    try {
      const trace = build();
      traces.set(trace.name + JSON.stringify(trace.input), trace);
    } catch (error) {
      // A malformed rate or duration must not discard the other computations.
      if (!(error instanceof ToolInputError)) throw error;
    }
  }

  if (source.includes('试用期')) add(() => {
    const quoted = numeric(source.match(/试用期[^。;,\n\d]{0,12}?([一二三四五六七八九十两\d]+)个?月/u)?.[1]);
    const contractTermMonths = termMonths(source.match(/合同期限(?:为|是|共|约定为|:|共计|为期|暂定|确定)*([一二三四五六七八九十两\d]+)个?(年|月)/u));
    const input = { contractType, contractTermMonths, isOpenEnded: source.includes('无固定期限'),
      isTaskBased: /以完成一定工作任务为期限/u.test(source) };
    const result = calcProbationLimit(input);
    const summary = (result.referenceOnly ? '【仅参照】试用期条款错位，本协议不直接适用。' : '')
      + (quoted == null ? '' : '约定试用期 ' + quoted + ' 个月。')
      + (result.maxMonths == null ? '未写劳动合同期限，无法确定试用期上限' : '劳动合同试用期上限为 ' + result.maxMonths + ' 个月')
      + '。';
    return { name: 'calcProbationLimit', input, result, summary };
  });

  if (source.includes('服务期') && source.includes('违约金')) add(() => {
    const trainingCost = numeric(source.match(/培训费(?:用)?(?:为|共计|实际支出|人民币|共|:|¥|合计|金额)*(\d+(?:,\d{3})*(?:\.\d+)?)元/u)?.[1]);
    const serviceMonths = termMonths(source.match(/(?:服务期(?:限|为|共计|约定为|:|至少|不少于|为期)*|服务满)([一二三四五六七八九十两\d]+)个?(年|月)/u));
    const servedMonths = termMonths(source.match(/已(?:履行|服务)([一二三四五六七八九十两\d]+)个?(年|月)/u)) ?? 0;
    const input = { contractType, trainingCost, serviceMonths, servedMonths };
    const result = calcServicePeriodPenalty(input);
    const summary = (result.referenceOnly ? '【仅参照】不直接适用本协议。' : '')
      + (!trainingCost
        ? '引文未见专项培训费用金额。按劳动合同无专项培训费测算，上限为 0 元。劳动关系下无专项培训费不得约定服务期违约金。'
        : result.maxPenalty == null ? '需补充服务期年限，无法计算违约金上限。'
          : '按后续劳动合同测算，服务期违约金上限为 ' + result.maxPenalty.toFixed(2) + ' 元。');
    return { name: 'calcServicePeriodPenalty', input, result, summary };
  });

  const rate = source.match(/万分之(\d+(?:\.\d+)?|[一二三四五六七八九十两百]+)/u)?.[1];
  const dailyRatePerTenThousand = numeric(rate);
  if (source.includes('租金') && dailyRatePerTenThousand != null) add(() => {
    const rent = numeric(source.match(/租金(?:为|每月|人民币|共|:|¥|金额|标准|是)*(\d+(?:,\d{3})*(?:\.\d+)?)元/u)?.[1]);
    const days = numeric(source.match(/(?:逾期|迟延)(\d+)(?:日|天)/u)?.[1]);
    const input = { contractType, rent, dailyRatePerTenThousand, days };
    const result = calcLateRentPenalty(input);
    const summary = (result.referenceOnly ? '【仅参照】' : '') + '日万分之' + rate + ' ≈ 年化 ' + result.annualizedRatePercent.toFixed(2) + '%'
      + (result.penalty == null ? '（单利折算）' : '，按约定测算违约金 ' + result.penalty.toFixed(2) + ' 元。');
    return { name: 'calcLateRentPenalty', input, result, summary };
  });

  if (source.includes('加班') && /报酬|补休|工资/u.test(source)) add(() => {
    const monthlyWage = numeric(source.match(/(?:每月|月工资|工资)(?:实习报酬|工资|为|人民币|共|:|¥|标准|是)*(\d+(?:,\d{3})*(?:\.\d+)?)元/u)?.[1]);
    const quotedHours = numeric(source.match(/(\d+(?:\.\d+)?)小时/u)?.[1]);
    const hours = quotedHours ?? 1;
    const dayType = /法定节假日|法定假日|法定休假日/u.test(source) ? 'holiday' : source.includes('休息日') ? 'restday' : 'workday';
    const input = { contractType, monthlyWage, hours, dayType } as const;
    const result = calcOvertimeReference(input);
    const scope = contractType === 'internship' ? '实习协议不直接适用劳动法加班费标准，职业学校岗位实习按专门规定判断。'
      : '本协议不直接适用劳动法加班费标准，仅作劳动合同情形参考。';
    const summary = (result.referenceOnly ? '【仅参照】' + scope : '')
      + (quotedHours == null ? '未提取到加班时长，按 1 小时举例。' : '')
      + (result.amount == null ? '缺少月工资，无法计算金额。' : '参考金额为 ' + result.amount.toFixed(2) + ' 元。');
    return { name: 'calcOvertimeReference', input, result, summary };
  });

  return [...traces.values()];
}
