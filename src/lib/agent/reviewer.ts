import { z } from 'zod';
import type { ContractType, Dimension, RiskItem, Statute, StatuteSearchTrace } from '@/lib/types';
import { chat, chatStream, chatWithTools, LLMError, type ChatMessage } from '@/lib/llm/client';
import type { StreamEvent } from '@/lib/llm/ndjson';
import { normalizeRiskDraft, parseRiskResult, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { findStatuteById, presearchStatutes } from '@/lib/rag/statutes';
import { pickDimensionStatutes } from './dimension-statutes';
import { prioritizeReviewDimensions } from './plan-rules';
import { REVIEWER_PROMPT, REVIEW_ISSUE_FORMAT, REVIEW_ISSUE_LIMITS, TOOL_REVIEWER_PROMPT } from './prompts';
import { findMissingKeywords, findRequiredClauses, findUnreviewedKeywords, resolveRequiredKeyword } from './required-clauses';
import { compareRiskPriority, summarizeRisks } from './risk-summary';
import { parseStatuteSearchArgs, runTool, tools } from './tools';

type ReviewDimension = Pick<Dimension, 'name' | 'reason'> & Partial<Pick<Dimension, 'id'>>;
type ReviewInput = { fullText: string; contractType: ContractType; dimension: ReviewDimension; requiredKeyword?: string };
type ReviewedDraft = RiskDraft & Pick<RiskItem, 'confidence'> & { quoteRange: NonNullable<RiskItem['quoteRange']> };

const FORM_STATUS = /未(?:完整)?填(?:写|报|列)?|填(?:写|报|列)(?:不完整|不全|不齐)|漏填|空白栏|栏(?:位|目)?留空|(?:签章|签字|签名|盖章)(?:不齐|不全|缺失|空缺)|(?:未见|缺少)(?:签章|签字|签名|盖章)|未(?:签章|签字|签名|盖章)/u;
const EDITORIAL_CHECK = /表述规范|表述不规范|格式(?:建议|不规范)|联系方式(?:需|待)?(?:核实|核验)|(?:核实|核验)联系方式/u;
const OPERATIVE_TERMS = /应当|应在|应于|应向|应由|必须|须|不得|有权|无权|负责|承担|承诺|约定|视为|生效|解除|违约|期限|赔偿/u;
const TABLE_FIELD_RUN = /^(?:(?:报到单位信息|档案接收单位信息|单位名称|单位地址|联系方式|邮政编码|户口迁移地址)[：:]?){2,}$/u;
const FILING_CONSEQUENCE_GAP = /(?:备案|交回|交还|报送)[^。；\n]{0,30}(?:(?:未(?:规定|约定|说明|明确|与)|缺少|无(?:对应|逾期))[^。；\n]{0,20}后果|后果(?:未明确|未约定|不明))/u;
const LATE_FILING_PENALTY = /(?:逾期|未按期|未按规定|未在[^。；]{0,20}内)[^。；]{0,36}(?:取消|拒绝|视为|失效|承担|处罚|违约|作废|不予|不得)/u;

const dimensionScope: Partial<Record<string, string>> = {
  主体资格: '只报告正文条款中明确影响签约资格或授权的事实或限制。仅需核对名称、证照、印章、签名或联系人时，返回空数组。生效所需签章属于「协议生效与备案」。',
  协议生效与备案: '只报告原文明示的特殊生效限制，或迟交、迟备案、迟报送会触发的具体不利后果。仅约定双方签字生效、仅规定交回或备案期限的，返回空数组，不推断逾期影响就业手续。违约金金额、服务期长度、试用期安排和单方解除权本身不属于这一维度。',
  违约金与服务期: '只报告直接规定违约金、赔偿义务或服务期限的条款。若某段只约定哪方可以单方解除或可免责，且没有规定违约方实际应承担的违约金或赔偿义务，交给「解除与争议」，此处不报告。',
  户口档案与报到: '只报告原文对户口、档案和报到施加的具体义务或权利限制。仅有报到通知、到岗期限、户口迁移安排或不承诺落户时，直接依据原文分析准备时间和安排限制。只有具体约定涉及法定办理义务时才检索该义务。',
  解除与争议: '只审查解除或争议处理条款中的实质约束。对同一条款中互相对应的双方解除权和免责约定，合为一条结论。原文已经写明双方承担不同的解除义务时，直接按权利义务对等原则报告差异。此类结论只比较合同设定的权利，不调用工具，不判断约定是否有效。三方协议仅约定用人单位因经营需要可提前书面通知解除、且免除单位违约责任时，将该项解除权不对等标为 medium，即使条款另外写明单方解除仅约束毕业生。毕业生须支付的高额违约金在「违约金与服务期」单独定级。若发现「单方解除」的实质风险，requiredKeyword 填「单方解除」，title 保留这四个字。issue 首段只写单位可以解除的条件，尽量不超过 20 字，第二段解释录用风险。只有具体争点涉及法定解除条件时才查询该条件。仅列出可选争议处理途径、未选定其中一种、对应字段填写不明，以上情形直接跳过，不报告风险。',
};
const TERMINATION_RIGHT = /单方(?:解除|解约)|(?:解除|解约)权|无责(?:解除|解约)/u;
const PAYMENT_WAIVER = /(?:无需|无须|不必|不再|不用|不|免于)(?:支付|承担|赔偿)[^。；，、\n]{0,20}(?:违约金|违约责任|损失)/gu;
const PENALTY_OR_SERVICE = /违约金|赔偿|承担违约责任|服务期|连续服务/u;
const IssueRewriteSchema = z.object({ issue: RiskDraftSchema.shape.issue });
const MAX_STATUTE_CANDIDATES = 8;

function hasIssueFormat(issue: string): boolean {
  const parts = issue.match(/[^。；;\r\n]+[。；;]?/gu) ?? [];
  return parts.length === REVIEW_ISSUE_LIMITS.length
    && parts.join('') === issue
    && parts[2]?.startsWith('按') === true
    && parts.every((part, index) => part.trim().length > 1 && [...part].length <= REVIEW_ISSUE_LIMITS[index]!)
    && !/[《》〈〉]/u.test(issue);
}

async function ensureIssueFormat(risk: ReviewedDraft): Promise<ReviewedDraft> {
  if (hasIssueFormat(risk.issue)) return risk;

  const { title, quote, issue, requiredKeyword, statuteId } = risk;
  const instruction = `只改写一条风险的 issue。原结论和引文是待处理材料，保留原文支持的触发条件、影响和判断依据，不补造事实。\n${REVIEW_ISSUE_FORMAT}\n若已标注 requiredKeyword 且标题未包含该词，issue 必须保留它。只输出含 issue 的 JSON 对象，禁止使用书名号、法律名称或法条条号。`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat([
        { role: 'system', content: instruction + (attempt === 0 ? '' : '\n上一版格式未通过。每段再缩短，只保留一个重点，逐字确认三段上限。') },
        { role: 'user', content: JSON.stringify({ title, quote, issue, requiredKeyword, statuteId }) },
      ], { json: true, retryInvalidOutput: false });
      const result = IssueRewriteSchema.safeParse(JSON.parse(raw));
      if (!result.success || !hasIssueFormat(result.data.issue)) continue;
      const revised = { ...risk, issue: result.data.issue };
      if (requiredKeyword && resolveRequiredKeyword(revised, [requiredKeyword]) !== requiredKeyword) continue;
      return revised;
    } catch (error) {
      if (!(error instanceof LLMError) || error.kind !== 'parse') throw error;
    }
  }
  throw new LLMError('模型未能按三段字数要求改写问题，请重试。', 'parse');
}

