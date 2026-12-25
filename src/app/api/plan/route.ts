import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { generatePlanDetailed } from '@/lib/agent/planner';
import { laborScopeMessage } from '@/lib/agent/plan-rules';
import { ContractTypeSchema } from '@/lib/llm/schema';

const PlanRequestSchema = z.object({
  fullText: z.string({ error: 'fullText 必须是字符串。' })
    .max(200_000, '合同全文不能超过 20 万字。')
    .refine((text) => text.trim().length > 0, 'fullText 不能为空。'),
  contractType: ContractTypeSchema.optional(),
  fileName: z.string().max(200).optional(),
}, { error: '请求体必须是 JSON 对象。' });

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'plan', { limit: 60, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = PlanRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) {
    const error = input.error.issues[0]?.message ?? '请求参数无效。';
    return Response.json({ ok: false, error }, { status: 400 });
  }

  try {
    const { data, detection } = generatePlanDetailed(input.data.fullText, input.data.contractType, input.data.fileName);
    if (detection?.outOfScope === 'labor') {
      const { confidence, reasons, outOfScope } = detection;
      return Response.json({ ok: false, error: laborScopeMessage, confidence, reasons, outOfScope }, { status: 400 });
    }
    if (!data) {
      return Response.json({ ok: false, error: '无法判断合同类型，请通过 contractType 指定合同类型。' }, { status: 400 });
    }
    return Response.json({ ok: true, data });
  } catch {
    return Response.json({ ok: false, error: '生成审查计划失败，请稍后重试。' }, { status: 500 });
  }
}
