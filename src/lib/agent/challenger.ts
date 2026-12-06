import { normalizeChallengeText } from '@/lib/challenge';
import { chat, LLMError } from '@/lib/llm/client';
import { ChallengeResultSchema, type ChallengeResult } from '@/lib/llm/schema';
import { getStatuteId, searchStatutes } from '@/lib/rag/statutes';
import type { ChallengeHistoryEntry, ContractType, RiskItem, StatuteSearchTrace } from '@/lib/types';
import { selfCheckDimension } from './plan-rules';
import { CHALLENGER_PROMPT } from './prompts';

const DISALLOWED_REPLY = /(?:理解|解读)(?:有误|有偏差|偏差)|(?:误读|读错)了?原文|看漏了?条款|您的意见已收到/u;

export async function challengeRisk({ risk, userReason, history, fullText, contractType }: {
  risk: RiskItem;
  userReason: string;
  history: ChallengeHistoryEntry[];
  fullText: string;
  contractType: ContractType;
}, onSearch?: (trace: StatuteSearchTrace) => void): Promise<ChallengeResult> {
  const query = `${risk.title} ${userReason}`;
  const isSelfCheck = risk.dimensionId === selfCheckDimension.id;
  const newStatutes = isSelfCheck ? [] : searchStatutes(query, contractType, 3)
    .map((statute) => ({ ...statute, id: getStatuteId(statute) }));
  if (!isSelfCheck) onSearch?.({ query, count: newStatutes.length });
  const prompt = isSelfCheck
    ? CHALLENGER_PROMPT + '\n本条是合同自检结论。仅对照 issue 中的两处合同原文及上下文判断冲突是否成立。维持时在最后一段分别引用两处原文，不进行法律评价或引用法条。'
    : CHALLENGER_PROMPT;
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
  const compactContract = normalizeChallengeText(fullText);
  let lengthFeedback = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat([
        {
          role: 'system',
          content: prompt + (attempt === 0 ? '' : `\n${lengthFeedback}请按要求重写有效 JSON，reason 写到 100 至 125 字。维持分三段，每段一句，末段只保留必要的短引文。撤回要指出错误和正确的判断标准。回复须与历史有别。`),
        },
        { role: 'user', content: input },
      ], { json: true, retryInvalidOutput: false });
      const result = ChallengeResultSchema.safeParse(JSON.parse(raw));
      if (!result.success) continue;

      const { decision, reason } = result.data;
      const compactReason = normalizeChallengeText(reason);
      const length = [...compactReason].length;
      if (length < 80 || length > 150) {
        lengthFeedback = `上一份 reason 共 ${length} 字。`;
        continue;
      }
      if (DISALLOWED_REPLY.test(reason) || previousReplies.includes(compactReason)) continue;

      if (decision === 'uphold') {
        const paragraphs = reason.split(/\n\s*\n/u);
        const quotes = (paragraphs.at(-1) ?? '').matchAll(/「([^」]+)」/gu);
        if (paragraphs.length !== 3 || ![...quotes].some(([, quote]) => {
          const evidence = normalizeChallengeText(quote ?? '');
          return evidence.length > 0 && compactContract.includes(evidence);
        })) continue;
      }

      return { decision, reason, newStatuteId: null };
    } catch (error) {
      if (!(error instanceof LLMError) || error.kind !== 'parse') throw error;
    }
  }

  throw new LLMError('模型未给出具体的复核理由，请重试。', 'parse');
}
