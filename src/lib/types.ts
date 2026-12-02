export type Rect = { page: number; x: number; y: number; w: number; h: number };

export type TextBlock = {
  id: string;
  str: string;
  page: number;
  rect: Rect;
  charStart: number;
  charEnd: number;
};

export type DocIndex = {
  fileName: string;
  pageCount: number;
  fullText: string;
  blocks: TextBlock[];
};

export type ContractType = 'tripartite' | 'internship' | 'lease';

export type DimensionStatus = 'pending' | 'running' | 'done' | 'skipped';

export type Dimension = {
  id: string;
  name: string;
  reason: string;
  status: DimensionStatus;
};

export type ReviewPlan = {
  contractType: ContractType;
  dimensions: Dimension[];
};

export type RiskLevel = 'high' | 'medium' | 'info';

export type RiskStatus = 'proposed' | 'challenged' | 'upheld' | 'retracted';

export type Statute = {
  code: string;
  article: string;
  text: string;
  scope: ContractType[];
};

export type RiskItem = {
  id: string;
  dimensionId: string;
  level: RiskLevel;
  title: string;
  quote: string;
  quoteRange: { start: number; end: number } | null;
  statute: Statute | null;
  issue: string;
  advice: string;
  confidence: 'high' | 'medium' | 'low';
  status: RiskStatus;
};

export type AuditEntry = {
  id: string;
  at: number;
  type: 'tool' | 'risk' | 'challenge' | 'retract' | 'uphold' | 'system';
  message: string;
};
