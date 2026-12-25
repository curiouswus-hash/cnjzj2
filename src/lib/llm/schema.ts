import { z } from 'zod';
import { reviewDimensionCount } from '@/lib/agent/plan-rules';
import { maxChallengeCount, normalizeChallengeText } from '@/lib/challenge';
import type { ReviewPlan, RiskItem } from '@/lib/types';

export const RiskDraftSchema = z.object({
  level: z.enum(['high', 'medium', 'info']),
  title: z.string().min(4).max(40),
  quote: z.string().min(6).max(300),
  issue: z.string().min(10).max(200),
  advice: z.string().min(10).max(200),
  statuteId: z.string().nullable(),
  requiredKeyword: z.string().trim().min(1).nullish().transform((keyword) => keyword ?? undefined),
});

export const ReviewResultSchema = z.object({
  risks: z.array(RiskDraftSchema),
  checkedKeywords: z.array(z.string().trim().min(1)).default([]),
  note: z.string().max(120).optional(),
});

export const ContractTypeSchema = z.enum(['tripartite', 'internship', 'lease'], {
  error: 'contractType 必须是 tripartite、internship 或 lease。',
});
export const NegotiationToneSchema = z.enum(['firm', 'soft']);

const StatuteSchema = z.object({
  code: z.string().trim().min(1),
  article: z.string().trim().min(1),
  text: z.string(),
  scope: z.array(ContractTypeSchema),
});

const ChallengeDecisionSchema = z.enum(['uphold', 'retract']);

export const ChallengeReasonSchema = z.string().trim().refine((reason) => normalizeChallengeText(reason).length > 0);

export const ChallengeHistorySchema = z.array(z.object({
  order: z.int().positive(),
  reason: ChallengeReasonSchema,
  decision: ChallengeDecisionSchema,
  reply: z.string().trim().min(1),
})).max(maxChallengeCount).refine((history) => history.every(({ order }, index) => order === index + 1));

export const RiskVerificationSchema = z.object({
  status: z.enum(['supported', 'weak', 'unsupported', 'pending']),
  reason: z.string().optional(),
  missing: z.array(z.string()).optional(),
  edit: z.object({
    status: z.enum(['ready', 'negotiate', 'invalid']),
    before: z.string().optional(),
    after: z.string().optional(),
    advice: z.string().optional(),
    problems: z.array(z.string()).optional(),
  }).optional(),
});

export const RiskRetrievalSchema = z.object({
  query: z.string().optional(),
  selectedId: z.string().nullish(),
  candidates: z.array(z.object({
    id: z.string(), code: z.string(), article: z.string(), selected: z.boolean().optional(),
  })).optional(),
});

export const ToolTraceSchema = z.object({
  name: z.string(), input: z.record(z.string(), z.unknown()),
  result: z.record(z.string(), z.unknown()), summary: z.string(),
});

export const RiskItemSchema = RiskDraftSchema.omit({ statuteId: true }).extend({
  tools: ToolTraceSchema.array().optional(),
  verification: RiskVerificationSchema.optional(),
  retrieval: RiskRetrievalSchema.optional(),
  id: z.string().trim().min(1),
  dimensionId: z.string().trim().min(1),
  exaggerated: z.boolean().optional(),
  quoteRange: z.object({ start: z.int().nonnegative(), end: z.int().positive() })
    .refine(({ start, end }) => start < end)
    .nullable(),
  approxPage: z.int().positive().optional(),
  approxSourcePage: z.int().positive().optional(),
  approxPercent: z.number().min(0).max(1).optional(),
  approxRegions: z.array(z.object({
    approxPage: z.int().positive(),
    approxSourcePage: z.int().positive().optional(),
    top: z.number().min(0).max(1),
    bottom: z.number().min(0).max(1),
    percent: z.number().min(0).max(1),
  })).optional(),
  confidence: z.enum(['high', 'medium', 'low']),
  statute: StatuteSchema.nullable(),
  status: z.enum(['proposed', 'challenged', 'upheld', 'retracted']),
  challengeCount: z.int().nonnegative().default(0),
  challengeHistory: ChallengeHistorySchema.default([]),
  negotiation: z.object({ script: z.string(), tone: NegotiationToneSchema }).optional(),
});

export const ChallengeResultSchema = z.object({
  decision: ChallengeDecisionSchema,
  reason: z.string().trim().refine((reason) => reason.replace(/[\s\p{P}\p{S}]/gu, '').length >= 16),
  newStatuteId: z.string().trim().min(1).nullable().optional(),
});

export const ChallengeResponseSchema = ChallengeResultSchema.extend({ newStatute: StatuteSchema.nullable() });

export const PlanSchema = z.object({
  contractType: ContractTypeSchema,
  dimensions: z.array(z.object({
    name: z.string().trim().min(1).max(12),
    reason: z.string().trim().min(1).max(60),
  })).length(reviewDimensionCount),
});

export type RiskDraft = z.infer<typeof RiskDraftSchema>;
export type ReviewResult = z.infer<typeof ReviewResultSchema>;
export type PlanDraft = z.infer<typeof PlanSchema>;
export type ChallengeResult = z.infer<typeof ChallengeResultSchema>;

type RiskDraftEvidence = Pick<RiskItem, 'quoteRange'> &
  Partial<Pick<RiskItem, 'dimensionId' | 'statute' | 'review' | 'verification'>> &
  { statuteId?: string | null };

export function normalizeRiskDraft<T extends RiskDraftEvidence>(draft: T): Omit<T, 'confidence'> & Pick<RiskItem, 'confidence'> {
  const { quoteRange, statuteId, statute, review, dimensionId, verification } = draft;
  // Preserve the two-stage review's low evidence rating on receipt and cache restore.
  if (verification?.edit && (verification.status === 'unsupported' || verification.status === 'pending')) {
    return { ...draft, confidence: 'low' };
  }
  const evidence = (quoteRange ? 2 : 0)
    + (statuteId || statute || review?.newStatute ? 1 : 0)
    + (dimensionId === 'selfcheck' ? 1 : 0);
  const confidence = evidence >= 3 ? 'high' : evidence === 2 ? 'medium' : 'low';
  return { ...draft, confidence };
}

export function toReviewPlan(draft: PlanDraft): ReviewPlan {
  return {
    contractType: draft.contractType,
    dimensions: draft.dimensions.map(({ name, reason }, index) => ({
      id: `d${index + 1}`,
      name,
      reason,
      status: 'pending',
    })),
  };
}

export function parseRiskResult(raw: string): { ok: true; data: ReviewResult } | { ok: false; error: string } {
  const text = raw.trim();
  const json = text.startsWith('```') && text.endsWith('```')
    ? text.slice(3, -3).replace(/^json\b/i, '').trim()
    : text;

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return { ok: false, error: '模型返回的内容不是有效的 JSON。' };
  }

  const result = ReviewResultSchema.safeParse(value);
  if (result.success) {
    return { ok: true, data: result.data };
  }

  const error = result.error.issues.map(({ path, message }) => {
    const field = path.join('.') || '根对象';
    return `${field} ${message}`;
  }).join('\n');
  return { ok: false, error };
}
