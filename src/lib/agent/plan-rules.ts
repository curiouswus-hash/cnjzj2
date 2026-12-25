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

export type ContractTypeDetection = {
  type: ContractType | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  scores: Record<ContractType, number>;
  reasons: string[];
  outOfScope?: 'labor';
};

export const laborScopeMessage = '当前仅支持三方协议、实习协议和租房合同。劳动合同或聘用合同建议使用「入职前核对」。若识别有误，请手动选择类型。';

function laborTitle(fullText: string, text: string) {
  // PDF 页眉可能单独占一行。正文引用劳动合同、劳动合同法或劳动合同期限不作为标题。
  const heading = fullText.slice(0, 160).normalize('NFKC').split(/[\r\n]+/u).slice(0, 4)
    .map(line => line.replace(/\s+/gu, ''));
  const title = /^(?:固定期限|无固定期限|全日制|非全日制|事业单位|员工|职工)?(劳动合同|聘用合同)书?(?=$|甲方|乙方|用人单位|劳动者|编号|合同编号|[(:《])/u;
  for (const line of heading) {
    const match = title.exec(line);
    if (match) return match[1];
    if (Object.values(signals).some(signal => signal.title.test(line)) || line.includes('三方协议')) return;
  }
  return title.exec(text)?.[1];
}

const signals = {
  lease: {
    title: /房屋租赁合同|住房租赁合同|保障性租赁住房合同|公共租赁住房合同|公租房(?:租赁)?合同|租赁合同|租房合同|租住(?:协议|合同)|房屋租赁协议/u,
    file: /租|公寓|住房/u,
    keywords: ['出租人', '承租人', '租赁期限', '租金', '押金', '保证金', '房屋', '租赁房屋', '水电费', '物业管理费', '维修', '转租', '退租', '租期', '交付房屋', '住房'],
  },
  internship: {
    title: /岗位实习(?:三方)?(?:协议|合同)|实习(?:三方)?(?:协议|合同)|职业学校学生实习协议/u,
    file: /实习/u,
    keywords: ['实习', '实习单位', '实习学生', '实习报酬', '实习期限', '实习岗位', '指导老师', '实习指导', '职业学院', '在校学生', '顶岗实习'],
  },
  tripartite: {
    // The recruitment safety sample splits its heading across a category and a title.
    title: /(?:毕业生|高校)就业(?:三方)?(?:协议|合同)|就业协议书|就业三方协议|^毕业生就业.{0,24}招聘协议/u,
    file: /三方|就业/u,
    keywords: ['毕业生', '就业协议', '就业推荐', '报到证', '报到单位', '档案', '户口', '用人单位', '丙方', '学校就业', '三方'],
  },
};

export function detectContractTypeDetailed(fullText: string, fileName = ''): ContractTypeDetection {
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/gu, '');
  const text = normalize(fullText);
  const lines = fullText.split(/[\r\n]+/u).map(line => line.replace(/\s+/gu, '')).filter(Boolean);
  const heading = lines.slice(0, 6).filter(line => line.length <= 60 && !/[。；！？]/u.test(line)).join('').slice(0, 240);
  const name = normalize(fileName.replace(/\.[^.]+$/u, '').replace(/^扫描件-/u, ''));
  const scores = { lease: 0, internship: 0, tripartite: 0 };
  const reasons: string[] = [];
  const labor = laborTitle(fullText, text);
  if (labor) {
    const features = ['劳动者', '用人单位', '工资', '社保', '社会保险', '劳动报酬', '聘用单位', '受聘人员'].filter(word => text.includes(word));
    if (features.length || text === labor || text === labor + '书') {
      reasons.push(`标题为「${labor}」`);
      if (features.length) reasons.push(`正文含${features.join('、')}`);
      return { type: null, confidence: 'none', scores, reasons, outOfScope: 'labor' };
    }
  }
  // Stable sort preserves this priority only among tied candidates.
  const order: [ContractType, ContractType, ContractType] = text.includes('实习')
    ? ['internship', 'lease', 'tripartite'] : ['lease', 'internship', 'tripartite'];
  for (const type of order) {
    const { title, file, keywords } = signals[type];
    if (title.test(heading) || (type === 'tripartite' && heading.includes('三方协议') && !heading.includes('实习三方'))) {
      scores[type] += 6;
      reasons.push(`${type} 标题 +6`);
    }
    if (file.test(name)) {
      scores[type] += 4;
      reasons.push(`${type} 文件名 +4`);
    }
    const hits = keywords.filter(word => text.includes(word)).slice(0, 6);
    scores[type] += hits.length;
    if (hits.length) reasons.push(`${type} 正文（${hits.join('、')}）+${hits.length}`);
  }
  const [first, second] = order.sort((a, b) => scores[b] - scores[a]);
  const best = scores[first];
  const lead = best - scores[second];
  const confidence = best >= 6 && lead >= 3 ? 'high'
    : best >= 3 && lead >= 1 ? 'medium' : best >= 2 ? 'low' : 'none';
  return { type: confidence === 'none' ? null : first, confidence, scores, reasons };
}

export function detectContractType(fullText: string, fileName?: string): ContractType | null {
  return detectContractTypeDetailed(fullText, fileName).type;
}
