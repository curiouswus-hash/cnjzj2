import type { ContractType } from '@/lib/types';

export type FeatureId = 'baseline' | 'ledger' | 'compare' | 'promise';
export type ContractFeature = { id: FeatureId; label: string; hint: string };

export function getContractFeatures(contractType: ContractType): ContractFeature[] {
  const compare: ContractFeature = { id: 'compare', label: '改版对比', hint: '对方发来新版？看改了什么' };
  switch (contractType) {
    case 'tripartite':
      return [
        { id: 'baseline', label: '对照示范文本', hint: '看多了、改了、少了什么' },
        { id: 'promise', label: '入职前核对', hint: '对照三方协议与劳动合同' },
        compare,
      ];
    case 'internship':
      return [
        { id: 'baseline', label: '模板对照', hint: '上传学校或单位模板比对' },
        compare,
      ];
    case 'lease':
      return [
        { id: 'ledger', label: '时间轴账本', hint: '首月费用、逾期违约金、退租时间' },
        compare,
      ];
  }
}
