import { z } from 'zod';
import { generatePlan } from '@/lib/agent/planner';
import { LLMError } from '@/lib/llm/client';
import { ContractTypeSchema } from '@/lib/llm/schema';

const PlanRequestSchema = z.object({
  fullText: z.string({ error: 'fullText 必须是字符串。' })
    .transform((text) => text.slice(0, 8_000))
    .refine((text) => text.trim().length > 0, 'fullText 不能为空。'),
  contractType: ContractTypeSchema.optional(),
}, { error: '请求体必须是 JSON 对象。' });

export async function POST(request: Request): Promise<Response> {
  const input = PlanRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) {
    const error = input.error.issues[0]?.message ?? '请求参数无效。';
    return Response.json({ ok: false, error }, { status: 400 });
  }

  try {
    const data = await generatePlan(input.data.fullText, input.data.contractType);
    return Response.json({ ok: true, data });
  } catch (error) {
    if (error instanceof LLMError) {
      const status = error.kind === 'timeout' ? 504 : 502;
      return Response.json({ ok: false, error: error.message }, { status });
    }
    return Response.json({ ok: false, error: '生成审查计划失败，请稍后重试。' }, { status: 500 });
  }
}
