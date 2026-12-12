'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import ImageViewer from '@/components/doc/ImageViewer';
import PdfViewer, { type PdfViewerHandle } from '@/components/doc/PdfViewer';
import ReviewDebugControls from '@/components/doc/ReviewDebugControls';
import AuditDrawer from '@/components/log/AuditDrawer';
import RiskList, { type RiskListHandle } from '@/components/panel/RiskList';
import { useContractReview } from '@/components/panel/useContractReview';
import { getReviewDecision } from '@/lib/challenge';
import { getPhotoLocation } from '@/lib/ocr/locate';
import { emptyReview, useReviewStore } from '@/lib/store/review';
import { readReviewSnapshot } from '@/lib/store/review-cache';
import { getActiveReviewId, isReviewId, readReviewDocument, rebuildDocIndex, rememberReviewFile } from '@/lib/store/review-document';
import type { PhotoLocation, ReviewFile, RiskItem } from '@/lib/types';

type QuoteRange = NonNullable<RiskItem['quoteRange']>;
type Selection = ({ range: QuoteRange } | PhotoLocation) & { riskId: string | null };
const defaultExtractScale = 1;
const highlightDuration = 1_200;
const challengeHintKey = 'seen-challenge-hint';
const reviewTabs = [
  { id: 'results', label: '审查结论' },
  { id: 'document', label: '合同原文' },
] as const;
type ReviewTab = (typeof reviewTabs)[number]['id'];

function subscribeToViewportWidth(onResize: () => void) {
  window.addEventListener('resize', onResize);
  return () => window.removeEventListener('resize', onResize);
}

const getViewportWidth = () => window.innerWidth;
const getServerViewportWidth = () => null;

export default function ReviewPage() {
  return (
    <Suspense fallback={<ReviewLoading />}>
      <ReviewRoute />
    </Suspense>
  );
}

function ReviewLoading() {
  return <main className="mx-auto max-w-7xl px-4 pt-4 sm:px-5"><p role="status" className="text-risk-info">正在读取文档…</p></main>;
}

function ReviewRoute() {
  const requestedId = useSearchParams().get('id');
  return <ReviewEntry key={requestedId ?? undefined} requestedId={requestedId} />;
}