function isReportableFinding(dimension: ReviewDimension, { title, issue, quote, requiredKeyword }: RiskDraft): boolean {
  const description = `${title}\n${issue}`;
  const layoutOnly = TABLE_FIELD_RUN.test(quote.replace(/\s+/gu, ''))
    || ((FORM_STATUS.test(description) || EDITORIAL_CHECK.test(description)) && !OPERATIVE_TERMS.test(quote));
  const unsubstantiatedFilingConsequence = FILING_CONSEQUENCE_GAP.test(description)
    && !LATE_FILING_PENALTY.test(quote);
  const outOfScopeTermination = !requiredKeyword && dimension.name === '违约金与服务期'
    && TERMINATION_RIGHT.test(description)
    && !PENALTY_OR_SERVICE.test(quote.replace(PAYMENT_WAIVER, ''));
  return !layoutOnly && !unsubstantiatedFilingConsequence && !outOfScopeTermination;
}

function prepareReview({ fullText, contractType, dimension, requiredKeyword }: ReviewInput) {
  const requiredKeywords = findRequiredClauses(fullText, contractType)
    .filter((clause) => clause.dimensionName === dimension.name && (!requiredKeyword || clause.keyword === requiredKeyword))
    .map(({ keyword }) => keyword);
  if (requiredKeyword && requiredKeywords.length === 0) {
    throw new LLMError('补审词未在该维度的合同原文中命中。', 'parse');
  }
  const contractText = requiredKeywords.length > 0 ? fullText : fullText.slice(0, 8_000);

  const statutes = new Map<string, Statute>();
  const query = `${dimension.name} ${dimension.reason}`;
  const ruleStatutes = pickDimensionStatutes(dimension.name)
    .map((id) => findStatuteById(id, contractType))
    .filter((statute) => statute !== null);
  const presearchTrace: StatuteSearchTrace = {
    query, count: 0, ruleCount: ruleStatutes.length, retrievalCount: 0, presearch: true,
  };
  let retrieved: ReturnType<typeof presearchStatutes> = [];
  try {
    retrieved = presearchStatutes(query, contractType, 5);
    presearchTrace.retrievalCount = retrieved.length;
  } catch {
    presearchTrace.failed = true;
  }
  for (const { id, ...statute } of [...ruleStatutes, ...retrieved]) {
    if (!statutes.has(id)) statutes.set(id, statute);
    if (statutes.size === MAX_STATUTE_CANDIDATES) break;
  }
  presearchTrace.count = statutes.size;
  const compactText = buildCompactMap(contractText);

  function validateEvidence(risk: RiskDraft): ReviewedDraft | null {
    let { quote, statuteId } = risk;
    if (!quote.trim()) return null;
    let start = contractText.indexOf(quote);
    if (start < 0) {
      const range = locateCompactQuote(compactText, quote.replace(/\s+/g, ''));
      if (!range) return null;
      start = range.start;
      quote = contractText.slice(range.start, range.end);
      if (!RiskDraftSchema.shape.quote.safeParse(quote).success) return null;
    }
    if (statuteId !== null && !statutes.has(statuteId)) statuteId = null;
    return normalizeRiskDraft({
      ...risk,
      quote,
      quoteRange: { start, end: start + quote.length },
      statuteId,
      dimensionId: dimension.id,
      requiredKeyword: resolveRequiredKeyword({ ...risk, quote }, requiredKeywords),
    });
  }

  const reviewData = { contractType, dimension, requiredKeyword, requiredKeywords, contractText };
  const scope = requiredKeyword ? '' : `只审查「${dimension.name}」的常规问题及本次分配的必查项。\n`;
  const ordinaryScope = !requiredKeyword && dimensionScope[dimension.name];

  function messagesFor(prompt: string): ChatMessage[] {
    const statuteCandidates = [...statutes].slice(0, MAX_STATUTE_CANDIDATES)
      .map(([id, { code, article, text }]) => ({ id, code, article, text }));
    return [
      {
        role: 'system',
        content: ordinaryScope ? `${prompt}\n\n以下范围仅适用于「${dimension.name}」的常规问题：${ordinaryScope}` : prompt,
      },
      { role: 'user', content: scope + JSON.stringify({ ...reviewData, statuteCandidates }) },
    ];
  }

  async function searchWithTool(name: string, query: string) {
    const content = await runTool(name, { query, contractType });
    const { statutes: matches } = JSON.parse(content) as { statutes: (Statute & { id: string })[] };
    for (const { id, ...statute } of matches) statutes.set(id, statute);
    return { content, count: matches.length };
  }

  function isReportable(risk: RiskDraft): boolean {
    if (requiredKeyword && risk.requiredKeyword !== requiredKeyword) return false;
    if (risk.level === 'info') {
      const quote = risk.quote.replace(/\s+/g, '');
      if (requiredKeywords.some((keyword) => quote.includes(keyword))) return false;
    }
    return isReportableFinding(dimension, risk);
  }

  return { messagesFor, statutes, presearchTrace, searchWithTool, validateEvidence, isReportable, requiredKeywords };
}

