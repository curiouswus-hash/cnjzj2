'use client';

import { useEffect, useRef } from 'react';
import { findMissingKeywords, findRequiredClauses, findUnreviewedKeywords, resolveRequiredKeyword } from '@/lib/agent/required-clauses';
import { challengeLimitMessage, formatChallengeAuditMessage, maxChallengeCount, normalizeChallengeText } from '@/lib/challenge';
import { NDJSON_CONTENT_TYPE, parseNdjsonStream } from '@/lib/llm/ndjson';
import { ChallengeResponseSchema, normalizeRiskDraft, RiskDraftSchema, type RiskDraft } from '@/lib/llm/schema';
import { locateQuote } from '@/lib/pdf/locate';
import { emptyReview, useReviewStore } from '@/lib/store/review';
import { clearReviewSnapshot, writeReviewSnapshot } from '@/lib/store/review-cache';
import { storeReviewDocument } from '@/lib/store/review-document';
import type { AuditEntry, ContractType, DocIndex, ReviewDimension, ReviewFile, ReviewPlan, RiskItem, Statute, StatuteSearchTrace } from '@/lib/types';

const emptyDimensions: ReviewDimension[] = [];

const firstWave: Record<ContractType, string[]> = {
  tripartite: ['违约金与服务期', '解除与争议'],
  internship: ['报酬与工时', '解除与违约'],
  lease: ['押金与退还', '提前解约与违约'],
};

type AuditScope = Pick<AuditEntry, 'dimensionId' | 'riskId'>;

function recordAudit(type: AuditEntry['type'], message: string, scope?: AuditScope) {
  useReviewStore.getState().pushAudit({ at: Date.now(), type, message, ...scope });
}