function ReviewEntry({ requestedId }: { requestedId: string | null }) {
  const [entry, setEntry] = useState<{ id: string; file: ReviewFile; extractScale: number } | null>();

  useEffect(() => {
    let alive = true;

    async function hydrateReview() {
      const current = useReviewStore.getState();
      const id = requestedId ?? getActiveReviewId() ?? current.reviewId;
      if (!id || !isReviewId(id)) {
        setEntry(null);
        return;
      }

      const cached = readReviewSnapshot(id);
      const liveFile = !cached && current.reviewId === id && current.phase !== 'complete' ? current.file : null;
      const stored = liveFile ? null : await readReviewDocument(id, { draft: !cached });
      if (!alive) return;

      const file = stored ?? liveFile;
      if (!file) {
        setEntry(null);
        return;
      }

      const snapshot = cached?.fileName === file.fileName && cached.fileSize === file.fileBuffer.byteLength ? cached : null;
      const blocks = snapshot?.blocks ?? stored?.imageBlocks;
      const docIndex = stored && blocks ? rebuildDocIndex(stored, blocks) : liveFile ? current.docIndex : null;
      const photoFile = file.image ? file : null;
      useReviewStore.setState({
        ...emptyReview,
        reviewId: id,
        file,
        sourceMode: photoFile ? 'image' : 'pdf',
        docIndex,
        ...(snapshot && {
          phase: 'complete',
          restored: true,
          plan: snapshot.plan,
          risks: photoFile && docIndex ? snapshot.risks.map((risk) => ({
            ...risk,
            ...getPhotoLocation(photoFile, docIndex.blocks, risk.quoteRange),
          })) : snapshot.risks,
          auditLog: snapshot.auditLog,
        }),
      });
      rememberReviewFile(id);
      setEntry({ id, file, extractScale: snapshot?.pdfScale ?? defaultExtractScale });
    }

    void hydrateReview();
    return () => { alive = false; };
  }, [requestedId]);

  if (entry === undefined) return <ReviewLoading />;
  if (entry) return <ReviewWorkspace key={entry.id} {...entry} />;

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8">
      <section className="w-full max-w-[640px] rounded-surface border border-border bg-surface p-6 text-center">
        <h1 className="text-heading-lg font-semibold text-primary-dark">{requestedId === null ? '请先上传文件' : '无法恢复这次审查'}</h1>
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

function ReviewWorkspace({ id, file, extractScale }: { id: string; file: ReviewFile; extractScale: number }) {
  const { fileBuffer, fileName } = file;
  const failedPhotoPages = file.image?.failedPages;
  const debugEnabled = useSearchParams().get('debug') === '1';
  const doc = useReviewStore((state) => state.docIndex);
  const sourceMode = useReviewStore((state) => state.sourceMode);
  const restored = useReviewStore((state) => state.restored);
  const viewerRef = useRef<PdfViewerHandle>(null);
  const riskListRef = useRef<RiskListHandle>(null);
  const resultsTabRef = useRef<HTMLButtonElement>(null);
  const returnButtonRef = useRef<HTMLButtonElement>(null);
  const manualHighlight = useRef(false);
  const previewTimers = useRef(new Map<string, number>());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [previews, setPreviews] = useState<{ id: string; range: QuoteRange }[]>([]);
  const [showBlocks, setShowBlocks] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<ReviewTab>('results');
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, getViewportWidth, getServerViewportWidth);
  const mobileLayout = viewportWidth !== null && viewportWidth <= 900;
  const { phase, dimensions, risks, planError, historyError, start, submitChallenge } = useContractReview(id, file, extractScale, previewRisk);
  const busy = phase === 'planning' || phase === 'reviewing';
  const checkingRisk = risks.some(({ status }) => status === 'challenged');
  const reparsing = restored && !doc && !extractError && !file.image;
  const activeRiskId = selection?.riskId ?? null;
  const activeRange = selection && 'range' in selection && (debugEnabled || activeRiskId !== null) ? selection.range : null;
  const photoLocation = selection && 'approxPage' in selection ? selection : undefined;
  const documentVisible = !mobileLayout || activeTab === 'document';
  const resultsVisible = !mobileLayout || activeTab === 'results';

  useEffect(() => {
    if (debugEnabled) return;
    setShowBlocks(false);
    if (selection?.riskId === null) {
      manualHighlight.current = false;
      setSelection(null);
    }
  }, [debugEnabled, selection]);

  useEffect(() => {
    if (file.image || useReviewStore.getState().docIndex) return;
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

  useLayoutEffect(() => {
    if (mobileLayout && selection?.riskId) returnButtonRef.current?.focus({ preventScroll: true });
  }, [mobileLayout, selection]);

  function previewRisk({ id, quoteRange }: RiskItem) {
    if (sourceMode === 'image' || !quoteRange || manualHighlight.current) return;

    const timers = previewTimers.current;
    if (timers.size === 0) {
      const firstBlock = doc?.blocks.find((block) => block.charStart < quoteRange.end && block.charEnd > quoteRange.start);
      if (firstBlock) viewerRef.current?.scrollToBlock(firstBlock.id);
    }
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
    const target = file.image
      ? getPhotoLocation(file, doc?.blocks ?? [], range)
      : range ? { range: { ...range } } : undefined;
    setSelection(target ? { ...target, riskId } : null);
    if (target && mobileLayout) setActiveTab('document');
  }

  function locateRisk({ quoteRange, id, approxPage, approxPercent }: RiskItem) {
    if (sourceMode === 'pdf') {
      if (quoteRange) selectRange(quoteRange, id);
    } else if (approxPage !== undefined && approxPercent !== undefined) {
      setSelection({ approxPage, approxPercent, riskId: id });
      if (mobileLayout) setActiveTab('document');
    }
  }

  function returnToResults() {
    setActiveTab('results');
    resultsTabRef.current?.focus({ preventScroll: true });
  }

  const textError = file.image
    ? (!doc ? '无法读取照片识别结果，请重新拍照上传。' : '')
    : extractError || (doc && !doc.fullText.trim() ? 'PDF 中没有可审查的文字。' : '');
  const viewerProps = {
    blocks: doc?.blocks ?? [],
    activeRange,
    previewRanges: previews.map(({ range }) => range),
    visible: documentVisible,
    className: 'max-h-[var(--review-pane-height)] rounded-surface bg-risk-info-bg/50 mobile:min-h-0 mobile:max-h-none mobile:flex-1 mobile:rounded-[0px]',
    debug: debugEnabled && showBlocks,
  };
  const currentRisks = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const failedDimensions = dimensions.filter(({ error }) => !!error).map(({ name }) => name);
  const coverageIncomplete = phase === 'complete' && (failedDimensions.length > 0
    || dimensions.some(({ missingKeywords }) => !!missingKeywords?.length));
  const paneHeight = restored
    ? '[--review-pane-height:max(22rem,calc(100dvh-10.75rem))]'
    : '[--review-pane-height:max(22rem,calc(100dvh-6.5rem))]';
  const summary = phase === 'complete' && (
    <p role="status" className="flex shrink-0 flex-wrap gap-x-1.5 text-auxiliary font-semibold tabular-nums mobile:text-[15px] mobile:font-medium mobile:leading-6">
      <span className="text-risk-high"><strong className="font-bold">{currentRisks.filter(({ level }) => level === 'high').length}</strong> 条高危</span>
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
      className={`rounded-control bg-primary px-3.5 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark ${
        phase === 'complete' ? 'mobile:bg-transparent mobile:px-2 mobile:text-primary mobile:underline mobile:underline-offset-4 mobile:hover:bg-transparent mobile:disabled:bg-transparent mobile:disabled:text-risk-info' : ''
      }`}
    >
      {busy ? '审查中…' : phase === 'complete' ? '重新审查' : '开始审查'}
    </button>
  );

  return (
    <main className={`mx-auto w-full max-w-7xl px-4 pb-5 pt-4 sm:px-5 mobile:relative mobile:flex mobile:h-screen mobile:flex-col mobile:overflow-clip mobile:pb-[calc(var(--audit-bar-height)+0.5rem)] mobile:pl-[max(0.75rem,env(safe-area-inset-left))] mobile:pr-[max(0.75rem,env(safe-area-inset-right))] mobile:pt-[max(0.5rem,env(safe-area-inset-top))] mobile:[--audit-bar-height:calc(44px+env(safe-area-inset-bottom))] mobile:supports-[height:100dvh]:h-dvh ${paneHeight}`}>
      <header className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-3 mobile:mb-2 mobile:shrink-0 mobile:gap-x-2 mobile:pb-2">
        <h1 title={fileName} className="min-w-0 flex-1 basis-40 truncate text-heading-sm font-semibold text-primary-dark">
          {fileName}
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {summary && <div className="mobile:hidden">{summary}</div>}
          {reviewButton}
          {phase === 'complete' && (
            <Link
              href="/"
              className="inline-flex shrink-0 items-center rounded-control border border-primary px-3.5 py-2 font-semibold text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              审查另一份
            </Link>
          )}
        </div>
      </header>
      {!!failedPhotoPages?.length && (
        <p role="alert" className="mb-3 shrink-0 rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium mobile:mb-2">
          第 {failedPhotoPages.join('、')} 页识别失败
        </p>
      )}
      {historyError && <p role="alert" className="mb-3 shrink-0 rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium">{historyError}</p>}
      {restored && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-primary/20 bg-primary-light px-3.5 py-2 text-primary-dark mobile:mb-2 mobile:shrink-0">
          <p role="status" className="font-medium">已恢复审查结果</p>
        </div>
      )}
      {debugEnabled && (
        <ReviewDebugControls doc={doc} showBlocks={showBlocks} onShowBlocksChange={setShowBlocks} onRange={selectRange} />
      )}
      {reparsing ? (
        <p role="status" className="rounded-surface border border-border bg-surface px-4 py-4 text-risk-info">正在重新解析文档…</p>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="审查视图"
            onKeyDown={(event) => {
              const { key } = event;
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
              event.preventDefault();
              const next = key === 'Home' || (key !== 'End' && activeTab === 'document') ? 'results' : 'document';
              setActiveTab(next);
              document.getElementById(`review-tab-${next}`)?.focus({ preventScroll: true });
            }}
            className="hidden h-11 shrink-0 grid-cols-2 rounded-t-surface border-x border-t border-border bg-surface mobile:grid"
          >
            {reviewTabs.map(({ id, label }) => {
              const selected = activeTab === id;
              return (
                <button
                  key={id}
                  ref={id === 'results' ? resultsTabRef : undefined}
                  id={`review-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-controls={`review-panel-${id}`}
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(id)}
                  className={`border-b-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    selected ? 'border-primary text-primary-dark' : 'border-transparent text-risk-info'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_26rem] items-start gap-3 mobile:min-h-0 mobile:flex-1 mobile:grid-cols-1 mobile:grid-rows-1 mobile:items-stretch mobile:gap-0">
            <div
              id="review-panel-document"
              role={mobileLayout ? 'tabpanel' : undefined}
              aria-labelledby={mobileLayout ? 'review-tab-document' : undefined}
              aria-hidden={!documentVisible || undefined}
              className={`min-w-0 mobile:col-start-1 mobile:row-start-1 mobile:flex mobile:min-h-0 mobile:flex-col mobile:overflow-hidden mobile:rounded-b-surface mobile:border mobile:border-border mobile:bg-surface ${
                documentVisible ? '' : 'mobile:invisible mobile:pointer-events-none mobile:opacity-0'
              }`}
            >
              {activeRiskId !== null && (
                <button
                  ref={returnButtonRef}
                  type="button"
                  onClick={returnToResults}
                  className="hidden h-11 w-full shrink-0 items-center gap-2 border-b border-border px-3 text-left font-semibold text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary mobile:flex"
                >
                  <span aria-hidden="true">←</span> 返回结论
                </button>
              )}
              {file.image ? (
                <ImageViewer
                  file={file}
                  location={photoLocation}
                  visible={documentVisible}
                  className={viewerProps.className}
                  debugBlocks={viewerProps.debug ? viewerProps.blocks : undefined}
                />
              ) : (
                <PdfViewer
                  ref={viewerRef}
                  fileBuffer={fileBuffer}
                  extractScale={extractScale}
                  viewportWidth={viewportWidth}
                  {...viewerProps}
                />
              )}
            </div>
            <aside
              id="review-panel-results"
              role={mobileLayout ? 'tabpanel' : undefined}
              aria-labelledby={mobileLayout ? 'review-tab-results' : undefined}
              aria-label={mobileLayout ? undefined : '合同审查'}
              aria-hidden={!resultsVisible || undefined}
              tabIndex={mobileLayout && resultsVisible ? 0 : undefined}
              className={`flex h-[var(--review-pane-height)] min-w-0 flex-col overflow-hidden rounded-surface border border-border bg-surface mobile:col-start-1 mobile:row-start-1 mobile:h-auto mobile:min-h-0 mobile:rounded-t-[0px] ${
                resultsVisible ? '' : 'mobile:invisible mobile:pointer-events-none mobile:opacity-0'
              }`}
            >
              {summary && <div className="hidden shrink-0 border-b border-border px-3 py-2.5 mobile:block">{summary}</div>}
              {coverageIncomplete && (
                <p role="alert" className="border-b border-border bg-risk-medium-bg px-4 py-2 text-auxiliary text-risk-medium">
                  {failedDimensions.length > 0
                    ? `${failedDimensions.join('、')}未完成审查。可重新审查。`
                    : '审查未完成，仍有必查条款未覆盖。'}
                </p>
              )}
              <div className={`flex items-baseline justify-between gap-3 px-4 pb-2 pt-3.5 mobile:pt-2 ${summary ? 'mobile:sr-only' : ''}`}>
                <h2 className="text-heading-sm font-semibold text-primary-dark">审查结论</h2>
                {risks.length > 0 && <span className="text-auxiliary tabular-nums text-ink3">{risks.length} 条</span>}
              </div>
              {textError || planError ? (
                <p role="alert" className="break-words px-4 pb-4 text-risk-high">{textError || planError}</p>
              ) : dimensions.length > 0 ? (
                <RiskList
                  ref={riskListRef}
                  dimensions={dimensions}
                  risks={risks}
                  activeId={activeRiskId}
                  auditExpanded={auditExpanded}
                  mobileLayout={mobileLayout}
                  afterFindings={phase === 'complete' && risks.length > 0 ? <ChallengeHint /> : null}
                  onLocate={locateRisk}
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
            mobileLayout={mobileLayout}
            onToggle={() => setAuditExpanded((current) => !current)}
            onLocateRisk={(riskId) => {
              if (mobileLayout) {
                setAuditExpanded(false);
                setActiveTab('results');
              }
              riskListRef.current?.locateRisk(riskId);
            }}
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