function limitOrdinaryRisks(risks: ReviewedDraft[], limit = 2): ReviewedDraft[] {
  let ordinaryCount = 0;
  return risks.filter((risk) => risk.requiredKeyword || ordinaryCount++ < limit);
}

function finishReview(raw: string, { validateEvidence, isReportable, requiredKeywords }: ReturnType<typeof prepareReview>) {
  const result = parseRiskResult(raw);
  if (!result.ok) throw new LLMError('模型返回的审查结果格式不正确，请重试。', 'parse', result.error);

  const locatedRisks = result.data.risks.map(validateEvidence).filter((risk) => risk !== null);
  if (result.data.risks.length > 0 && locatedRisks.length === 0) {
    throw new LLMError('模型返回的风险引用无法在合同原文中定位，请重试。', 'parse');
  }
  const risks = limitOrdinaryRisks(locatedRisks.filter(isReportable).sort(compareRiskPriority));
  const checkedKeywords = requiredKeywords.filter((keyword) => (
    result.data.checkedKeywords.includes(keyword) && !risks.some((risk) => risk.requiredKeyword === keyword)
  ));
  const note = result.data.note?.trim() || (risks.length === 0 ? '在该维度未发现可报告的风险。' : undefined);
  return { risks, checkedKeywords, note };
}

