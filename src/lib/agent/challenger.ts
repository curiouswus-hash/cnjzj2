import { normalizeChallengeText } from '@/lib/challenge';
import { chat, LLMError } from '@/lib/llm/client';
import { ChallengeResultSchema, type ChallengeResult } from '@/lib/llm/schema';
import { getStatuteId, searchStatutes } from '@/lib/rag/statutes';
import type { ChallengeHistoryEntry, ContractType, RiskItem, StatuteSearchTrace } from '@/lib/types';
import { CHALLENGER_PROMPT } from './prompts';

export async function challengeRisk({ risk, userReason, history, fullText, contractType }: {
  risk: RiskItem;
  userReason: string;
  history: ChallengeHistoryEntry[];
  fullText: string;
  contractType: ContractType;
}, onSearch?: (trace: StatuteSearchTrace) => void): Promise<ChallengeResult> {
  const query = `${risk.title} ${userReason}`;
  const newStatutes = searchStatutes(query, contractType, 3)
    .map((statute) => ({ id: getStatuteId(statute), ...statute }));
  onSearch?.({ query, count: newStatutes.length });
  const originalStatuteId = risk.statute ? getStatuteId(risk.statute) : null;
  const { challengeCount, challengeHistory, ...originalFinding } = risk;
  const historyLines = history.map(({ order, reason, decision, reply }) => {
    const verdict = decision === 'uphold' ? 'upheld' : 'retracted';
    return `第 ${order} 次｜用户理由：${reason.replace(/\s+/g, ' ')}｜你的判定：${verdict}｜你的解释：${reply.replace(/\s+/g, ' ')}`;
  });
  const followUp = history.length > 0
    ? '你必须考虑前面几轮的讨论，不能简单重复之前的结论；如果你仍然维持，要说明这次的新理由为什么依然不成立；如果你改变了判断，要说明是哪一点让你改变了。'
    : '';
  const input = [
    JSON.stringify({ originalFinding, objection: userReason, newStatutes, contractText: fullText, contractType }),
    '',
    `此前已针对这条结论复核过 ${history.length} 次：`,
    ...historyLines,
    `本次是第 ${history.length + 1} 次复核。${followUp}`,
  ].join('\n');
  const previousReplies = history.map(({ reply }) => normalizeChallengeText(reply));

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat([
        {
          role: 'system',
          content: CHALLENGER_PROMPT + (attempt === 0 ? '' : '\n请输出有效 JSON，并在 reason 中用具体条款或原文用词回应本次异议，给出有别于历次回复的解释。'),
        },
        { role: 'user', content: input },
      ], { json: true, retryInvalidOutput: false });
      const result = ChallengeResultSchema.safeParse(JSON.parse(raw));
      if (!result.success) continue;

      const { decision, reason, newStatuteId } = result.data;
      if (previousReplies.includes(normalizeChallengeText(reason))) continue;
      const supplement = decision === 'uphold' && newStatuteId !== originalStatuteId
        ? newStatutes.find(({ id }) => id === newStatuteId)
        : undefined;
      return { decision, reason, newStatuteId: supplement?.id ?? null };
    } catch (error) {
      if (!(error instanceof LLMError) || error.kind !== 'parse') throw error;
    }
  }

  throw new LLMError('模型未给出具体的复核理由，请重试。', 'parse');
}
