import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { generateNegotiation } from '@/lib/agent/negotiator';
import { LLMError } from '@/lib/llm/client';
import { ContractTypeSchema, NegotiationToneSchema, RiskItemSchema } from '@/lib/llm/schema';
import { sanitizeReportText } from '@/lib/review-output';

const requestSchema = z.object({
  riskId: z.string().trim().min(1),
  risk: RiskItemSchema.extend({
    review: z.object({ reason: z.string(), newStatute: RiskItemSchema.shape.statute }).optional(),
  }),
  contractType: ContractTypeSchema,
  fullText: z.string().max(200_000).refine((text) => text.trim().length > 0),
  tone: NegotiationToneSchema,
});

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'negotiate', { limit: 40, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = requestSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) {
    return Response.json({ ok: false, error: '请提供有效的风险结论、合同全文、合同类型和语气。' }, { status: 400 });
  }

  const { riskId, ...params } = input.data;
  if (riskId !== params.risk.id) {
    return Response.json({ ok: false, error: '风险结论 ID 不匹配。' }, { status: 400 });
  }

  try {
    const data = await generateNegotiation(params);
    const script = sanitizeReportText(data.script, params.contractType);
    return Response.json({ ok: true, data: { ...data, script } });
  } catch (error) {
    if (error instanceof LLMError) {
      return Response.json({ ok: false, error: error.message }, { status: error.kind === 'timeout' ? 504 : 502 });
    }
    return Response.json({ ok: false, error: '生成话术失败，请重试。' }, { status: 500 });
  }
}
