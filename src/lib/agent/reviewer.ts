import type { ContractType, Dimension, RiskItem } from '@/lib/types';
import { chat, LLMError } from '@/lib/llm/client';
import { normalizeRiskDraft, parseRiskResult, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { searchStatutes } from '@/lib/rag/statutes';
import { REVIEWER_PROMPT } from './prompts';
import { compareRiskPriority, summarizeRisks } from './risk-summary';

type ReviewDimension = Pick<Dimension, 'name' | 'reason'>;

const FORM_STATUS = /未(?:完整)?填(?:写|报|列)?|填(?:写|报|列)(?:不完整|不全|不齐)|漏填|空白栏|栏(?:位|目)?留空|(?:签章|签字|签名|盖章)(?:不齐|不全|缺失|空缺)|(?:未见|缺少)(?:签章|签字|签名|盖章)|未(?:签章|签字|签名|盖章)/u;
const EDITORIAL_CHECK = /表述规范|表述不规范|格式(?:建议|不规范)|联系方式(?:需|待)?(?:核实|核验)|(?:核实|核验)联系方式/u;
const OPERATIVE_TERMS = /应当|应在|应于|应向|应由|必须|须|不得|有权|无权|负责|承担|承诺|约定|视为|生效|解除|违约|期限|赔偿/u;
const FILING_CONSEQUENCE_GAP = /(?:备案|交回|交还|报送)[^。；\n]{0,30}(?:(?:未(?:规定|约定|说明|明确|与)|缺少|无(?:对应|逾期))[^。；\n]{0,20}后果|后果(?:未明确|未约定|不明))/u;
const LATE_FILING_PENALTY = /(?:逾期|未按期|未按规定|未在[^。；]{0,20}内)[^。；]{0,36}(?:取消|拒绝|视为|失效|承担|处罚|违约|作废|不予|不得)/u;

function isNonSubstantiveFinding({ title, issue, quote }: RiskDraft): boolean {
  const description = `${title}\n${issue}`;
  const layoutOnly = (FORM_STATUS.test(description) || EDITORIAL_CHECK.test(description))
    && !OPERATIVE_TERMS.test(quote);
  const unsubstantiatedFilingConsequence = FILING_CONSEQUENCE_GAP.test(description)
    && !LATE_FILING_PENALTY.test(quote);
  return layoutOnly || unsubstantiatedFilingConsequence;
}

export async function reviewDimension(params: {
  fullText: string;
  contractType: ContractType;
  dimension: ReviewDimension;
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
  const reportableRisks = risks.filter((risk) => !isNonSubstantiveFinding(risk));
  if (reportableRisks.length === 0) return { risks: [], note: '在该维度未发现可报告的条款风险。' };
  return { ...result.data, risks: reportableRisks.sort(compareRiskPriority).slice(0, 2) };
}

export async function reviewContract(params: {
  fullText: string;
  contractType: ContractType;
  dimensions: Pick<Dimension, 'id' | 'name' | 'reason'>[];
}): Promise<{
  risks: (RiskDraft & Pick<RiskItem, 'dimensionId' | 'quoteRange'>)[];
  errors: { dimensionName: string; cause: unknown }[];
}> {
  const { fullText, contractType, dimensions } = params;
  const results = await Promise.all(dimensions.map(async (dimension) => {
    try {
      const { risks } = await reviewDimension({ fullText, contractType, dimension });
      return risks.map((risk) => {
        // reviewDimension returns quotes copied from the same fullText.
        const start = fullText.indexOf(risk.quote);
        return {
          ...risk,
          dimensionId: dimension.id,
          quoteRange: { start, end: start + risk.quote.length },
        };
      });
    } catch (cause) {
      return { dimensionName: dimension.name, cause };
    }
  }));

  return {
    risks: summarizeRisks(results.flatMap((result) => Array.isArray(result) ? result : [])),
    errors: results.flatMap((result) => Array.isArray(result) ? [] : [result]),
  };
}
