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

export function reviewLocalConsistency(fullText: string, signing = findSigningConflicts(fullText)) {
  return [...signing, ...findStructuralConflicts(fullText)]
    .map((finding) => toFinding(fullText, finding))
    .filter((finding) => finding !== null);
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
    const { firstQuote, secondQuote, ...details } = parsed.data;
    const firstMatch = locateCompactQuote(compactText, firstQuote.replace(/\s+/gu, ''));
    const secondMatch = locateCompactQuote(compactText, secondQuote.replace(/\s+/gu, ''));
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

export async function* streamContractSelfCheck(fullText: string, signal?: AbortSignal): AsyncGenerator<SelfCheckEvent> {
  signal?.throwIfAborted();
  const signing = findSigningConflicts(fullText);
  for (const data of reviewLocalConsistency(fullText, signing)) yield { type: 'risk', data };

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
