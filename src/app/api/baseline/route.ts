import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { diffContract } from '@/lib/baseline/engine';
import { getBaseline } from '@/lib/baseline/registry';
import { ContractTypeSchema } from '@/lib/llm/schema';

export const maxDuration = 30;

const inputSchema = z.object({
  fullText: z.string().max(200_000).refine((text) => text.trim().length > 0),
  contractType: ContractTypeSchema,
});

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'baseline', { limit: 60, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return Response.json({ ok: false, error: '请提供合同原文和有效的合同类型' }, { status: 400 });
  }
  const { fullText, contractType } = input.data;
  const baseline = getBaseline(contractType);
  if (!baseline) {
    return Response.json({ ok: false, error: '暂不支持该合同类型的基准比对' }, { status: 404 });
  }
  try {
    return Response.json({ ok: true, data: diffContract(fullText, baseline) });
  } catch {
    return Response.json({ ok: false, error: '基准比对失败，请重试' }, { status: 500 });
  }
}
