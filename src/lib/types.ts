import type { OcrPageMeta } from './ocr/blocks';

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
  totalPages?: number;
  truncated?: boolean;
  fullText: string;
  blocks: TextBlock[];
  source?: 'image';
};

type ReviewFileData = { fileName: string; fileBuffer: ArrayBuffer };

export type SourceMode = 'pdf' | 'image';

export type PhotoPage = { fileBuffer: ArrayBuffer; width: number; height: number };
export type PhotoRegion = { approxPage: number; approxSourcePage?: number; top: number; bottom: number; percent: number };
export type PhotoLocation = { approxPage: number; approxSourcePage?: number; approxPercent: number; regions?: PhotoRegion[] };

export type PhotoAmountConflict = { first: number; second: number; kind: 'repeat' | 'boundary'; message: string };

export type PhotoReviewFile = ReviewFileData & {
  image: {
    id: string;
    origin?: 'photo' | 'pdf-scan';
    sourceFileName?: string;
    width: number;
    height: number;
    additionalPages?: PhotoPage[];
    // Page numbers in the capture list when recognition started.
    failedPages?: number[];
    filteredBlocks?: number;
    sourcePages?: number[];
    amountConflicts?: PhotoAmountConflict[];
    pageMetas?: (OcrPageMeta | null)[];
  };
};

export type ReviewFile = (ReviewFileData & { image?: undefined }) | PhotoReviewFile;

export type ContractType = 'tripartite' | 'internship' | 'lease';
export type ReviewMode = 'fast' | 'deep';

export type DimensionStatus = 'pending' | 'running' | 'done';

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

export type ReviewDimension = Dimension & {
  count: number;
  checkedKeywordCount?: number;
  missingKeywords?: string[];
  error?: string;
};

export type ReviewPlanWithProgress = Omit<ReviewPlan, 'dimensions'> & {
  dimensions: ReviewDimension[];
  manualType?: boolean;
};

export type RiskLevel = 'high' | 'medium' | 'info';
export type NegotiationTone = 'firm' | 'soft';
export type NegotiationResult = { script: string; incomplete?: true };

export type RiskStatus = 'proposed' | 'challenged' | 'upheld' | 'retracted';
export type ChallengeDecision = 'uphold' | 'retract';

export type ChallengeHistoryEntry = {
  order: number;
  reason: string;
  decision: ChallengeDecision;
  reply: string;
};

export type Statute = {
  tags?: string[];
  code: string;
  article: string;
  text: string;
  scope: ContractType[];
};

export type StatuteSearchTrace = {
  query: string;
  count: number;
  ruleCount?: number;
  retrievalCount?: number;
  toolName?: string;
  presearch?: true;
  fallback?: true;
  failed?: true;
};

export type VerificationStatus = 'supported' | 'weak' | 'unsupported' | 'pending';

export type RiskVerification = {
  status: VerificationStatus;
  reason?: string;
  missing?: string[];
  edit?: {
    status: 'ready' | 'negotiate' | 'invalid';
    before?: string;
    after?: string;
    advice?: string;
    problems?: string[];
  };
};

export type RiskRetrieval = {
  query?: string;
  selectedId?: string | null;
  candidates?: { id: string; code: string; article: string; selected?: boolean }[];
};

export type ToolTrace = {
  name: string;
  input: Record<string, unknown>;
  result: Record<string, unknown>;
  summary: string;
};

export type RiskItem = {
  tools?: ToolTrace[];
  verification?: RiskVerification;
  retrieval?: RiskRetrieval;
  id: string;
  dimensionId: string;
  level: RiskLevel;
  exaggerated?: boolean;
  title: string;
  quote: string;
  quoteRange: { start: number; end: number } | null;
  approxPage?: number;
  approxSourcePage?: number;
  approxPercent?: number;
  approxRegions?: PhotoRegion[];
  requiredKeyword?: string;
  statute: Statute | null;
  issue: string;
  advice: string;
  confidence: 'high' | 'medium' | 'low';
  status: RiskStatus;
  challengeCount: number;
  challengeHistory: ChallengeHistoryEntry[];
  review?: { reason: string; newStatute: Statute | null };
  negotiation?: { script: string; tone: NegotiationTone };
};

export type AuditEntry = {
  id: string;
  at: number;
  type: 'tool' | 'risk' | 'challenge' | 'retract' | 'uphold' | 'system';
  message: string;
  dimensionId?: string;
  riskId?: string;
};
