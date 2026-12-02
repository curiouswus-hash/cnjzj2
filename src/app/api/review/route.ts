import { z } from 'zod';
import { reviewDimension } from '@/lib/agent/reviewer';
import { LLMError } from '@/lib/llm/client';
import type { StreamEvent } from '@/lib/llm/ndjson';
import { ContractTypeSchema } from '@/lib/llm/schema';

const ReviewRequestSchema = z.object({
  fullText: z.string().refine((text) => text.trim().length > 0),
  contractType: ContractTypeSchema,
  dimension: z.object({ name: z.string().trim().min(1), reason: z.string().trim().min(1) }),
});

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
          write({ type: 'error', message: '请提供合同原文、有效的合同类型，以及审查维度的名称和理由。' });
          return;
        }
        const { risks } = await reviewDimension(input.data);
        for (const risk of risks) write({ type: 'risk', data: risk });
      } catch (error) {
        const message = error instanceof LLMError ? error.message : '审查这个维度失败，请稍后重试。';
        write({ type: 'error', message });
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
