import { z } from 'zod';
import { chat, LLMError } from '@/lib/llm/client';
import type { ReviewAuditEvent, StreamEvent } from '@/lib/llm/ndjson';
import { normalizeRiskDraft, RiskDraftSchema } from '@/lib/llm/schema';
import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { selfCheckDimension } from './plan-rules';
import { CONSISTENCY_CHECK_PROMPT } from './prompts';
import { findSigningConflicts } from './selfcheck-signing';
import { findStructuralConflicts, type ConsistencyFinding } from './selfcheck-structure';

const ConflictResultSchema = z.object({ conflicts: z.array(z.unknown()) });
const field = (min: number, max: number) => z.string().trim().min(min).transform((text) => text.slice(0, max));
const ConflictSchema = z.object({
  title: field(4, 40),
  firstQuote: field(4, 120),
  secondQuote: field(4, 120),
  sharedSubject: z.string().transform(text => buildCompactMap(text).compact).pipe(z.string().min(2).max(20)),
  conflict: field(6, 60),
  advice: field(10, 200),
});

type Range = ConsistencyFinding['first'];

function excerpt(fullText: string, { start, end }: Range): string {
  return fullText.slice(start, end);
}

function overlaps(first: Range, second: Range): boolean {
  return first.start < second.end && second.start < first.end;
}

function toFinding(fullText: string, { first, second, conflict, ...details }: ConsistencyFinding) {
  const end = Math.min(fullText.length, Math.max(first.end, first.start + 6));
  const quoteRange = { start: Math.min(first.start, end - 6), end };
  // Keep both source ranges intact, shortening only the excerpts in the 200-character issue.
  const budget = 200 - conflict.length - '「」与「」。'.length;
  const left = excerpt(fullText, first);
  const right = excerpt(fullText, second);
  const leftLimit = Math.max(Math.floor(budget / 2), budget - right.length);
  const firstText = left.slice(0, leftLimit);
  const secondText = right.slice(0, budget - firstText.length);
  const draft = RiskDraftSchema.safeParse({
    ...details,
    quote: excerpt(fullText, quoteRange),
    issue: `「${firstText}」与「${secondText}」。${conflict}`,
    statuteId: null,
  });
  if (!draft.success) return null;
  return normalizeRiskDraft({ ...draft.data, dimensionId: selfCheckDimension.id, quoteRange, statute: null });
}

export function reviewLocalConsistency(fullText: string, signing = findSigningConflicts(fullText), source?: 'pdf' | 'image') {
  return [...signing, ...findStructuralConflicts(fullText, { numberingGap: source !== 'image' })]
    .map((finding) => toFinding(fullText, finding))
    .filter((finding) => finding !== null);
}

function specifiesDeferredPenalty(first: string, second: string) {
  return /违约金(?:金额|数额|标准)?(?:由双方)?另行约定/u.test(first)
    && !/违约金[^。；]*元/u.test(first)
    && /违约金(?:为)?(?:人民币)?[\d,，.零一二三四五六七八九十百千万]+元/u.test(second);
}

export function isSupplementalDurationConflict(first: string, second: string, subject: string, conflict: string) {
  if (!/期限|试用期|租期|服务期|时间|时长/u.test(subject + conflict)) return false;
  const restriction = /不得|不超过|至少|最长|最短|以内|超过|无需|无须|不承担|不支付/u;
  if (restriction.test(first) || restriction.test(second)) return false;
  const duration = /(?:\d+|[零〇一二三四五六七八九十百千万亿两]+)\s*(?:个)?(?:月|日|天|年|周)/u;
  return duration.test(first) !== duration.test(second);
}

const wordSegmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const genericTerms = new Set([
  '甲方', '乙方', '丙方', '双方', '一方', '对方', '合同', '协议', '条款', '约定', '应当', '可以', '或者', '以及',
  '按照', '标准', '承担', '责任', '支付', '期限', '时间', '日内', '义务', '负责', '规定', '有关', '相关', '进行',
]);