function recordStatuteSearch({ query, count, toolName, fallback, failed }: StatuteSearchTrace, scope: AuditScope) {
  if (toolName) {
    recordAudit('tool', `调用 ${toolName}，检索『${query || '参数无效'}』，返回 ${count} 条${failed ? '（调用失败）' : ''}`, scope);
    return;
  }
  if (fallback) {
    recordAudit('system', `降级审查，预检索『${query}』，返回 ${count} 条${failed ? '（检索失败）' : ''}`, scope);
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

async function readChallengeResponse(response: Response, cancelled: () => boolean, scope: AuditScope): Promise<unknown> {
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
    if (event.type === 'statute-search') recordStatuteSearch(event, scope);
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

function toRiskItem(data: RiskDraft & { statute?: Statute | null }, id: string, dimensionId: string, doc: DocIndex): RiskItem {
  const { level, title, quote, issue, advice, statute, requiredKeyword } = data;
  const quoteRange = locateQuote(doc, quote, { exactOnly: true });
  const { confidence } = normalizeRiskDraft({ ...data, quoteRange, dimensionId });
  return {
    id, dimensionId, level, title, quote, issue, advice, confidence, requiredKeyword,
    statute: statute ?? null,
    quoteRange,
    status: 'proposed',
    challengeCount: 0,
    challengeHistory: [],
  };
}

export function useContractReview(file: ReviewFile, pdfScale: number, onRisk: (risk: RiskItem) => void) {
  const controller = useRef<AbortController | null>(null);
  const challengeRequests = useRef(new Map<string, AbortController>());
  const phase = useReviewStore((state) => state.phase);
  const dimensions = useReviewStore((state) => state.plan?.dimensions ?? emptyDimensions);
  const risks = useReviewStore((state) => state.risks);
  const planError = useReviewStore((state) => state.planError);

  useEffect(() => {
    const requests = challengeRequests.current;
    return () => {
      controller.current?.abort();
      requests.forEach((request) => request.abort());
    };
  }, []);

  function updateDimension(id: string, update: Partial<ReviewDimension>) {
    useReviewStore.setState(({ plan }) => plan ? {
      plan: { ...plan, dimensions: plan.dimensions.map((dimension) => dimension.id === id ? { ...dimension, ...update } : dimension) },
    } : {});
  }

  function persistSettledReview() {
    const current = useReviewStore.getState();
    if (current.file !== file || current.phase !== 'complete' || !current.plan || !current.docIndex || challengeRequests.current.size > 0) return;

    writeReviewSnapshot(file, pdfScale, {
      plan: current.plan,
      risks: current.risks,
      auditLog: current.auditLog,
      blocks: current.docIndex.blocks,
    });
  }

  async function start(doc: DocIndex) {
    if (useReviewStore.getState().file !== file || controller.current || challengeRequests.current.size > 0 || !doc.fullText.trim()) return;
    const run = new AbortController();
    controller.current = run;
    const { signal } = run;
    const { fullText } = doc;
    const cancelled = () => signal.aborted || useReviewStore.getState().file !== file;
    clearReviewSnapshot(file);
    useReviewStore.setState({ ...emptyReview, phase: 'planning' });

    async function reviewDimension(dimension: ReviewDimension, contractType: ContractType, keywords: string[]) {
      const { id, name, reason } = dimension;
      const scope = { dimensionId: id };
      const findings: RiskItem[] = [];
      const checkedKeywords = new Set<string>();
      let completed = false;
      let error: string | undefined;
      updateDimension(id, { status: 'running' });
      recordAudit('system', `开始审查：${name}`, scope);

      async function run(requiredKeyword?: string) {
        const assignedKeywords = requiredKeyword ? [requiredKeyword] : keywords;
        let reportedChecks: string[] = [];

        try {
          const response = await postJson('/api/review', { fullText, contractType, dimension: { id, name, reason }, requiredKeyword }, signal, NDJSON_CONTENT_TYPE);
          if (!response.body) throw new Error('审查响应为空。');

          for await (const event of parseNdjsonStream(decodeResponse(response.body))) {
            if (cancelled()) return;
            if (event.type === 'error') throw new Error(event.message);
            if (!response.ok) continue;
            if (event.type === 'statute-search') recordStatuteSearch(event, scope);
            if (event.type === 'reviewed') reportedChecks = event.checkedKeywords;
            if (event.type === 'done') {
              completed = true;
              for (const keyword of assignedKeywords) {
                if (reportedChecks.includes(keyword)) checkedKeywords.add(keyword);
              }
              return;
            }
            if (event.type !== 'risk') continue;

            const parsed = RiskDraftSchema.safeParse(event.data);
            if (!parsed.success) throw new Error('收到的审查结论格式无效。');
            const { statute } = event.data as { statute?: Statute | null };
            const coveredKeyword = resolveRequiredKeyword(parsed.data, assignedKeywords);
            const risk = toRiskItem({ ...parsed.data, statute, requiredKeyword: coveredKeyword }, `${id}-${findings.length + 1}`, id, doc);
            if (requiredKeyword && (coveredKeyword !== requiredKeyword || !risk.quoteRange)) continue;

            findings.push(risk);
            useReviewStore.setState(({ risks }) => ({ risks: [...risks, risk] }));
            const label = risk.level === 'high' ? '高危' : '提示';
            recordAudit('risk', `新增${label}结论：${risk.title}`, { ...scope, riskId: risk.id });
            onRisk(risk);
          }

          throw new Error('审查连接提前结束，请重试。');
        } catch (cause) {
          if (cancelled() || requiredKeyword) return;
          error = cause instanceof Error ? cause.message : '审查这个维度失败。';
        }
      }

      await run();
      if (cancelled()) return;

      const supplemental = findUnreviewedKeywords(keywords, findings, checkedKeywords);
      if (supplemental.length > 0) {
        const message = findings.length === 0 ? `${name}可能漏检，开始补审` : `${name}开始补审必查词`;
        recordAudit('system', message, scope);
      }
      for (const keyword of supplemental) {
        if (cancelled()) return;
        await run(keyword);
      }
      if (cancelled()) return;

      const unreviewed = findUnreviewedKeywords(keywords, findings, checkedKeywords);
      const checked = completed && !error && unreviewed.length === 0 && findings.length === 0;
      updateDimension(id, {
        status: findings.length > 0 || checked ? 'done' : 'pending',
        count: findings.length,
        checkedKeywordCount: checked ? checkedKeywords.size : undefined,
        missingKeywords: findMissingKeywords(unreviewed, findings.length, checked),
        error,
      });
      const count = findings.length;
      recordAudit('system', !completed && error
        ? `${name}审查结束，发现 ${count} 条。${error}`
        : `${name}完成，发现 ${count} 条`, scope);
    }

    try {
      const response = await postJson('/api/plan', { fullText }, signal);
      const { data, error } = await response.json() as { data?: ReviewPlan; error?: string };
      if (!response.ok || !data) throw new Error(error ?? '生成审查计划失败，请重试。');
      if (cancelled()) return;

      const plan = data;
      const { contractType } = plan;
      const requiredClauses = findRequiredClauses(fullText, contractType);
      const priority = firstWave[contractType];
      const dimensions = plan.dimensions.map((dimension) => ({ ...dimension, count: 0 }));
      const dimensionsById = new Map(dimensions.map((dimension) => [dimension.id, dimension]));
      const executionOrder: string[] = [
        ...dimensions.filter(({ name }) => priority.includes(name)).map(({ id }) => id),
        ...dimensions.filter(({ name }) => !priority.includes(name)).map(({ id }) => id),
      ];
      useReviewStore.setState({ plan: { contractType, dimensions }, phase: 'reviewing' });
      recordAudit('system', `生成审查计划：${dimensions.length} 个维度`);

      for (let offset = 0; offset < executionOrder.length && !cancelled(); offset += 2) {
        await Promise.all(executionOrder.slice(offset, offset + 2).map((id) => {
          const dimension = dimensionsById.get(id)!;
          const keywords = requiredClauses.filter(({ dimensionName }) => dimension.name === dimensionName).map(({ keyword }) => keyword);
          return reviewDimension(dimension, contractType, keywords);
        }));
      }
      if (cancelled()) return;
      await storeReviewDocument(file, doc);
      if (cancelled()) return;
      useReviewStore.setState({ phase: 'complete' });
      persistSettledReview();
    } catch (error) {
      if (cancelled()) return;
      useReviewStore.setState({
        planError: error instanceof Error ? error.message : '生成审查计划失败，请重试。',
        phase: 'idle',
      });
    } finally {
      controller.current = null;
    }
  }

  async function submitChallenge(risk: RiskItem, userReason: string, fullText: string) {
    const requests = challengeRequests.current;
    const current = useReviewStore.getState();
    if (current.file !== file) return;
    const contractType = current.plan?.contractType;
    const { challengeHistory: history = [], ...requestRisk } = risk;
    const { id, status, challengeCount = history.length } = requestRisk;
    const scope = { dimensionId: risk.dimensionId, riskId: id };
    if (status === 'challenged' || requests.has(id)) return;
    if (challengeCount >= maxChallengeCount) throw new Error(challengeLimitMessage);
    const submittedReason = userReason.trim();
    if (!normalizeChallengeText(submittedReason)) throw new Error('请填写复核理由。');
    if (!contractType || !fullText.trim()) throw new Error('合同文字尚未就绪，请重试。');

    const order = challengeCount + 1;
    const request = new AbortController();
    requests.set(id, request);
    const { signal } = request;
    const cancelled = () => signal.aborted || useReviewStore.getState().file !== file;
    updateRisk(id, { status: 'challenged' });
    recordAudit('challenge', `用户对『${risk.title}』提出第 ${order} 次异议`, scope);

    try {
      const response = await postJson('/api/challenge', {
        riskId: id, risk: requestRisk, userReason: submittedReason, history, fullText, contractType,
      }, signal, NDJSON_CONTENT_TYPE)
        .catch(() => null);
      if (cancelled()) return;
      if (!response) throw new Error('无法连接复核服务，请重试。');

      const data = await readChallengeResponse(response, cancelled, scope);
      if (cancelled()) return;
      const result = ChallengeResponseSchema.safeParse(data);
      if (!result.success) throw new Error('复核这条结论失败，请重试。');

      const { decision, reason: reply, newStatute } = result.data;
      const upheld = decision === 'uphold';
      updateRisk(id, {
        status: upheld ? 'upheld' : 'retracted',
        review: { reason: reply, newStatute },
        challengeCount: order,
        challengeHistory: [...history, { order, reason: submittedReason, decision, reply }],
      });

      recordAudit(decision, formatChallengeAuditMessage(order, decision, reply), scope);
    } catch (error) {
      if (cancelled()) return;
      updateRisk(id, { status });
      throw error;
    } finally {
      requests.delete(id);
      if (!cancelled()) persistSettledReview();
    }
  }

  function updateRisk(id: string, update: Partial<RiskItem>) {
    useReviewStore.setState(({ risks }) => ({
      risks: risks.map((risk) => risk.id === id ? normalizeRiskDraft({ ...risk, ...update }) : risk),
    }));
  }

  return { phase, dimensions, risks, planError, start, submitChallenge };
}
