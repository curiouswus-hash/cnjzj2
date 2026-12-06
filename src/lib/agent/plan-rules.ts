import type { ContractType } from '@/lib/types';

export const reviewDimensionNames = {
  tripartite: [
    '主体与签署效力',
    '服务期与违约金',
    '岗位薪酬与试用期',
    '户口档案与报到',
    '解除权与条件',
    '竞业限制与保密',
    '违约救济与争议',
  ],
  internship: [
    '实习性质与三方主体',
    '报酬与工时',
    '安全与保险',
    '成果与知识产权归属',
    '保密与竞业',
    '解除与终止',
    '违约责任与争议解决',
  ],
  lease: [
    '主体与房屋权属',
    '租期与续租',
    '租金与调整机制',
    '押金与退还',
    '维修与费用分担',
    '转租与使用限制',
    '提前解约与违约责任',
  ],
} as const satisfies Record<ContractType, readonly string[]>;

export type ReviewDimensionName<Type extends ContractType = ContractType> = (typeof reviewDimensionNames)[Type][number];
export const reviewDimensionCount = reviewDimensionNames.tripartite.length;

export const selfCheckDimension = {
  id: 'selfcheck',
  name: '自检',
  reason: '核对条款约定是否一致、编号是否连续以及金额大小写是否相符。',
} as const;

export const otherReviewDimension = {
  id: 'other',
  name: '其他',
  reason: '展示无法归入七个维度的合同问题。',
} as const;

export function orderReviewDimensions<T extends { name: string }>(dimensions: T[], contractType: ContractType): T[] | null {
  const names = reviewDimensionNames[contractType];
  if (dimensions.length !== names.length) return null;

  const byName = new Map(dimensions.map((dimension) => [dimension.name, dimension]));
  const ordered = names.map((name) => byName.get(name));
  return ordered.every((dimension) => dimension !== undefined) ? ordered : null;
}

export function detectContractType(fullText: string): ContractType | null {
  const text = fullText.replace(/\s+/gu, '');
  const titles = /((?:租房|租赁(?:住房)?|租住)(?:合同|协议))|(实习(?:三方|[（(]三方[）)])?(?:协议|合同))|(就业(?:三方)?(?:协议|合同))/u;
  const [, leaseTitle, internshipTitle, employmentTitle] = titles.exec(text) ?? [];
  if (leaseTitle) return 'lease';
  if (internshipTitle) return 'internship';
  if (employmentTitle) return 'tripartite';

  if (/(?:出租人|出租方)/u.test(text) && /(?:承租人|承租方)/u.test(text)) return 'lease';
  if (/实习单位|实习岗位|实习指导/u.test(text)) return 'internship';
  if (/三方协议|毕业生就业/u.test(text)) return 'tripartite';
  if (/租赁|出租人|承租人|租金|租房/u.test(text)) return 'lease';
  if (/实习|在校学生/u.test(text)) return 'internship';
  return null;
}
