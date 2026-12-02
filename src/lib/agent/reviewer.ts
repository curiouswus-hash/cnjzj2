import type { ContractType } from '@/lib/types';
import { chat, LLMError } from '@/lib/llm/client';
import { normalizeRiskDraft, parseRiskResult, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { searchStatutes } from '@/lib/rag/statutes';
import { REVIEWER_PROMPT } from './prompts';

export async function reviewDimension(params: {
  fullText: string;
  contractType: ContractType;
  dimension: { name: string; reason: string };
}): Promise<{ risks: RiskDraft[]; note?: string }> {
  const { fullText, contractType, dimension } = params;
  const contractText = fullText.slice(0, 8_000);
  const statuteCandidates = searchStatutes(`${dimension.name} ${dimension.reason}`, contractType, 4)
    .map(({ code, article, text }) => ({ id: `${code} ${article}`, code, article, text }));
  const statuteIds = new Set(statuteCandidates.map(({ id }) => id));

  const raw = await chat([
    { role: 'system', content: REVIEWER_PROMPT },
    {
      role: 'user',
      content: `你只负责「${dimension.name}」这一个方面，其他方面的风险即使发现了也不要输出。\n`
        + JSON.stringify({ contractType, dimension, contractText, statuteCandidates }),
    },
  ], { json: true });
  const result = parseRiskResult(raw);
  if (!result.ok) throw new LLMError('模型返回的审查结果格式不正确，请重试。', 'parse', result.error);

  if (result.data.risks.length === 0) {
    return { risks: [], note: result.data.note?.trim() || '在该维度未发现可报告的风险。' };
  }

  const compactText = buildCompactMap(contractText);
  const risks: RiskDraft[] = [];
  for (const risk of result.data.risks) {
    let { quote, statuteId } = risk;
    if (!quote.trim()) continue;
    if (!contractText.includes(quote)) {
      const range = locateCompactQuote(compactText, quote.replace(/\s+/g, ''));
      if (!range) continue;
      quote = contractText.slice(range.start, range.end);
      if (!RiskDraftSchema.shape.quote.safeParse(quote).success) continue;
    }
    if (statuteId !== null && !statuteIds.has(statuteId)) statuteId = null;
    risks.push(normalizeRiskDraft({ ...risk, quote, statuteId }));
  }
  if (risks.length === 0) {
    throw new LLMError('模型返回的风险引用无法在合同原文中定位，请重试。', 'parse');
  }
  return { ...result.data, risks };
}
