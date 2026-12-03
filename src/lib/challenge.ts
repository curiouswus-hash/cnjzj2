import type { ChallengeDecision, ChallengeHistoryEntry, RiskItem } from './types';

export const maxChallengeCount = 3;
export const challengeLimitMessage = `这条结论已复核 ${maxChallengeCount} 次。`;
export const duplicateChallengeReasonMessage = '这次的理由和上次一样，换个角度说说？';

export function normalizeChallengeText(text: string): string {
  return text.replace(/[\s\p{White_Space}]/gu, '');
}

export function hasDuplicateChallengeReason(reason: string, history: readonly ChallengeHistoryEntry[]): boolean {
  const normalized = normalizeChallengeText(reason);
  return history.some((entry) => normalizeChallengeText(entry.reason) === normalized);
}

export function getReviewDecision({ status, challengeHistory = [] }: RiskItem): ChallengeDecision | undefined {
  if (status === 'upheld') return 'uphold';
  if (status === 'retracted') return 'retract';
  return challengeHistory[challengeHistory.length - 1]?.decision;
}

export function formatChallengeAuditMessage(order: number, decision: ChallengeDecision, reply: string) {
  return `第 ${order} 次复核：结论${decision === 'uphold' ? '维持' : '撤回'}。${reply}`;
}
