import { z } from 'zod';
import { reviewContract, reviewDimension } from '@/lib/agent/reviewer';
import { LLMError } from '@/lib/llm/client';
import type { StreamEvent } from '@/lib/llm/ndjson';
import { ContractTypeSchema } from '@/lib/llm/schema';

const ReviewBaseSchema = z.object({
  fullText: z.string().refine((text) => text.trim().length > 0),
  contractType: ContractTypeSchema,
});
const ReviewDimensionSchema = z.object({ name: z.string().trim().min(1), reason: z.string().trim().min(1) });
const ReviewRequestSchema = z.union([
  ReviewBaseSchema.extend({ dimension: ReviewDimensionSchema }),
  ReviewBaseSchema.extend({
    dimensions: z.array(ReviewDimensionSchema.extend({ id: z.string().trim().min(1) }))
      .length(5)
      .refine((dimensions) => new Set(dimensions.map(({ id }) => id)).size === dimensions.length),
  }),
]);

function getErrorMessage(error: unknown): string {
  return error instanceof LLMError ? error.message : '审查这个维度失败，请稍后重试。';
}

export async function POST(request: Request): Promise<Response> {
  const input = ReviewRequestSchema.safeParse(await request.json().catch(() => undefined));
  const encoder = new TextEncoder();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      function write(event: StreamEvent): void {
        if (!cancelled) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      }

      try {
        if (!input.success) {
          write({ type: 'error', message: '请提供合同原文、有效的合同类型，以及单个维度或带 ID 的五个维度。' });
          return;
        }
        if ('dimensions' in input.data) {
          const result = await reviewContract(input.data);
          for (const { dimensionName, cause } of result.errors) {
            write({ type: 'error', message: `${dimensionName}：${getErrorMessage(cause)}` });
          }
          for (const risk of result.risks) write({ type: 'risk', data: risk });
        } else {
          const { risks } = await reviewDimension(input.data);
          for (const risk of risks) write({ type: 'risk', data: risk });
        }
      } catch (error) {
        write({ type: 'error', message: getErrorMessage(error) });
      } finally {
        write({ type: 'done' });
        if (!cancelled) controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    status: input.success ? 200 : 400,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