function subjectTerms(quote: string): string[] {
  return Array.from(wordSegmenter.segment(quote), ({ segment }) => segment).filter(word =>
    /^\p{Script=Han}{2,}$/u.test(word) && !/[零〇一二三四五六七八九十百千万亿两]/u.test(word) && !genericTerms.has(word));
}

function sharesSubject(left: string, right: string, subject: string): boolean {
  const inLeft = left.includes(subject);
  const inRight = right.includes(subject);
  if (inLeft && inRight) return true;
  if ((!inLeft && !inRight) || genericTerms.has(subject)) return false;
  // 例如“违约责任”和“违约金”措辞不同，仍须有“租金”等共同实词。
  const terms = new Set(subjectTerms(left));
  return subjectTerms(right).some(word => terms.has(word));
}

async function findClauseConflicts(fullText: string, known: readonly ConsistencyFinding[], signal?: AbortSignal) {
  const knownConflicts = known.map(({ first, second, conflict }) => ({
    firstQuote: excerpt(fullText, first), secondQuote: excerpt(fullText, second), conflict,
  }));
  const raw = await chat([
    { role: 'system', content: CONSISTENCY_CHECK_PROMPT },
    { role: 'user', content: JSON.stringify({ contractText: fullText, knownConflicts }) },
  ], { json: true, signal });
  const result = ConflictResultSchema.safeParse(JSON.parse(raw));
  if (!result.success) throw new LLMError('模型返回的条款对照格式不正确。', 'parse');

  const compactText = buildCompactMap(fullText);
  const findings: ConsistencyFinding[] = [];
  for (const item of result.data.conflicts) {
    const parsed = ConflictSchema.safeParse(item);
    if (!parsed.success) continue;
    const { firstQuote, secondQuote, sharedSubject, ...details } = parsed.data;
    const left = buildCompactMap(firstQuote).compact;
    const right = buildCompactMap(secondQuote).compact;
    if (!sharesSubject(left, right, sharedSubject)) continue;
    if (specifiesDeferredPenalty(left, right) || specifiesDeferredPenalty(right, left)) continue;
    if (isSupplementalDurationConflict(left, right, sharedSubject, details.conflict)) continue;
    const firstMatch = locateCompactQuote(compactText, left);
    const secondMatch = locateCompactQuote(compactText, right);
    if (!firstMatch || !secondMatch || overlaps(firstMatch, secondMatch)) continue;

    const [first, second] = firstMatch.start < secondMatch.start ? [firstMatch, secondMatch] : [secondMatch, firstMatch];
    if (known.some((finding) => overlaps(finding.first, first) && overlaps(finding.second, second))) continue;
    if (findings.some((finding) => finding.title === details.title
        && overlaps(finding.first, first) && overlaps(finding.second, second))) continue;
    findings.push({ ...details, first, second, level: 'medium' });
  }
  return findings;
}

type SelfCheckEvent =
  | { type: 'risk'; data: NonNullable<ReturnType<typeof toFinding>> }
  | Extract<StreamEvent, { type: 'reviewed' }>
  | ReviewAuditEvent;

export async function* streamContractSelfCheck(fullText: string, signal?: AbortSignal, source?: 'pdf' | 'image'): AsyncGenerator<SelfCheckEvent> {
  signal?.throwIfAborted();
  const signing = findSigningConflicts(fullText);
  for (const data of reviewLocalConsistency(fullText, signing, source)) yield { type: 'risk', data };

  let conflicts: ConsistencyFinding[];
  try {
    conflicts = await findClauseConflicts(fullText, signing, signal);
  } catch (error) {
    signal?.throwIfAborted();
    yield {
      type: 'review-audit', dimensionId: selfCheckDimension.id, warning: true,
      message: `条款约定对照未完成。${error instanceof LLMError ? error.message : ''}`,
    };
    return;
  }
  for (const finding of conflicts) {
    const data = toFinding(fullText, finding);
    if (data) yield { type: 'risk', data };
  }
  yield { type: 'reviewed', dimensionId: selfCheckDimension.id, checkedKeywords: [] };
}