type SearchEvent = Extract<StreamEvent, { type: 'statute-search' }>;

async function* reviewWithTools(
  review: ReturnType<typeof prepareReview>,
): AsyncGenerator<SearchEvent, ReturnType<typeof finishReview> | undefined> {
  try {
    const initialMessages = review.messagesFor(TOOL_REVIEWER_PROMPT);
    const response = await chatWithTools(initialMessages, tools, { json: true });
    const call = response.tool_calls?.[0];
    if (!call) return finishReview(response.content ?? '', review);

    const name = call.type === 'function' ? call.function.name : call.custom.name;
    const trace: StatuteSearchTrace = { toolName: name, query: '', count: 0 };
    let content: string;
    try {
      if (call.type !== 'function') throw new Error('不支持的工具类型');
      const { query } = parseStatuteSearchArgs(JSON.parse(call.function.arguments));
      trace.query = query;
      const result = await review.searchWithTool(name, query);
      content = result.content;
      trace.count = result.count;
    } catch {
      yield { type: 'statute-search', ...trace, failed: true };
      return;
    }
    yield { type: 'statute-search', ...trace };

    const messages: ChatMessage[] = [
      ...initialMessages,
      { role: 'assistant', content: response.content, tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content },
    ];
    return finishReview(await chat(messages, { json: true, retryInvalidOutput: false }), review);
  } catch {
    // Review can still finish with the candidates already retrieved.
    return;
  }
}

