import { z } from 'zod';
import { guardRequest } from '@/lib/api/guard';
import { challengeRisk } from '@/lib/agent/challenger';
import { challengeLimitMessage, duplicateChallengeReasonMessage, hasDuplicateChallengeReason, maxChallengeCount } from '@/lib/challenge';
import { LLMError } from '@/lib/llm/client';
import { NDJSON_CONTENT_TYPE, streamNdjson } from '@/lib/llm/ndjson';
import { ChallengeHistorySchema, ChallengeReasonSchema, ContractTypeSchema, RiskItemSchema } from '@/lib/llm/schema';
import { fitStatute } from '@/lib/rag/statute-fit';
import { findStatuteById } from '@/lib/rag/statutes';
import { allowsReportStatute, sanitizeReportText } from '@/lib/review-output';
import type { StatuteSearchTrace } from '@/lib/types';

const ChallengeRequestSchema = z.object({
  riskId: z.string().trim().min(1),
  risk: RiskItemSchema,
  userReason: ChallengeReasonSchema,
  history: ChallengeHistorySchema.optional(),
  fullText: z.string().max(200_000).refine((text) => text.trim().length > 0),
  contractType: ContractTypeSchema,
});

function getErrorMessage(error: unknown): string {
  return error instanceof LLMError ? error.message : '复核这条结论失败，请重试。';
}

export async function POST(request: Request): Promise<Response> {
  const blocked = guardRequest(request, 'challenge', { limit: 40, windowMs: 10 * 60_000, maxBytes: 1024 * 1024 });
  if (blocked) return blocked;
  const input = ChallengeRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!input.success) {
    return Response.json({ ok: false, error: '请提供有效的原结论、复核理由、复核历史、合同全文和合同类型。' }, { status: 400 });
  }

  const { riskId, risk, userReason, history = risk.challengeHistory, fullText, contractType } = input.data;
  if (riskId !== risk.id) {
    return Response.json({ ok: false, error: '原结论 ID 不匹配。' }, { status: 400 });
  }
  if (risk.status === 'challenged') {
    return Response.json({ ok: false, error: '这条结论正在复核。' }, { status: 409 });
  }
  if (risk.challengeCount >= maxChallengeCount || history.length >= maxChallengeCount) {
    return Response.json({ ok: false, error: challengeLimitMessage }, { status: 409 });
  }
  if (risk.challengeCount > 0 && risk.challengeCount !== history.length) {
    return Response.json({ ok: false, error: '请提供完整的复核历史。' }, { status: 400 });
  }
  if (hasDuplicateChallengeReason(userReason, history)) {
    return Response.json({ ok: false, error: duplicateChallengeReasonMessage }, { status: 409 });
  }

  async function runChallenge(onSearch?: (trace: StatuteSearchTrace) => void) {
    const result = await challengeRisk({ risk, userReason, history, fullText, contractType }, onSearch);
    const candidate = result.newStatuteId ? findStatuteById(result.newStatuteId, contractType) : null;
    const newStatute = candidate && allowsReportStatute(candidate, contractType)
      ? fitStatute(candidate, `${risk.title} ${risk.issue} ${risk.quote}`, contractType) : null;
    return {
      ...result,
      reason: sanitizeReportText(result.reason, contractType, 16),
      newStatuteId: newStatute ? result.newStatuteId : null,
      newStatute,
    };
  }

  if (request.headers.get('accept')?.includes(NDJSON_CONTENT_TYPE)) {
    return streamNdjson(async (write) => {
      const data = await runChallenge((trace) => {
        const query = sanitizeReportText(trace.query, contractType, 1, '已过滤的检索词');
        write({ type: 'statute-search', ...trace, query });
      });
      write({ type: 'challenge', data });
    }, { getErrorMessage });
  }

  try {
    return Response.json({ ok: true, data: await runChallenge() });
  } catch (error) {
    const status = error instanceof LLMError ? (error.kind === 'timeout' ? 504 : 502) : 500;
    return Response.json({ ok: false, error: getErrorMessage(error) }, { status });
  }
}
