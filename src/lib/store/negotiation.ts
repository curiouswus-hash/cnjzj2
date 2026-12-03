import type { NegotiationTone, RiskItem } from '@/lib/types';
import { useReviewStore, type NegotiationCache } from './review';

type Entry = { pending?: Promise<void>; cached?: boolean };

// A new review can reuse risk IDs, and a challenge can replace a risk with the same ID.
const entriesByRisk = new WeakMap<RiskItem, Partial<Record<NegotiationTone, Entry>>>();
const generationError = '生成话术失败，请重试。';

export function readNegotiation(cache: NegotiationCache, risk: RiskItem, tone: NegotiationTone): string | undefined {
  const cached = entriesByRisk.get(risk)?.[tone]?.cached ? cache[`${risk.id}:${tone}`] : undefined;
  return cached ?? (risk.negotiation?.tone === tone ? risk.negotiation.script : undefined);
}

export async function requestNegotiation(risk: RiskItem, tone: NegotiationTone, regenerate: boolean): Promise<void> {
  const state = useReviewStore.getState();
  const contractType = state.plan?.contractType;
  const fullText = state.docIndex?.fullText;
  if (!contractType || !fullText?.trim() || !state.risks.includes(risk)) {
    throw new Error('合同或结论尚未就绪，请重试。');
  }

  const previousScript = readNegotiation(state.negotiationCache, risk, tone);
  if (previousScript && !regenerate) return;

  const entries = entriesByRisk.get(risk) ?? {};
  entriesByRisk.set(risk, entries);
  const entry = entries[tone] ??= {};
  if (entry.pending) return entry.pending;

  const riskId = risk.id;
  entry.pending = fetch('/api/negotiate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      riskId,
      risk: { ...risk, negotiation: previousScript ? { script: previousScript, tone } : undefined },
      contractType,
      fullText,
      tone,
    }),
  }).catch(() => {
    throw new Error('无法连接话术服务，请重试。');
  }).then(async (response) => {
    const payload = await response.json().catch(() => null) as { ok?: boolean; data?: { script?: unknown }; error?: unknown } | null;
    const script = payload?.data?.script;
    if (!response.ok || !payload?.ok || typeof script !== 'string' || !script.trim()) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : generationError);
    }
    useReviewStore.setState((current) => {
      if (!current.risks.includes(risk)) return current;
      entry.cached = true;
      return { negotiationCache: { ...current.negotiationCache, [`${riskId}:${tone}`]: script } };
    });
  }).finally(() => {
    entry.pending = undefined;
  });

  return entry.pending;
}
