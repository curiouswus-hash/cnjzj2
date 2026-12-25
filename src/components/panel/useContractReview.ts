'use client';

import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { otherReviewDimension, selfCheckDimension } from '@/lib/agent/plan-rules';
import { challengeLimitMessage, formatChallengeAuditMessage, maxChallengeCount, normalizeChallengeText } from '@/lib/challenge';
import { NDJSON_CONTENT_TYPE, parseNdjsonStream } from '@/lib/llm/ndjson';
import { ChallengeResponseSchema, normalizeRiskDraft, RiskDraftSchema, RiskItemSchema } from '@/lib/llm/schema';
import { focusQuoteRange, getPhotoLocation, markUnlocatablePhotoHigh, riskPhotoFields } from '@/lib/ocr/locate';
import { locateQuote } from '@/lib/pdf/locate';
import { reviewPageStarts } from '@/lib/pdf/quote-match';
import { applyMapping, followUpMapping, maskDeep, maskText, redactionCounts, restoreDeep, restoreText, totalRedactions, type RedactionMapping } from '@/lib/privacy/redact';
import { getRedaction, peekRedaction } from '@/lib/privacy/session';
import { filterFindingStatutes } from '@/lib/review-output';
import { emptyReview, useReviewStore } from '@/lib/store/review';
import { writeReviewSnapshot } from '@/lib/store/review-cache';
import type { AuditEntry, ContractType, DocIndex, ReviewDimension, ReviewFile, ReviewMode, ReviewPlan, ReviewPlanWithProgress, RiskItem, StatuteSearchTrace } from '@/lib/types';
import { isPendingHigh, pendingHighLabel } from '@/lib/review-summary';

const emptyDimensions: ReviewDimension[] = [];
const BatchRiskSchema = RiskDraftSchema.extend({
  tools: RiskItemSchema.shape.tools,
  dimensionId: RiskItemSchema.shape.dimensionId,
  exaggerated: RiskItemSchema.shape.exaggerated,
  verification: RiskItemSchema.shape.verification,
  retrieval: RiskItemSchema.shape.retrieval,
  quoteRange: RiskItemSchema.shape.quoteRange.optional(),
  statute: RiskItemSchema.shape.statute.optional(),
});

type AuditScope = Pick<AuditEntry, 'dimensionId' | 'riskId'>;

function recordAudit(type: AuditEntry['type'], message: string, scope?: AuditScope) {
  const { reviewId, pushAudit } = useReviewStore.getState();
  const mapping = reviewId ? peekRedaction(reviewId)?.mapping : undefined;
  // Audit entries are persisted. Even with the shield off, don't log identified values.
  const safe = maskText(mapping ? applyMapping(message, mapping) : message).masked;
  pushAudit({ at: Date.now(), type, message: safe, ...scope });
}

function recordStatuteSearch({ query, count, ruleCount = 0, retrievalCount = count, toolName, presearch, fallback, failed }: StatuteSearchTrace, scope: AuditScope) {
  if (toolName) {
    recordAudit('tool', `调用 ${toolName}，检索『${query || '参数无效'}』，返回 ${count} 条${failed ? '（调用失败）' : ''}`, scope);
    return;
  }
  if (presearch || fallback) {
    recordAudit('system', `${fallback ? '降级审查，' : ''}预检索『${query}』，规则 ${ruleCount} 条 + 检索 ${retrievalCount} 条${failed ? '（检索失败）' : ''}`, scope);
    return;
  }
  recordAudit('tool', `调用 statute-search 检索『${query}』，返回 ${count} 条`, scope);
}

function postJson(url: string, body: object, signal: AbortSignal, accept = 'application/json') {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify(body),
    signal,
  });
}

async function readChallengeResponse(response: Response, cancelled: () => boolean, scope: AuditScope, mapping: RedactionMapping): Promise<unknown> {
  const isStream = response.headers.get('content-type')?.includes(NDJSON_CONTENT_TYPE);
  if (!response.ok || !isStream || !response.body) {
    const payload = await response.json().catch(() => null) as { data?: unknown; error?: unknown } | null;
    if (!response.ok) {
      throw new Error(typeof payload?.error === 'string' ? payload.error : '复核这条结论失败，请重试。');
    }
    return payload?.data;
  }

  let result: unknown;
  for await (const event of parseNdjsonStream(decodeResponse(response.body))) {
    if (cancelled()) return;
    if (event.type === 'error') throw new Error(event.message);
    if (event.type === 'statute-search') recordStatuteSearch({ ...event, query: applyMapping(event.query, mapping) }, scope);
    if (event.type === 'challenge') result = event.data;
    if (event.type === 'done') return result;
  }
  throw new Error('复核连接提前结束，请重试。');
}

