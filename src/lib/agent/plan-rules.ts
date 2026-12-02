import type { ContractType } from '@/lib/types';

export function detectContractType(fullText: string): ContractType | null {
  if (/租赁|出租人|承租人|租金|租房/.test(fullText)) return 'lease';
  if (/就业协议|三方协议|毕业生就业/.test(fullText)) return 'tripartite';
  if (/实习|在校学生/.test(fullText)) return 'internship';
  return null;
}
