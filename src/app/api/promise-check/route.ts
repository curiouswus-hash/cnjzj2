import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { extractPromiseTerms } from '@/lib/agent/promise-check';

export const maxDuration = 60;

const text = z.string().trim().min(1).max(200_000);
const requestSchema = z.object({ tripartiteText: text, laborText: text });

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'promise-check', { limit: 20, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = requestSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) {
    return Response.json({ ok: false, error: '请提供两份合同的文字内容。' }, { status: 400 });
  }
  try {
    const data = await extractPromiseTerms(input.data.tripartiteText, input.data.laborText);
    return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, error: '条款抽取失败，请稍后重试。' }, { status: 502 });
  }
}
