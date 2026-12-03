'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import PdfViewer, { type PdfViewerHandle } from '@/components/doc/PdfViewer';
import ReviewDebugControls from '@/components/doc/ReviewDebugControls';
import AuditDrawer from '@/components/log/AuditDrawer';
import PlanTree from '@/components/panel/PlanTree';
import RiskList, { type RiskListHandle } from '@/components/panel/RiskList';
import { useContractReview } from '@/components/panel/useContractReview';
import { getReviewDecision } from '@/lib/challenge';
import { emptyReview, useReviewStore } from '@/lib/store/review';
import { readReviewSnapshot } from '@/lib/store/review-cache';
import { readReviewDocument, rebuildDocIndex } from '@/lib/store/review-document';
import type { ReviewFile, RiskItem } from '@/lib/types';

type QuoteRange = NonNullable<RiskItem['quoteRange']>;
type Selection = { range: QuoteRange; riskId: string | null };
const defaultExtractScale = 1;
const highlightDuration = 1_200;
const challengeHintKey = 'seen-challenge-hint';

export default function ReviewPage() {
  const file = useReviewStore((state) => state.file);
  const [entry, setEntry] = useState<{ file: ReviewFile | null; extractScale: number }>();

  useEffect(() => {
    if (entry?.file === file) return;
    let alive = true;

    async function hydrateReview() {
      let stored = file ? null : await readReviewDocument();
      const activeFile = file ?? stored;
      const snapshot = activeFile ? readReviewSnapshot(activeFile) : null;
      if (file && snapshot?.blocks) stored = await readReviewDocument(file);
      if (!alive || useReviewStore.getState().file !== file) return;

      if (activeFile) {
        const docIndex = stored && snapshot?.blocks ? rebuildDocIndex(stored, snapshot.blocks) : null;
        useReviewStore.setState({
          ...emptyReview,
          file: activeFile,
          docIndex,
          ...(snapshot && {
            phase: 'complete',
            restored: true,
            plan: snapshot.plan,
            risks: snapshot.risks,
            auditLog: snapshot.auditLog,
          }),
        });
      }
      setEntry({ file: activeFile, extractScale: snapshot?.pdfScale ?? defaultExtractScale });
    }

    void hydrateReview();
    return () => { alive = false; };
  }, [entry, file]);

  const loading = <main className="mx-auto max-w-7xl px-4 pt-4 sm:px-5"><p role="status" className="text-risk-info">正在读取文档…</p></main>;
  if (entry?.file !== file) return loading;
  if (entry.file) {
    return (
      <Suspense fallback={loading}>
        <ReviewWorkspace file={entry.file} extractScale={entry.extractScale} />
      </Suspense>
    );
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8">
      <section className="w-full max-w-[640px] rounded-surface border border-border bg-surface p-6 text-center">
        <h1 className="text-heading-lg font-semibold text-primary-dark">请先上传文件</h1>
        <Link
          href="/"
          className="mt-4 inline-block rounded-control bg-primary px-4 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          返回首页
        </Link>
      </section>
    </main>
  );
}

