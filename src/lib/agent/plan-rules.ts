import type { ContractType } from '@/lib/types';

const priorityDimensions: Record<ContractType, string[]> = {
  tripartite: ['违约金与服务期', '解除与争议'],
  internship: ['报酬与工时', '解除与违约'],
  lease: ['押金与退还', '提前解约与违约'],
};

export function prioritizeReviewDimensions<T extends { name: string }>(dimensions: T[], contractType: ContractType): T[] {
  const priority = priorityDimensions[contractType];
  return [
    ...dimensions.filter(({ name }) => priority.includes(name)),
    ...dimensions.filter(({ name }) => !priority.includes(name)),
  ];
}

export function detectContractType(fullText: string): ContractType | null {
  if (/租赁|出租人|承租人|租金|租房/.test(fullText)) return 'lease';
  if (/就业协议|三方协议|毕业生就业/.test(fullText)) return 'tripartite';
  if (/实习|在校学生/.test(fullText)) return 'internship';
  return null;
}
