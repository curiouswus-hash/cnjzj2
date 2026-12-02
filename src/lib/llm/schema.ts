import { z } from 'zod';
import type { ReviewPlan } from '@/lib/types';

export const RiskDraftSchema = z.object({
  level: z.enum(['high', 'medium', 'info']),
  title: z.string().min(4).max(40),
  quote: z.string().min(6).max(300),
  issue: z.string().min(10).max(200),
  advice: z.string().min(10).max(200),
  confidence: z.enum(['high', 'medium', 'low']),
  statuteId: z.string().nullable(),
});

export const ReviewResultSchema = z.object({
  risks: z.array(RiskDraftSchema).max(3),
  note: z.string().max(120).optional(),
});

export const ContractTypeSchema = z.enum(['tripartite', 'internship', 'lease'], {
  error: 'contractType 必须是 tripartite、internship 或 lease。',
});

export const PlanSchema = z.object({
  contractType: ContractTypeSchema,
  dimensions: z.array(z.object({
    name: z.string().trim().min(1).max(12),
    reason: z.string().trim().min(1).max(60),
  })).min(4).max(6),
});

export type RiskDraft = z.infer<typeof RiskDraftSchema>;
export type ReviewResult = z.infer<typeof ReviewResultSchema>;
export type PlanDraft = z.infer<typeof PlanSchema>;

export function normalizeRiskDraft(draft: RiskDraft): RiskDraft {
  return {
    ...draft,
    confidence: draft.statuteId === null ? 'low' : draft.confidence,
  };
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
    return {
      ok: true,
      data: { ...result.data, risks: result.data.risks.map(normalizeRiskDraft) },
    };
  }

  const error = result.error.issues.map(({ path, message }) => {
    const field = path.join('.') || '根对象';
    return `${field} ${message}`;
  }).join('\n');
  return { ok: false, error };
}
