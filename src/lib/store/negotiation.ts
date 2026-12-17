import type { NegotiationResult, NegotiationTone, RiskItem } from '@/lib/types';
import { followUpMapping, maskDeep, restoreText } from '@/lib/privacy/redact';
import { getRedaction } from '@/lib/privacy/session';
import { useReviewStore, type NegotiationCache } from './review';

type Entry = { pending?: Promise<void>; cached?: boolean };

// A new review can reuse risk IDs, and a challenge can replace a risk with the same ID.
const entriesByRisk = new WeakMap<RiskItem, Partial<Record<NegotiationTone, Entry>>>();
const generationError = '生成话术失败，请重试。';

export function readNegotiation(cache: NegotiationCache, risk: RiskItem, tone: NegotiationTone): NegotiationResult | undefined {
  const cached = entriesByRisk.get(risk)?.[tone]?.cached ? cache[`${risk.id}:${tone}`] : undefined;
  const legacy = risk.negotiation;
  return cached ?? (legacy?.tone === tone && legacy.script.trim() ? legacy : undefined);
}

export async function requestNegotiation(risk: RiskItem, tone: NegotiationTone, regenerate: boolean): Promise<void> {
  const state = useReviewStore.getState();
  const contractType = state.plan?.contractType;
  const fullText = state.docIndex?.fullText;
  if (!state.reviewId || !contractType || !fullText?.trim() || !state.risks.includes(risk)) {
    throw new Error('合同或结论尚未就绪，请重试。');
  }

  const previous = readNegotiation(state.negotiationCache, risk, tone);
  if (previous && !regenerate) return;
  const previousScript = previous?.script;

  const entries = entriesByRisk.get(risk) ?? {};
  entriesByRisk.set(risk, entries);
  const entry = entries[tone] ??= {};
  if (entry.pending) return entry.pending;

  const riskId = risk.id;
  const redaction = getRedaction(state.reviewId, fullText);
  const mapping = redaction ? followUpMapping(redaction.mapping, [
    ...(risk.challengeHistory ?? []).flatMap(({ reason, reply }) => [reason, reply]), previousScript ?? '',
  ]) : [];
  entry.pending = fetch('/api/negotiate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riskId,
      risk: maskDeep({ ...risk, negotiation: previousScript?.trim() ? { script: previousScript, tone } : undefined }, mapping),
      contractType,
      fullText: redaction?.masked ?? fullText,
      tone,
    }),
  }).catch(() => {
    throw new Error('无法连接话术服务，请重试。');
  }).then(async (response) => {
    const payload = await response.json().catch(() => null) as {
      ok?: boolean; data?: { script?: unknown; incomplete?: unknown }; error?: unknown;
    } | null;
    const { script, incomplete } = payload?.data ?? {};
    if (!response.ok || !payload?.ok || typeof script !== 'string' || (!script.trim() && incomplete !== true)) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : generationError);
    }
    const result: NegotiationResult = { script: restoreText(script, mapping), ...(incomplete === true && { incomplete }) };
    useReviewStore.setState((current) => {
      if (!current.risks.includes(risk)) return current;
      entry.cached = true;
      return { negotiationCache: { ...current.negotiationCache, [`${riskId}:${tone}`]: result } };
    });
  }).finally(() => {
    entry.pending = undefined;
  });

  return entry.pending;
}
