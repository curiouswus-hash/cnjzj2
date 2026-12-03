import { create } from 'zustand';
import type { AuditEntry, DocIndex, NegotiationTone, ReviewFile, ReviewPlanWithProgress, RiskItem } from '@/lib/types';

type Phase = 'idle' | 'planning' | 'reviewing' | 'complete';
export type NegotiationCache = Record<`${string}:${NegotiationTone}`, string>;

type ReviewStore = {
  file: ReviewFile | null;
  docIndex: DocIndex | null;
  phase: Phase;
  plan: ReviewPlanWithProgress | null;
  planError: string;
  risks: RiskItem[];
  negotiationCache: NegotiationCache;
  restored: boolean;
  auditLog: AuditEntry[];
  focusedDimensionId: string | null;
  setFile: (file: ReviewFile) => void;
  setFocusedDimensionId: (dimensionId: string | null) => void;
  pushAudit: (entry: Omit<AuditEntry, 'id'>) => void;
};

export const emptyReview = {
  phase: 'idle',
  plan: null,
  planError: '',
  risks: [],
  negotiationCache: {},
  restored: false,
  auditLog: [],
  focusedDimensionId: null,
} satisfies Pick<ReviewStore, 'phase' | 'plan' | 'planError' | 'risks' | 'negotiationCache' | 'restored' | 'auditLog' | 'focusedDimensionId'>;

export const useReviewStore = create<ReviewStore>((set) => ({
  ...emptyReview,
  file: null,
  docIndex: null,
  setFile: (file) => set({ ...emptyReview, file, docIndex: null }),
  setFocusedDimensionId: (focusedDimensionId) => set({ focusedDimensionId }),
  pushAudit: (entry) => set(({ auditLog }) => ({ auditLog: [...auditLog, { ...entry, id: String(auditLog.length + 1) }] })),
}));