function ReviewWorkspace({ file, extractScale }: { file: ReviewFile; extractScale: number }) {
  const { fileBuffer, fileName } = file;
  const debugEnabled = useSearchParams().get('debug') === '1';
  const doc = useReviewStore((state) => state.docIndex);
  const restored = useReviewStore((state) => state.restored);
  const viewerRef = useRef<PdfViewerHandle>(null);
  const riskListRef = useRef<RiskListHandle>(null);
  const manualHighlight = useRef(false);
  const previewTimers = useRef(new Map<string, number>());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [previews, setPreviews] = useState<{ id: string; range: QuoteRange }[]>([]);
  const [showBlocks, setShowBlocks] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [auditExpanded, setAuditExpanded] = useState(false);
  const { phase, dimensions, risks, planError, start, submitChallenge } = useContractReview(file, extractScale, previewRisk);
  const busy = phase === 'planning' || phase === 'reviewing';
  const checkingRisk = risks.some(({ status }) => status === 'challenged');
  const reparsing = restored && !doc && !extractError;
  const activeRiskId = selection?.riskId ?? null;
  const activeRange = (debugEnabled || activeRiskId !== null) ? selection?.range ?? null : null;

  useEffect(() => {
    if (debugEnabled) return;
    setShowBlocks(false);
    if (selection?.riskId === null) {
      manualHighlight.current = false;
      setSelection(null);
    }
  }, [debugEnabled, selection]);

  useEffect(() => {
    if (useReviewStore.getState().docIndex) return;
    let alive = true;
    setExtractError('');

    void import('@/lib/pdf/extract')
      .then(({ extractDocIndex }) => extractDocIndex(fileBuffer, { scale: extractScale, fileName }))
      .then((docIndex) => {
        if (alive && useReviewStore.getState().file === file) useReviewStore.setState({ docIndex });
      })
      .catch(() => {
        if (alive) setExtractError('无法读取 PDF 文字层，请重新上传文件。');
      });

    return () => { alive = false; };
  }, [extractScale, file, fileBuffer, fileName]);

  useEffect(() => {
    const timers = previewTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  function scrollToRange(range: QuoteRange, revealViewer: boolean) {
    const firstBlock = doc?.blocks.find((block) => block.charStart < range.end && block.charEnd > range.start);
    if (firstBlock) viewerRef.current?.scrollToBlock(firstBlock.id, revealViewer);
  }

  function previewRisk({ id, quoteRange }: RiskItem) {
    if (!quoteRange || manualHighlight.current) return;

    const timers = previewTimers.current;
    if (timers.size === 0) scrollToRange(quoteRange, false);
    setPreviews((current) => [...current, { id, range: quoteRange }]);
    timers.set(id, window.setTimeout(() => {
      timers.delete(id);
      setPreviews((current) => current.filter((preview) => preview.id !== id));
    }, highlightDuration));
  }

  function selectRange(range: RiskItem['quoteRange'], riskId: string | null = null) {
    manualHighlight.current = range !== null;
    previewTimers.current.forEach((timer) => window.clearTimeout(timer));
    previewTimers.current.clear();
    setPreviews([]);
    setSelection(range ? { range, riskId } : null);
    if (range) scrollToRange(range, true);
  }

  const textError = extractError || (doc && !doc.fullText.trim() ? 'PDF 中没有可审查的文字。' : '');
  const currentRisks = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const coverageIncomplete = phase === 'complete' && dimensions.some(({ missingKeywords }) => !!missingKeywords?.length);
  const paneHeight = restored
    ? 'lg:[--review-pane-height:max(22rem,calc(100dvh-10.75rem))]'
    : 'lg:[--review-pane-height:max(22rem,calc(100dvh-6.5rem))]';
  const summary = phase === 'complete' && (
    <p role="status" className="flex shrink-0 gap-1.5 text-auxiliary font-semibold tabular-nums">
      <span className="text-risk-high">{currentRisks.filter(({ level }) => level === 'high').length} 条高危</span>
      <span aria-hidden="true" className="text-risk-info">/</span>
      <span className="text-risk-medium">{currentRisks.filter(({ level }) => level === 'medium').length} 条提示</span>
    </p>
  );
  const reviewButton = (
    <button
      type="button"
      disabled={!doc || !!textError || busy || checkingRisk}
      onClick={() => {
        if (!doc) return;
        selectRange(null);
        void start(doc);
      }}
      className="rounded-control bg-primary px-3.5 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark"
    >
      {busy ? '审查中…' : phase === 'complete' ? '重新审查' : '开始审查'}
    </button>
  );

  return (
    <main className={`mx-auto w-full max-w-7xl px-4 pb-5 pt-4 sm:px-5 ${paneHeight}`}>
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-3">
        <h1 title={fileName} className="min-w-0 flex-1 basis-40 truncate text-heading-sm font-semibold text-primary-dark">
          {fileName}
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {summary}
          {!restored && reviewButton}
        </div>
      </header>
      {restored && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-primary/20 bg-primary-light px-3.5 py-2 text-primary-dark">
          <p role="status" className="font-medium">已恢复上次审查结果</p>
          {reviewButton}
        </div>
      )}
      {debugEnabled && (
        <ReviewDebugControls doc={doc} showBlocks={showBlocks} onShowBlocksChange={setShowBlocks} onRange={selectRange} />
      )}
      {reparsing ? (
        <p role="status" className="rounded-surface border border-border bg-surface px-4 py-4 text-risk-info">正在重新解析文档…</p>
      ) : (
        <>
          <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_26rem]">
            <PdfViewer
              ref={viewerRef}
              fileBuffer={fileBuffer}
              blocks={doc?.blocks ?? []}
              activeRange={activeRange}
              previewRanges={previews.map(({ range }) => range)}
              extractScale={extractScale}
              className="max-h-[45dvh] rounded-surface bg-risk-info-bg/50 lg:max-h-[var(--review-pane-height)]"
              debug={debugEnabled && showBlocks}
            />
            <aside aria-label="合同审查" className="flex min-w-0 flex-col rounded-surface border border-border bg-surface lg:h-[var(--review-pane-height)]">
              {dimensions.length > 0 && (
                <PlanTree dimensions={dimensions} onToggleFocus={(id) => riskListRef.current?.toggleDimensionFocus(id)} />
              )}
              {coverageIncomplete && (
                <p role="alert" className="border-b border-border bg-risk-medium-bg px-4 py-2 text-auxiliary text-risk-medium">
                  审查未完成，仍有必查条款未覆盖。
                </p>
              )}
              <div className="flex items-baseline justify-between gap-3 px-4 pb-2 pt-3.5">
                <h2 className="text-heading-sm font-semibold text-primary-dark">审查结论</h2>
                {risks.length > 0 && <span className="text-auxiliary tabular-nums text-ink3">{risks.length} 条</span>}
              </div>
              <ChallengeHint />
              {textError || planError ? (
                <p role="alert" className="px-4 pb-4 text-risk-high">{textError || planError}</p>
              ) : dimensions.length > 0 ? (
                <RiskList
                  ref={riskListRef}
                  dimensions={dimensions}
                  risks={risks}
                  activeId={activeRiskId}
                  auditExpanded={auditExpanded}
                  onLocate={({ quoteRange, id }) => { if (quoteRange) selectRange(quoteRange, id); }}
                  onChallenge={(risk, reason) => submitChallenge(risk, reason, doc?.fullText ?? '')}
                />
              ) : (
                <p role="status" className="px-4 pb-4 text-ink3">
                  {phase === 'planning' && '正在生成审查计划…'}
                  {phase === 'reviewing' && '正在审查合同条款…'}
                  {phase === 'complete' && !coverageIncomplete && '本次审查未返回风险结论。'}
                  {phase === 'idle' && (doc ? '点击「开始审查」查看合同条款中的风险。' : '正在读取合同文字…')}
                </p>
              )}
            </aside>
          </div>
          <AuditDrawer
            expanded={auditExpanded}
            onToggle={() => setAuditExpanded((current) => !current)}
            onLocateRisk={(riskId) => riskListRef.current?.locateRisk(riskId)}
          />
        </>
      )}
    </main>
  );
}

function ChallengeHint() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(challengeHintKey) === null);
    } catch {
      setVisible(true);
    }
  }, []);

  function dismiss() {
    setVisible(false);
    try {
      window.localStorage.setItem(challengeHintKey, '1');
    } catch {
      // The hint is still dismissed for this visit if storage is unavailable.
    }
  }

  if (!visible) return null;

  return (
    <div className="mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-control border border-primary bg-primary-light px-3.5 py-3 text-auxiliary text-primary-dark">
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        className="mt-0.5 size-4 shrink-0 text-primary"
      >
        <circle cx="10" cy="10" r="8" />
        <path d="M7.75 7.25a2.25 2.25 0 0 1 4.5 0c0 1.75-2.25 2.25-2.25 4m0 2.5h.01" />
      </svg>
      <p className="min-w-0 flex-1">AI 的结论不一定对。看到不对的地方，点卡片右下角可以让它重新核查，核错了它会当场撤回。</p>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 self-center rounded-control border border-primary/30 px-2 py-1 font-semibold hover:border-primary hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        知道了
      </button>
    </div>
  );
}
