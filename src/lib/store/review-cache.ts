import { z } from 'zod';
import { formatChallengeAuditMessage } from '@/lib/challenge';
import { ContractTypeSchema, normalizeRiskDraft, RiskItemSchema } from '@/lib/llm/schema';
import type { AuditEntry, ReviewFile, ReviewPlanWithProgress, RiskItem, TextBlock } from '@/lib/types';
import { reviewCacheKey } from './review-document';

const version = 1;
const maxCacheBytes = 2 * 1024 * 1024;

const blockSchema = z.object({
  id: z.string(),
  str: z.string(),
  page: z.int().positive(),
  rect: z.object({ page: z.int().positive(), x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  charStart: z.int().nonnegative(),
  charEnd: z.int().positive(),
});

const dimensionSchema = z.object({
  id: z.string(),
  name: z.string(),
  reason: z.string(),
  status: z.enum(['pending', 'running', 'done']),
  count: z.int().nonnegative(),
  checkedKeywordCount: z.int().nonnegative().optional(),
  missingKeywords: z.array(z.string()).optional(),
  error: z.string().optional(),
});

const cachedRiskSchema = RiskItemSchema.extend({
  review: z.object({ reason: z.string(), newStatute: RiskItemSchema.shape.statute }).optional(),
});

const reviewSnapshotSchema = z.object({
  version: z.literal(version),
  fileName: z.string(),
  fileSize: z.int().nonnegative(),
  pdfScale: z.number().positive(),
  plan: z.object({
    contractType: ContractTypeSchema,
    dimensions: z.array(dimensionSchema).refine((dimensions) => dimensions.every(({ status }) => status !== 'running')),
  }),
  risks: z.array(cachedRiskSchema).refine((risks) => risks.every(({ status }) => status !== 'challenged')),
  auditLog: z.array(z.object({
    id: z.string(),
    at: z.int().min(0).max(8_640_000_000_000_000),
    type: z.enum(['tool', 'risk', 'challenge', 'retract', 'uphold', 'system']),
    message: z.string(),
    dimensionId: z.string().optional(),
    riskId: z.string().optional(),
  })),
  blocks: z.array(blockSchema).optional(),
  savedAt: z.int().nonnegative(),
});

type ReviewSnapshot = z.infer<typeof reviewSnapshotSchema>;

function restoreLegacyAuditLog({ auditLog, plan, risks }: ReviewSnapshot): AuditEntry[] {
  const dimensionsByStart = new Map(plan.dimensions.map(({ id, name }) => [`开始审查：${name}`, id]));
  const risksById = new Map(risks.map((risk) => [risk.id, risk]));

  return auditLog.map((entry) => {
    if (entry.dimensionId) return entry;

    const risk = entry.riskId ? risksById.get(entry.riskId) : undefined;
    const dimensionId = risk?.dimensionId ?? dimensionsByStart.get(entry.message);
    if (!dimensionId) return entry;

    if (risk && (entry.type === 'retract' || entry.type === 'uphold')) {
      const order = Number(/^第 (\d+) 次复核：/.exec(entry.message)?.[1]);
      const outcome = risk.challengeHistory.find((item) => item.order === order && item.decision === entry.type);
      if (outcome) {
        return { ...entry, dimensionId, message: formatChallengeAuditMessage(order, outcome.decision, outcome.reply) };
      }
    }

    return { ...entry, dimensionId };
  });
}

export function clearReviewSnapshot(file: ReviewFile) {
  try {
    window.localStorage.removeItem(reviewCacheKey(file));
  } catch {
    // Storage may be unavailable in the current browser context.
  }
}

export function readReviewSnapshot(file: ReviewFile): ReviewSnapshot | null {
  try {
    const raw = window.localStorage.getItem(reviewCacheKey(file));
    if (raw === null) return null;
    const result = reviewSnapshotSchema.safeParse(JSON.parse(raw));
    if (result.success && result.data.fileName === file.fileName && result.data.fileSize === file.fileBuffer.byteLength) {
      return { ...result.data, risks: result.data.risks.map(normalizeRiskDraft), auditLog: restoreLegacyAuditLog(result.data) };
    }
  } catch {
    // An unreadable snapshot is treated as a cache miss.
  }
  clearReviewSnapshot(file);
  return null;
}

export function writeReviewSnapshot(
  file: ReviewFile,
  pdfScale: number,
  { plan, risks, auditLog, blocks }: { plan: ReviewPlanWithProgress; risks: RiskItem[]; auditLog: AuditEntry[]; blocks: TextBlock[] },
) {
  const key = reviewCacheKey(file);
  const snapshot = { version, fileName: file.fileName, fileSize: file.fileBuffer.byteLength, pdfScale, plan, risks, auditLog, savedAt: Date.now() };
  try {
    const withBlocks = JSON.stringify({ ...snapshot, blocks });
    if (new Blob([withBlocks]).size <= maxCacheBytes) {
      window.localStorage.setItem(key, withBlocks);
      return;
    }
  } catch {
    // Retry with the compact snapshot if the full one exceeds the available quota.
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // Reviewing still works when neither snapshot fits.
  }
}
