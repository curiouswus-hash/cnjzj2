import { create } from 'zustand';
import type { AuditEntry, DocIndex, NegotiationResult, NegotiationTone, PhotoReviewFile, ReviewFile, ReviewPlanWithProgress, RiskItem, SourceMode } from '@/lib/types';

type Phase = 'idle' | 'planning' | 'reviewing' | 'complete';
export type NegotiationCache = Record<`${string}:${NegotiationTone}`, NegotiationResult>;

type ReviewStore = {
  reviewId: string | null;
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
  setFile: (id: string, file: ReviewFile) => void;
  setPhoto: (id: string, file: PhotoReviewFile, docIndex: DocIndex) => void;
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
} satisfies Pick<ReviewStore, 'phase' | 'plan' | 'planError' | 'risks' | 'negotiationCache' | 'restored' | 'auditLog'>;

export const useReviewStore = create<ReviewStore>((set) => ({
  ...emptyReview,
  reviewId: null,
  file: null,
  sourceMode: 'pdf',
  docIndex: null,
  setFile: (reviewId, file) => set({ ...emptyReview, reviewId, file, sourceMode: file.image ? 'image' : 'pdf', docIndex: null }),
  setPhoto: (reviewId, file, docIndex) => set({ ...emptyReview, reviewId, file, sourceMode: 'image', docIndex }),
  pushAudit: (entry) => set(({ auditLog }) => ({ auditLog: [...auditLog, { ...entry, id: String(auditLog.length + 1) }] })),
}));
