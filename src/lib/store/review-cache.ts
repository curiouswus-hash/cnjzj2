import { z } from 'zod';
import { formatChallengeAuditMessage, getReviewDecision } from '@/lib/challenge';
import { checkContractCompleteness } from '@/lib/completeness';
import { ContractTypeSchema, normalizeRiskDraft, RiskItemSchema } from '@/lib/llm/schema';
import { sanitizeReportText, sanitizeReviewFinding } from '@/lib/review-output';
import type { AuditEntry, DocIndex, ReviewFile, ReviewPlanWithProgress, RiskItem } from '@/lib/types';
import { isReviewId, removeReviewDocuments, removeReviewPhotoDraft, storeReviewDocument } from './review-document';

const version = 2;
const indexKey = 'review:index';
const historyLimit = 20;
const maxSnapshotChars = 2_000_000;
const snapshotKey = (id: string) => `review:${id}`;
const timestampSchema = z.int().min(0).max(8_640_000_000_000_000);

const historyEntrySchema = z.object({
  id: z.string().refine(isReviewId),
  fileName: z.string(),
  savedAt: timestampSchema,
  incomplete: z.boolean().optional(),
  highCount: z.int().nonnegative(),
  midCount: z.int().nonnegative(),
  pageCount: z.int().positive(),
  sourceMode: z.enum(['pdf', 'image']),
});

export type ReviewHistoryEntry = z.infer<typeof historyEntrySchema>;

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
    manualType: z.boolean().optional(),
    dimensions: z.array(dimensionSchema).refine((dimensions) => dimensions.every(({ status }) => status !== 'running')),
  }),
  risks: z.array(cachedRiskSchema).refine((risks) => risks.every(({ status }) => status !== 'challenged')),
  auditLog: z.array(z.object({
    id: z.string(),
    at: timestampSchema,
    type: z.enum(['tool', 'risk', 'challenge', 'retract', 'uphold', 'system']),
    message: z.string(),
    dimensionId: z.string().optional(),
    riskId: z.string().optional(),
  })),
  blocks: z.array(blockSchema),
  savedAt: timestampSchema,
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

function removeLegacyReviews(storage: Storage) {
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index);
    if (key && (key.startsWith('review:image:') || /^review:[\s\S]+:\d+$/.test(key))) storage.removeItem(key);
  }
}

function readHistoryIndex(storage: Storage): ReviewHistoryEntry[] {
  const raw = storage.getItem(indexKey);
  if (raw === null) return [];

  let values: unknown;
  try {
    values = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(values)) return [];

  const entries = new Map<string, ReviewHistoryEntry>();
  for (const value of values) {
    const entry = historyEntrySchema.safeParse(value);
    if (entry.success && !entries.has(entry.data.id)) entries.set(entry.data.id, entry.data);
  }
  return [...entries.values()].sort((a, b) => b.savedAt - a.savedAt);
}

export function listReviewHistory(): ReviewHistoryEntry[] {
  try {
    const storage = window.localStorage;
    removeLegacyReviews(storage);
    return readHistoryIndex(storage).filter(({ id }) => storage.getItem(snapshotKey(id)) !== null).slice(0, historyLimit);
  } catch {
    return [];
  }
}

export function readReviewSnapshot(id: string): ReviewSnapshot | null {
  try {
    const storage = window.localStorage;
    removeLegacyReviews(storage);
    if (!isReviewId(id)) return null;
    const raw = storage.getItem(snapshotKey(id));
    if (raw === null) return null;
    const result = reviewSnapshotSchema.safeParse(JSON.parse(raw));
    if (result.success) {
      const { plan: { contractType }, risks } = result.data;
      return {
        ...result.data,
        risks: risks.map((risk) => sanitizeReviewFinding(normalizeRiskDraft(risk), contractType)),
        auditLog: restoreLegacyAuditLog(result.data).map((entry) => ({
          ...entry, message: sanitizeReportText(entry.message, contractType),
        })),
      };
    }
  } catch {
    // An unreadable snapshot is treated as a cache miss.
  }
  return null;
}

let pendingMutation = Promise.resolve();

function mutateHistory(mutation: () => Promise<void>) {
  const result = pendingMutation.then(async () => {
    const locks = window.navigator.locks;
    if (locks) await locks.request(indexKey, mutation);
    else await mutation();
  });
  pendingMutation = result.then(() => {}, () => {});
  return result;
}

async function removeHistoryData(storage: Storage, ids: string[]) {
  await removeReviewDocuments(ids);
  for (const id of ids) storage.removeItem(snapshotKey(id));
}

export function removeReviewHistory(id: string) {
  return mutateHistory(async () => {
    if (!isReviewId(id)) return;
    const storage = window.localStorage;
    const remaining = readHistoryIndex(storage).filter((entry) => entry.id !== id);
    await removeHistoryData(storage, [id]);
    storage.setItem(indexKey, JSON.stringify(remaining));
  });
}

