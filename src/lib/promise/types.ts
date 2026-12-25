export const PROMISE_FIELDS = [
  { key: 'position', label: '岗位' },
  { key: 'location', label: '工作地点' },
  { key: 'salary', label: '劳动报酬' },
  { key: 'contractTerm', label: '合同期限' },
  { key: 'probation', label: '试用期' },
  { key: 'servicePeriod', label: '服务期' },
  { key: 'penalty', label: '违约金' },
  { key: 'hukou', label: '户口/落户' },
  { key: 'reportDate', label: '报到时间' },
  { key: 'socialInsurance', label: '社保/公积金' },
  { key: 'workHours', label: '工时/加班' },
  { key: 'other', label: '其他约定' },
] as const;

export type PromiseFieldKey = (typeof PROMISE_FIELDS)[number]['key'];
export type PromiseTerm = { value: string | null; quote?: string | null };
export type PromiseTerms = Record<PromiseFieldKey, PromiseTerm>;
export type CompareStatus = 'match' | 'better' | 'different' | 'downgrade' | 'missing' | 'new_burden' | 'unknown';
export type PromiseSeverity = 'high' | 'medium' | 'info' | 'none';
export type PromiseRow = {
  key: PromiseFieldKey;
  label: string;
  tripartite: PromiseTerm;
  labor: PromiseTerm;
  status: CompareStatus;
  severity: PromiseSeverity;
  explanation: string;
};
export type PromiseComparison = {
  rows: PromiseRow[];
  high: number;
  medium: number;
  info: number;
  none: number;
  unclear: number;
  headline: string;
  questions: string[];
};
