import { normalizeChallengeText } from '@/lib/challenge';
import { chat, LLMError } from '@/lib/llm/client';
import { ChallengeResultSchema, type ChallengeResult } from '@/lib/llm/schema';
import { getStatuteId, searchStatutes } from '@/lib/rag/statutes';
import type { ChallengeHistoryEntry, ContractType, RiskItem, StatuteSearchTrace } from '@/lib/types';
import { selfCheckDimension } from './plan-rules';
import { CHALLENGER_PROMPT } from './prompts';

const DISALLOWED_REPLY = /(?:理解|解读)(?:有误|有偏差|偏差)|(?:误读|读错)了?原文|看漏了?条款|您的意见已收到/u;

export function validateChallengeReply(raw: string, compactContract: string, previousReplies: readonly string[] = []):
  | { ok: true; decision: ChallengeResult['decision']; reason: string }
  | { ok: false; feedback: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, feedback: '上一份输出不是有效 JSON。' };
  }
  const result = ChallengeResultSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, feedback: '请只返回 decision（uphold 或 retract）和包含具体复核理由的字符串 reason。' };
  }

  const { decision, reason } = result.data;
  const compactReason = normalizeChallengeText(reason);
  const length = [...compactReason].length;
  if (length < 80 || length > 240) {
    return { ok: false, feedback: 'reason 实际为 ' + length + ' 字，须为 80–240 字（含标点，不计空白），建议 100–180 字。' };
  }
  if (DISALLOWED_REPLY.test(reason)) {
    return { ok: false, feedback: 'reason 含禁用措辞，请直接说明判断标准和具体依据。' };
  }
  if (previousReplies.some((reply) => normalizeChallengeText(reply) === compactReason)) {
    return { ok: false, feedback: 'reason 与历史回复重复，请针对本次异议说明理由。' };
  }
  if (decision === 'uphold') {
    const paragraphs = reason.split(/\n\s*\n/u);
    if (paragraphs.length !== 3) {
      return { ok: false, feedback: '维持结论时 reason 必须恰好三段，段间用两个换行分隔。' };
    }
    const quotes = (paragraphs.at(-1) ?? '').matchAll(/「([^」]+)」/gu);
    if (![...quotes].some(([, quote]) => {
      const evidence = normalizeChallengeText(quote ?? '');
      return evidence.length > 0 && compactContract.includes(evidence);
    })) {
      return { ok: false, feedback: '维持结论时，末段必须用「」逐字引用至少一处非空的连续合同原文。' };
    }
  }
  return { ok: true, decision, reason };
}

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
  const previousReplies = history.map(({ reply }) => reply);
  const compactContract = normalizeChallengeText(fullText);
  let feedback = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat([
        {
          role: 'system',
          content: prompt + (attempt === 0 ? '' : `\n上一份回复未通过校验：${feedback} 请按要求重写有效 JSON。`),
        },
        { role: 'user', content: input },
      ], { json: true, retryInvalidOutput: false });
      const result = validateChallengeReply(raw, compactContract, previousReplies);
      if (result.ok) return { decision: result.decision, reason: result.reason, newStatuteId: null };
      feedback = result.feedback;
    } catch (error) {
      if (!(error instanceof LLMError) || error.kind !== 'parse') throw error;
      feedback = '上一份输出不是有效 JSON。';
    }
  }

  throw new LLMError('模型没有返回完整的复核结果，请重试。', 'parse');
}