export function clearReviewHistory() {
  return mutateHistory(async () => {
    const storage = window.localStorage;
    const ids = readHistoryIndex(storage).map(({ id }) => id);
    await removeHistoryData(storage, ids);
    storage.removeItem(indexKey);
  });
}

export function writeReviewSnapshot(
  id: string,
  file: ReviewFile,
  doc: DocIndex,
  pdfScale: number,
  { plan, risks, auditLog }: { plan: ReviewPlanWithProgress; risks: RiskItem[]; auditLog: AuditEntry[] },
  mode: 'review' | 'challenge' | 'progress' = 'review',
) {
  return mutateHistory(async () => {
    const storage = window.localStorage;
    removeLegacyReviews(storage);
    const index = readHistoryIndex(storage);
    const existing = index.find((entry) => entry.id === id);
    if (mode !== 'review' && !existing) {
      if (mode === 'progress') throw new Error('最近审查记录不存在。');
      return;
    }

    const savedAt = mode !== 'review' && existing ? existing.savedAt : Math.max(Date.now(), index[0]?.savedAt ?? 0);
    const currentRisks = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
    const settledRisks = risks.map((risk) => {
      if (risk.status !== 'challenged') return risk;
      const decision = getReviewDecision(risk);
      return { ...risk, status: decision === 'retract' ? 'retracted' : decision === 'uphold' ? 'upheld' : 'proposed' };
    });
    const missingPages = doc.totalPages !== undefined
      ? Math.max(0, doc.totalPages - doc.pageCount) : file.image?.failedPages?.length ?? 0;
    const incomplete = missingPages > 0 || plan.dimensions.some(({ error, missingKeywords }) => !!error || !!missingKeywords?.length)
      || (!!file.image && checkContractCompleteness(doc.fullText, doc.blocks, plan.contractType, {
        pageMetas: file.image.pageMetas,
      }).issues.length > 0);
    const entry: ReviewHistoryEntry = {
      ...(incomplete && { incomplete: true }),
      id, fileName: file.fileName, savedAt, pageCount: doc.pageCount, sourceMode: file.image ? 'image' : 'pdf',
      highCount: currentRisks.filter(({ level }) => level === 'high').length,
      midCount: currentRisks.filter(({ level }) => level === 'medium').length,
    };
    const snapshot = JSON.stringify({
      version, fileName: file.fileName, fileSize: file.fileBuffer.byteLength, pdfScale,
      plan, risks: settledRisks, auditLog, blocks: doc.blocks, savedAt,
    });
    const nextIndex = [entry, ...index.filter((item) => item.id !== id)].sort((a, b) => b.savedAt - a.savedAt);
    let kept = nextIndex.slice(0, historyLimit);
    const sizes = kept.map((item) => item.id === id ? snapshot.length : storage.getItem(snapshotKey(item.id))?.length ?? 0);
    let snapshotChars = sizes.reduce((sum, size) => sum + size, 0);
    let total = snapshotChars + JSON.stringify(kept).length;
    while (kept.length > 1 && total > maxSnapshotChars) {
      snapshotChars -= sizes.pop() ?? 0;
      kept = kept.slice(0, -1);
      total = snapshotChars + JSON.stringify(kept).length;
    }
    const expired = nextIndex.slice(kept.length).map((item) => item.id);
    // Challenges and coach updates preserve savedAt. Never write an evicted snapshot back without an index entry.
    if (expired.includes(id)) throw new Error('更新后的复核记录超出本机缓存容量。');
    const retained = JSON.stringify(kept);
    const indexGrowth = Math.max(0, retained.length - (storage.getItem(indexKey)?.length ?? 0));
    const key = snapshotKey(id);
    const previous = storage.getItem(key);

    const expiredSnapshots = expired.map((expiredId) => {
      const expiredKey = snapshotKey(expiredId);
      return { key: expiredKey, value: storage.getItem(expiredKey) };
    });
    if (!existing) await storeReviewDocument(id, file, doc);
    let removedExpiredDocuments = false;
    try {
      // Reclaim snapshot space before writing within the history limit.
      for (const expired of expiredSnapshots) storage.removeItem(expired.key);
      // Reserve room for a larger index before deleting any evicted binaries.
      const padding = expired.length > 0 ? ' '.repeat(indexGrowth) : '';
      storage.setItem(key, snapshot + padding);
      await removeReviewDocuments(expired);
      removedExpiredDocuments = true;
      if (padding) storage.setItem(key, snapshot);
      storage.setItem(indexKey, retained);
    } catch (error) {
      if (!existing) await removeReviewDocuments([id], false).catch(() => {});
      if (previous === null) storage.removeItem(key);
      else storage.setItem(key, previous);
      if (!removedExpiredDocuments) {
        for (const { key, value } of expiredSnapshots) {
          if (value !== null) storage.setItem(key, value);
        }
      }
      throw error;
    }

    if (!existing && file.image) void removeReviewPhotoDraft(id).catch(() => {});
  });
}
