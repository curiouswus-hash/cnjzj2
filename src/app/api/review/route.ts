import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { orderReviewDimensions, otherReviewDimension, reviewDimensionCount, selfCheckDimension } from '@/lib/agent/plan-rules';
import { reviewContract, reviewContractByDimension, streamReviewDimension } from '@/lib/agent/reviewer';
import { LLMError } from '@/lib/llm/client';
import { streamNdjson, type StreamEvent } from '@/lib/llm/ndjson';
import { ContractTypeSchema } from '@/lib/llm/schema';
import { sanitizeReportText, sanitizeReviewFinding } from '@/lib/review-output';

export const maxDuration = 60;

const ReviewBaseSchema = z.object({
  source: z.enum(['pdf', 'image']).optional(),
  mode: z.enum(['fast', 'deep']).optional(),
  fullText: z.string().max(200_000).refine((text) => text.trim().length > 0),
  contractType: ContractTypeSchema,
});
const DimensionIdSchema = z.string().trim().min(1);
const ReviewDimensionSchema = z.object({
  id: DimensionIdSchema.optional(),
  name: z.string().trim().min(1),
  reason: z.string().trim().min(1),
});
const ReviewRequestSchema = z.union([
  ReviewBaseSchema.extend({ dimension: ReviewDimensionSchema, requiredKeyword: z.string().trim().min(1).optional() }),
  ReviewBaseSchema.extend({
    pageStarts: z.array(z.int().positive()).optional(),
    dimensions: z.array(ReviewDimensionSchema.extend({ id: DimensionIdSchema }))
      .length(reviewDimensionCount)
      .refine((dimensions) => dimensions.every(({ id }) => id !== selfCheckDimension.id && id !== otherReviewDimension.id)
        && new Set(dimensions.map(({ id }) => id)).size === dimensions.length),
  }).refine(({ dimensions, contractType }) => orderReviewDimensions(dimensions, contractType) !== null),
]);

function getErrorMessage(error: unknown): string {
  return error instanceof LLMError ? error.message : '审查失败，请稍后重试。';
}

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'review', { limit: 30, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = ReviewRequestSchema.safeParse(await request.json().catch(() => undefined));
  return streamNdjson(async (write) => {
    if (!input.success) {
      write({ type: 'error', message: '请提供合同原文、有效的合同类型，以及单个维度或带 ID 的完整七维计划。' });
      return;
    }
    const { data } = input;
    const { contractType } = data;
    const writeProgress = (event: StreamEvent) => {
      if (event.type === 'review-audit') return write({ ...event, message: sanitizeReportText(event.message, contractType) });
      if (event.type === 'statute-search') return write({ ...event, query: sanitizeReportText(event.query, contractType, 1, '已过滤的检索词') });
      return write(event);
    };
    if ('dimensions' in data) {
      const useTwoStage = data.mode === 'deep'
        || (data.mode === undefined && process.env.CONTRACT_REVIEW_MODE === 'two-stage');
      const runReview = useTwoStage ? reviewContract : reviewContractByDimension;
      const result = await runReview(data, writeProgress, request.signal);
      for (const risk of result.risks) {
        if (!write({ type: 'risk', data: sanitizeReviewFinding(risk, contractType) })) return;
      }
      for (const dimension of result.checkedDimensions) if (!write({ type: 'reviewed', ...dimension })) return;
      return;
    }

    for await (const event of streamReviewDimension(data, request.signal)) {
      if (event.type === 'risk') {
        if (!write({ ...event, data: sanitizeReviewFinding(event.data, contractType) })) return;
      } else if (!writeProgress(event)) return;
    }
  }, { status: input.success ? 200 : 400, getErrorMessage });
}
