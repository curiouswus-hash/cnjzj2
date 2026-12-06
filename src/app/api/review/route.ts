import { z } from 'zod';
import { orderReviewDimensions, otherReviewDimension, reviewDimensionCount, selfCheckDimension } from '@/lib/agent/plan-rules';
import { reviewContract, reviewContractByDimension, streamReviewDimension } from '@/lib/agent/reviewer';
import { LLMError } from '@/lib/llm/client';
import { streamNdjson } from '@/lib/llm/ndjson';
import { ContractTypeSchema } from '@/lib/llm/schema';

const ReviewBaseSchema = z.object({
  fullText: z.string().refine((text) => text.trim().length > 0),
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
  const input = ReviewRequestSchema.safeParse(await request.json().catch(() => undefined));
  return streamNdjson(async (write) => {
    if (!input.success) {
      write({ type: 'error', message: '请提供合同原文、有效的合同类型，以及单个维度或带 ID 的完整七维计划。' });
      return;
    }
    if ('dimensions' in input.data) {
      const runReview = process.env.CONTRACT_REVIEW_MODE === 'two-stage' ? reviewContract : reviewContractByDimension;
      const result = await runReview(input.data, write, request.signal);
      for (const risk of result.risks) if (!write({ type: 'risk', data: risk })) return;
      for (const dimension of result.checkedDimensions) if (!write({ type: 'reviewed', ...dimension })) return;
      return;
    }

    for await (const event of streamReviewDimension(input.data, request.signal)) {
      if (!write(event)) return;
    }
  }, { status: input.success ? 200 : 400, getErrorMessage });
}