async function* decodeResponse(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      yield decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function toRiskItem(data: z.infer<typeof BatchRiskSchema>, id: string, doc: DocIndex, file: ReviewFile, mapping?: RedactionMapping): RiskItem {
  const restored = mapping ? restoreDeep(data, mapping) : data;
  const {
    dimensionId, level, exaggerated, title, quote, issue, advice, statute, requiredKeyword,
    quoteRange: range, verification, retrieval,
  } = restored;
  const quoteRange = file.image
    ? locateQuote(doc, quote, { exactOnly: true })
    : !mapping && range && range.end <= doc.fullText.length && doc.fullText.slice(range.start, range.end) === quote
      ? range : locateQuote(doc, quote, { exactOnly: true });
  const { confidence } = normalizeRiskDraft({ ...restored, quoteRange, dimensionId });
  return markUnlocatablePhotoHigh({
    id, dimensionId, level, exaggerated, title, quote, issue, advice, confidence, requiredKeyword,
    verification, retrieval, tools: restored.tools, statute: statute ?? null,
    quoteRange,
    ...(file.image ? riskPhotoFields(getPhotoLocation(file, doc.blocks, focusQuoteRange(quote, quoteRange))) : undefined),
    status: 'proposed',
    challengeCount: 0,
    challengeHistory: [],
  }, !!file.image);
}

export function useContractReview(id: string, file: ReviewFile, pdfScale: number, onRisk: (risk: RiskItem) => void) {
  const controller = useRef<AbortController | null>(null);
  const challengeRequests = useRef(new Map<string, AbortController>());
  const phase = useReviewStore((state) => state.phase);
  const dimensions = useReviewStore((state) => state.plan?.dimensions ?? emptyDimensions);
  const risks = useReviewStore((state) => state.risks);
  const planError = useReviewStore((state) => state.planError);
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    const requests = challengeRequests.current;
    return () => {
      controller.current?.abort();
      requests.forEach((request) => request.abort());
    };
  }, []);

  function persistChallenge() {
    const current = useReviewStore.getState();
    const { phase, plan, docIndex, risks, auditLog } = current;
    if (current.file !== file || phase !== 'complete' || !plan || !docIndex || challengeRequests.current.size > 0) return;
    void writeReviewSnapshot(id, file, docIndex, pdfScale, { plan, risks, auditLog }, 'challenge').catch(() => {
      if (useReviewStore.getState().file === file) setHistoryError('无法将复核结果更新到最近审查。');
    });
  }

  async function start(doc: DocIndex, mode: ReviewMode = 'deep', contractTypeOverride?: ContractType) {
    const current = useReviewStore.getState();
    if (current.reviewId !== id || current.file !== file || controller.current || challengeRequests.current.size > 0 || !doc.fullText.trim()) return;
    const run = new AbortController();
    controller.current = run;
    const { signal } = run;
    const { fullText } = doc;
    const cancelled = () => signal.aborted || useReviewStore.getState().file !== file;
    setHistoryError('');
    useReviewStore.setState({ ...emptyReview, phase: 'planning' });

    try {
      const redaction = getRedaction(id, fullText);
      const requestText = redaction?.masked ?? fullText;
      const countsText = redaction && redactionCounts(redaction).join('、');
      recordAudit('system', redaction
        ? `隐私护盾：已在本机脱敏 ${totalRedactions(redaction)} 处${countsText ? '（' + countsText + '）' : ''}，审查模型只收到脱敏文字`
        : '隐私护盾已关闭，合同原文将发送给模型');
      const planResponse = await postJson('/api/plan', {
        fullText: requestText,
        ...(contractTypeOverride ? { contractType: contractTypeOverride } : {}),
        fileName: file.image?.sourceFileName ?? doc.fileName,
      }, signal);
      const { data: plan, error } = await planResponse.json() as { data?: ReviewPlan; error?: string };
      if (!planResponse.ok || !plan) throw new Error(error ?? '生成审查计划失败，请重试。');
      if (cancelled()) return;

      const { contractType } = plan;
      const dimensions: ReviewDimension[] = [...plan.dimensions, otherReviewDimension, selfCheckDimension]
        .map((dimension) => ({ ...dimension, status: 'running', count: 0 }));
      useReviewStore.setState({ plan: { contractType, dimensions }, phase: 'reviewing' });
      recordAudit('system', mode === 'deep' ? '审查模式：深度（两阶段核验）' : '审查模式：快速（七维并行）');
      recordAudit('system', `已准备 ${plan.dimensions.length} 个审查维度，开始审查合同`);
      const reviewResponse = await postJson('/api/review', {
        source: file.image ? 'image' : 'pdf',
        fullText: requestText, contractType, mode, dimensions: plan.dimensions,
        ...(redaction ? {} : { pageStarts: reviewPageStarts(doc.blocks) }),
      }, signal, NDJSON_CONTENT_TYPE);
      if (!reviewResponse.ok) {
        const payload = await reviewResponse.json().catch(() => null) as { error?: unknown } | null;
        const status = reviewResponse.status;
        const message = typeof payload?.error === 'string' && payload.error
          ? payload.error
          : status >= 500 ? `模型服务暂时异常（${status}），请稍后重试。` : `审查请求失败（${status}），请检查后重试。`;
        throw new Error(message);
      }
      if (!reviewResponse.body) throw new Error('审查响应为空。');

      const counts = new Map(dimensions.map(({ id }) => [id, 0]));
      const acknowledged = new Map<string, { checkedKeywordCount: number; error?: string }>();
      let completed = false;
      for await (const event of parseNdjsonStream(decodeResponse(reviewResponse.body))) {
        if (cancelled()) return;
        if (event.type === 'done') {
          completed = true;
          break;
        }
        if (event.type === 'error') throw new Error(event.message);
        if (!reviewResponse.ok) continue;

        if (event.type === 'statute-search') recordStatuteSearch(redaction ? restoreDeep(event, redaction.mapping) : event, {});
        if (event.type === 'review-audit') {
          const message = redaction ? restoreText(event.message, redaction.mapping) : event.message;
          recordAudit('system', message, { dimensionId: event.dimensionId });
        }
        if (event.type === 'reviewed' && event.dimensionId) {
          acknowledged.set(event.dimensionId, { checkedKeywordCount: event.checkedKeywords.length, error: event.error });
          if (event.error) recordAudit('system', event.error, { dimensionId: event.dimensionId });
        }
        if (event.type !== 'risk') continue;

        const parsed = BatchRiskSchema.safeParse(event.data);
        if (!parsed.success || !counts.has(parsed.data.dimensionId)) throw new Error('收到的审查结论格式无效。');
        const { dimensionId } = parsed.data;
        const count = (counts.get(dimensionId) ?? 0) + 1;
        counts.set(dimensionId, count);
        const risk = filterFindingStatutes(
          toRiskItem(parsed.data, `${dimensionId}-${count}`, doc, file, redaction?.mapping), contractType,
        );
        useReviewStore.setState(({ plan, risks }) => ({
          risks: [...risks, risk],
          plan: plan && {
            ...plan, dimensions: plan.dimensions.map((dimension) => dimension.id === dimensionId ? { ...dimension, count } : dimension),
          },
        }));
        const label = isPendingHigh(risk) ? pendingHighLabel : { high: '高危结论', medium: '提示结论', info: '说明结论' }[risk.level];
        recordAudit('risk', `新增${label}「${risk.title}」`, { dimensionId, riskId: risk.id });
        onRisk(risk);
      }

      if (!reviewResponse.ok || !completed) throw new Error('审查连接提前结束，请重试。');
      if (dimensions.some(({ id }) => !acknowledged.has(id))) {
        throw new Error('部分结论分组未返回完成确认，请重试。');
      }
      if (cancelled()) return;
      const completedPlan: ReviewPlanWithProgress = {
        contractType,
        manualType: !!contractTypeOverride,
        dimensions: dimensions.map((dimension) => ({
          ...dimension, ...acknowledged.get(dimension.id), count: counts.get(dimension.id) ?? 0, status: 'done',
        })),
      };
      const { risks, auditLog } = useReviewStore.getState();
      try {
        await writeReviewSnapshot(id, file, doc, pdfScale, { plan: completedPlan, risks, auditLog });
      } catch {
        if (!cancelled()) setHistoryError('无法将本次审查保存到最近审查。');
      }
      if (cancelled()) return;
      useReviewStore.setState({ phase: 'complete', plan: completedPlan });
      if (useReviewStore.getState().risks !== risks) persistChallenge();
    } catch (error) {
      if (cancelled()) return;
      const message = error instanceof Error ? error.message : '合同审查失败，请重试。';
      recordAudit('system', message);
      useReviewStore.setState(({ plan }) => ({
        planError: message,
        phase: 'idle',
        plan: plan && { ...plan, dimensions: plan.dimensions.map((dimension) => ({ ...dimension, status: 'pending' })) },
      }));
    } finally {
      controller.current = null;
    }
  }

  async function submitChallenge(risk: RiskItem, userReason: string, fullText: string) {
    const requests = challengeRequests.current;
    const current = useReviewStore.getState();
    if (current.file !== file) return;
    const contractType = current.plan?.contractType;
    const { challengeHistory: history = [], verification, retrieval, ...requestRisk } = risk;
    const { id: riskId, status, challengeCount = history.length } = requestRisk;
    const scope = { dimensionId: risk.dimensionId, riskId };
    if (status === 'challenged' || requests.has(riskId)) return;
    if (challengeCount >= maxChallengeCount) throw new Error(challengeLimitMessage);
    const submittedReason = userReason.trim();
    if (!normalizeChallengeText(submittedReason)) throw new Error('请填写复核理由。');
    if (!contractType || !fullText.trim()) throw new Error('合同文字尚未就绪，请重试。');

    const order = challengeCount + 1;
    const request = new AbortController();
    requests.set(riskId, request);
    const { signal } = request;
    const cancelled = () => signal.aborted || useReviewStore.getState().file !== file;
    updateRisk(riskId, { status: 'challenged' });
    recordAudit('challenge', `用户对『${risk.title}』提出第 ${order} 次异议`, scope);

    try {
      const redaction = getRedaction(id, fullText);
      const mapping = redaction ? followUpMapping(redaction.mapping, [
        ...history.flatMap(({ reason, reply }) => [reason, reply]), submittedReason,
      ]) : [];
      const response = await postJson('/api/challenge', {
        riskId, risk: maskDeep(requestRisk, mapping), userReason: applyMapping(submittedReason, mapping),
        history: maskDeep(history, mapping), fullText: redaction?.masked ?? fullText, contractType,
      }, signal, NDJSON_CONTENT_TYPE)
        .catch(() => null);
      if (cancelled()) return;
      if (!response) throw new Error('无法连接复核服务，请重试。');

      const data = await readChallengeResponse(response, cancelled, scope, mapping);
      if (cancelled()) return;
      const result = ChallengeResponseSchema.safeParse(data);
      if (!result.success) throw new Error('复核这条结论失败，请重试。');

      const { decision, reason: reply, newStatute } = restoreDeep(result.data, mapping);
      const upheld = decision === 'uphold';
      const checked = filterFindingStatutes({ ...risk, review: { reason: reply, newStatute } }, contractType);
      updateRisk(riskId, {
        status: upheld ? 'upheld' : 'retracted',
        review: checked.review,
        challengeCount: order,
        challengeHistory: [...history, { order, reason: submittedReason, decision, reply }],
      });

      recordAudit(decision, formatChallengeAuditMessage(order, decision, applyMapping(reply, mapping)), scope);
    } catch (error) {
      if (cancelled()) return;
      updateRisk(riskId, { status });
      throw error;
    } finally {
      requests.delete(riskId);
      if (!cancelled()) persistChallenge();
    }
  }

  function updateRisk(id: string, update: Partial<RiskItem>) {
    useReviewStore.setState(({ risks }) => ({
      risks: risks.map((risk) => risk.id === id ? normalizeRiskDraft({ ...risk, ...update }) : risk),
    }));
  }

  return { phase, dimensions, risks, planError, historyError, setHistoryError, start, submitChallenge };
}
