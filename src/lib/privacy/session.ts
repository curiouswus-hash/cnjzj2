import { maskText, type RedactionResult } from './redact';

const disabled = new Set<string>();
const cache = new Map<string, { text: string; result: RedactionResult }>();

export function setShieldEnabled(reviewId: string, enabled: boolean): void {
  if (enabled) disabled.delete(reviewId);
  else disabled.add(reviewId);
}

export function isShieldEnabled(reviewId: string): boolean {
  return !disabled.has(reviewId);
}

export function getRedaction(reviewId: string, fullText: string): RedactionResult | null {
  if (!isShieldEnabled(reviewId)) return null;
  const cached = cache.get(reviewId);
  if (cached?.text === fullText) return cached.result;
  const result = maskText(fullText);
  cache.set(reviewId, { text: fullText, result });
  return result;
}

export function peekRedaction(reviewId: string): RedactionResult | null {
  return cache.get(reviewId)?.result ?? null;
}

export function clearRedaction(reviewId: string): void {
  cache.delete(reviewId);
  disabled.delete(reviewId);
}
