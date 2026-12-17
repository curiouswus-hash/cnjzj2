import sichuan from '@/data/baselines/tripartite-sichuan.json';
import type { ContractType } from '@/lib/types';
import type { Baseline } from './types';

const baselines: Partial<Record<ContractType, Baseline>> = {
  tripartite: { ...sichuan, contractType: 'tripartite' },
};

export function getBaseline(contractType: ContractType): Baseline | null {
  return baselines[contractType] ?? null;
}
