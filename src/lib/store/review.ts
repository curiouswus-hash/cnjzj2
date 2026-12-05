import { create } from 'zustand';
import type { AuditEntry, DocIndex, NegotiationTone, PhotoReviewFile, ReviewFile, ReviewPlanWithProgress, RiskItem, SourceMode } from '@/lib/types';

type Phase = 'idle' | 'planning' | 'reviewing' | 'complete';
export type NegotiationCache = Record<`${string}:${NegotiationTone}`, string>;

type ReviewStore = {
  file: ReviewFile | null;
  sourceMode: SourceMode;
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
  setPhoto: (file: PhotoReviewFile, docIndex: DocIndex) => void;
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
  sourceMode: 'pdf',
  docIndex: null,
  setFile: (file) => set({ ...emptyReview, file, sourceMode: file.image ? 'image' : 'pdf', docIndex: null }),
  setPhoto: (file, docIndex) => set({ ...emptyReview, file, sourceMode: 'image', docIndex }),
  setFocusedDimensionId: (focusedDimensionId) => set({ focusedDimensionId }),
  pushAudit: (entry) => set(({ auditLog }) => ({ auditLog: [...auditLog, { ...entry, id: String(auditLog.length + 1) }] })),
}));
