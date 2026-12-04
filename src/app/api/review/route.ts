import { z } from 'zod';
import { reviewContract, streamReviewDimension } from '@/lib/agent/reviewer';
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
    dimensions: z.array(ReviewDimensionSchema.extend({ id: DimensionIdSchema }))
      .length(5)
      .refine((dimensions) => new Set(dimensions.map(({ id }) => id)).size === dimensions.length),
  }),
]);

function getErrorMessage(error: unknown): string {
  return error instanceof LLMError ? error.message : '审查这个维度失败，请稍后重试。';
}

export async function POST(request: Request): Promise<Response> {
  const input = ReviewRequestSchema.safeParse(await request.json().catch(() => undefined));
  return streamNdjson(async (write) => {
    if (!input.success) {
      write({ type: 'error', message: '请提供合同原文、有效的合同类型，以及单个维度或带 ID 的五个维度。' });
      return;
    }
    if ('dimensions' in input.data) {
      const result = await reviewContract(input.data, (trace) => { write({ type: 'statute-search', ...trace }); });
      for (const { dimensionName, cause } of result.errors) {
        write({ type: 'error', message: `${dimensionName}：${getErrorMessage(cause)}` });
      }
      for (const risk of result.risks) write({ type: 'risk', data: risk });
      for (const dimension of result.checkedDimensions) write({ type: 'reviewed', ...dimension });
      return;
    }

    for await (const event of streamReviewDimension(input.data)) {
      if (!write(event)) return;
    }
  }, { status: input.success ? 200 : 400, getErrorMessage });
}