// The rest of the JSON envelope may still be generating when the first object is complete.
function firstRiskObject(text: string): string | undefined {
  const prefix = /^\s*\{\s*"risks"\s*:\s*\[\s*(?=\{)/.exec(text);
  if (!prefix) return;

  const start = prefix[0].length;
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString && char === '\\') {
      index += 1;
    } else if (char === '"') {
      inString = !inString;
    } else if (!inString) {
      if (char === '{') depth += 1;
      if (char === '}' && --depth === 0) return text.slice(start, index + 1);
    }
  }
}

export async function reviewDimension(params: ReviewInput, onSearch?: (trace: StatuteSearchTrace) => void) {
  const review = prepareReview(params);
  onSearch?.(review.presearchTrace);
  const toolReview = reviewWithTools(review);
  let turn = await toolReview.next();
  while (!turn.done) {
    const { type, ...trace } = turn.value;
    onSearch?.(trace);
    turn = await toolReview.next();
  }

  let result = turn.value;
  if (!result) {
    result = finishReview(await chat(review.messagesFor(REVIEWER_PROMPT), { json: true }), review);
  }
  return { ...result, risks: await Promise.all(result.risks.map(ensureIssueFormat)) };
}

export async function* streamReviewDimension(params: ReviewInput): AsyncIterable<
  { type: 'risk'; data: ReviewedDraft & { statute: Statute | null } }
  | Extract<StreamEvent, { type: 'reviewed' | 'statute-search' }>
> {
  const review = prepareReview(params);
  const { statutes, validateEvidence, isReportable } = review;
  const withStatute = (risk: ReviewedDraft) => ({ ...risk, statute: statutes.get(risk.statuteId ?? '') ?? null });
  yield { type: 'statute-search', ...review.presearchTrace };
  const toolResult = yield* reviewWithTools(review);
  if (toolResult) {
    for (const risk of await Promise.all(toolResult.risks.map(ensureIssueFormat))) {
      yield { type: 'risk', data: withStatute(risk) };
    }
    yield { type: 'reviewed', checkedKeywords: toolResult.checkedKeywords };
    return;
  }

  let raw = '';
  let foundFirstObject = false;
  let firstRisk: ReviewedDraft | null = null;

  for await (const chunk of chatStream(review.messagesFor(REVIEWER_PROMPT), { json: true })) {
    raw += chunk;
    if (foundFirstObject) continue;
    const object = firstRiskObject(raw);
    if (!object) continue;
    foundFirstObject = true;
    let value: unknown;
    try { value = JSON.parse(object); } catch { continue; }
    const parsed = RiskDraftSchema.safeParse(value);
    if (!parsed.success) continue;
    const risk = validateEvidence(parsed.data);
    if (!risk || !isReportable(risk) || !hasIssueFormat(risk.issue)) continue;

    firstRisk = risk;
    yield { type: 'risk', data: withStatute(risk) };
  }

  const { risks, checkedKeywords } = finishReview(raw, review);
  const alreadySent = firstRisk ? risks.findIndex((risk) => JSON.stringify(risk) === JSON.stringify(firstRisk)) : -1;
  const remaining = firstRisk && !firstRisk.requiredKeyword ? 1 : 2;
  const unsent = limitOrdinaryRisks(risks.filter((_, index) => index !== alreadySent), remaining);
  for (const risk of await Promise.all(unsent.map(ensureIssueFormat))) {
    yield { type: 'risk', data: withStatute(risk) };
  }
  yield { type: 'reviewed', checkedKeywords };
}

export async function reviewContract(params: {
  fullText: string;
  contractType: ContractType;
  dimensions: Pick<Dimension, 'id' | 'name' | 'reason'>[];
}, onSearch?: (trace: StatuteSearchTrace) => void): Promise<{
  risks: (ReviewedDraft & Pick<RiskItem, 'dimensionId'>)[];
  errors: { dimensionName: string; cause: unknown }[];
  checkedDimensions: { dimensionId: string; checkedKeywords: string[] }[];
}> {
  const { fullText, contractType, dimensions } = params;
  const risks: (ReviewedDraft & Pick<RiskItem, 'dimensionId'>)[] = [];
  const errors: { dimensionName: string; cause: unknown }[] = [];
  const checkedDimensions: { dimensionId: string; checkedKeywords: string[] }[] = [];
  const requiredClauses = findRequiredClauses(fullText, contractType);

  function reportMissing(dimensionName: string, keywords: string[]) {
    if (keywords.length > 0) {
      errors.push({ dimensionName, cause: new LLMError(`必查条款「${keywords.join('、')}」可能漏检。`, 'parse') });
    }
  }

  async function review(dimension: (typeof dimensions)[number]) {
    const keywords = requiredClauses.filter(({ dimensionName }) => dimension.name === dimensionName).map(({ keyword }) => keyword);
    const findings: typeof risks = [];
    const checkedKeywords = new Set<string>();
    let completed = false;

    async function run(requiredKeyword?: string) {
      try {
        const result = await reviewDimension({ fullText, contractType, dimension, requiredKeyword }, onSearch);
        completed = true;
        for (const keyword of result.checkedKeywords) checkedKeywords.add(keyword);
        for (const risk of result.risks) {
          findings.push({ ...risk, dimensionId: dimension.id });
        }
      } catch (cause) {
        if (!requiredKeyword) errors.push({ dimensionName: dimension.name, cause });
      }
    }

    await run();
    for (const keyword of findUnreviewedKeywords(keywords, findings, checkedKeywords)) await run(keyword);
    const unreviewed = findUnreviewedKeywords(keywords, findings, checkedKeywords);
    const checked = completed && unreviewed.length === 0 && findings.length === 0;
    if (checked) checkedDimensions.push({ dimensionId: dimension.id, checkedKeywords: [...checkedKeywords] });
    reportMissing(dimension.name, findMissingKeywords(unreviewed, findings.length, checked));
    return findings;
  }

  const executionOrder = prioritizeReviewDimensions(dimensions.map((dimension, index) => ({ ...dimension, index })), contractType);
  const findingsByDimension: (typeof risks)[] = [];
  let nextDimension = 0;
  async function reviewPendingDimensions() {
    while (nextDimension < executionOrder.length) {
      const { index, ...dimension } = executionOrder[nextDimension++]!;
      findingsByDimension[index] = await review(dimension);
    }
  }
  await Promise.all([reviewPendingDimensions(), reviewPendingDimensions()]);
  risks.push(...findingsByDimension.flat());

  for (const { keyword, dimensionName } of requiredClauses) {
    if (!dimensions.some(({ name }) => name === dimensionName)) reportMissing(dimensionName, [keyword]);
  }

  return { risks: summarizeRisks(risks), errors, checkedDimensions };
}
