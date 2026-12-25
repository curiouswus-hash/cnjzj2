'use client';

import Link from 'next/link';
import type { PDFWorker } from 'pdfjs-dist';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import ImageViewer from '@/components/doc/ImageViewer';
import PdfViewer, { type PdfViewerHandle } from '@/components/doc/PdfViewer';
import ReviewDebugControls from '@/components/doc/ReviewDebugControls';
import AuditDrawer from '@/components/log/AuditDrawer';
import LegalScopeNote from '@/components/legal/LegalScopeNote';
import BaselinePanel, { type BaselineSource } from '@/components/panel/BaselinePanel';
import LeaseLedgerPanel, { type LedgerValues } from '@/components/panel/LeaseLedgerPanel';
import ExportReportDialog from '@/components/panel/ExportReportDialog';
import PrivacyShieldDialog from '@/components/panel/PrivacyShieldDialog';
import RereviewDialog from '@/components/panel/RereviewDialog';
import RiskList, { type RiskListHandle } from '@/components/panel/RiskList';
import SigningCoach from '@/components/panel/SigningCoach';
import { useContractReview } from '@/components/panel/useContractReview';
import { detectContractTypeDetailed, laborScopeMessage } from '@/lib/agent/plan-rules';
import { getContractFeatures } from '@/lib/features';
import { compareWithTemplate } from '@/lib/version/compare';
import { getReviewDecision } from '@/lib/challenge';
import { formatCoachFinishMessage } from '@/lib/coach/rebuttals';
import { formatIssuesNote, isCurrentHighRisk, isPendingHigh } from '@/lib/review-summary';
import type { BaselineResult } from '@/lib/baseline/types';
import { focusQuoteRange, getPhotoLocation, markUnlocatablePhotoHigh, riskPhotoFields, savedPhotoLocation } from '@/lib/ocr/locate';
import { maxScannedPdfPages, recognizeScannedPdf, type ScanProgress } from '@/lib/ocr/scanned-pdf';
import { applyMapping, totalRedactions, type RedactionResult } from '@/lib/privacy/redact';
import { clearRedaction, getRedaction, setShieldEnabled } from '@/lib/privacy/session';
import { checkContractSafety } from '@/lib/safety/scam-check';
import { checkContractCompleteness } from '@/lib/completeness';
import { emptyReview, useReviewStore } from '@/lib/store/review';
import { readReviewSnapshot, writeReviewSnapshot } from '@/lib/store/review-cache';
import {
  createReviewId, getActiveReviewId, isReviewId, readReviewDocument, rebuildDocIndex,
  rememberReviewFile, removeReviewPhotoDraft, storeReviewPhotoDraft,
} from '@/lib/store/review-document';
import type { ContractType, PhotoLocation, ReviewFile, ReviewMode, RiskItem, TextBlock } from '@/lib/types';

type QuoteRange = NonNullable<RiskItem['quoteRange']>;
type Selection = ({ range: QuoteRange } | PhotoLocation) & {
  riskId: string | null; source?: 'risk' | 'baseline' | 'ledger' | 'safety'; textRange?: QuoteRange | null;
};
const defaultExtractScale = 1;
const highlightDuration = 1_200;
const challengeHintKey = 'seen-challenge-hint';
const typeLabels = { tripartite: '三方协议', internship: '实习协议', lease: '租房合同' } satisfies Record<ContractType, string>;
const confidenceLabels = { high: '高', medium: '中', low: '低', none: '无' };
const idleHints = {
  lease: '审查后可打开时间轴账本，试算首月和逾期费用。',
  tripartite: '审查后可对照示范文本，看多了、改了、少了什么。',
  internship: '审查后可上传学校或单位模板对照。',
};
const typeAction = 'h-7 text-[12.5px] leading-none rounded-control px-2 font-semibold text-primary hover:bg-primary-light aria-pressed:bg-primary-light aria-pressed:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';
const reviewTabs = [
  { id: 'results', label: '审查结论' },
  { id: 'baseline', label: '示范文本比对' },
  { id: 'ledger', label: '时间轴账本' },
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
  return <main className="mx-auto max-w-[1400px] px-4 pt-3 sm:px-5"><p role="status" className="text-risk-info">正在读取文档…</p></main>;
}

type ReviewOptions = { autostart: boolean; initialMode: ReviewMode };

function ReviewRoute() {
  const params = useSearchParams();
  const requestedId = params.get('id');
  return (
    <ReviewEntry
      key={requestedId ?? undefined}
      requestedId={requestedId}
      autostart={params.get('autostart') === '1'}
      initialMode={params.get('mode') === 'fast' ? 'fast' : 'deep'}
    />
  );
}

function ReviewEntry({ requestedId, ...options }: ReviewOptions & { requestedId: string | null }) {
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
      const mapping = snapshot && docIndex ? getRedaction(id, docIndex.fullText)?.mapping : undefined;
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
          risks: photoFile && docIndex ? snapshot.risks.map((risk) => markUnlocatablePhotoHigh({
            ...risk,
            ...riskPhotoFields(getPhotoLocation(photoFile, docIndex.blocks, focusQuoteRange(risk.quote, risk.quoteRange))),
          }, true)) : snapshot.risks,
          auditLog: mapping ? snapshot.auditLog.map((entry) => ({
            ...entry, message: applyMapping(entry.message, mapping),
          })) : snapshot.auditLog,
        }),
      });
      rememberReviewFile(id);
      setEntry({ id, file, extractScale: snapshot?.pdfScale ?? defaultExtractScale });
    }

    void hydrateReview();
    return () => { alive = false; };
  }, [requestedId]);

  if (entry === undefined) return <ReviewLoading />;
  if (entry) return <ReviewWorkspace key={entry.id} {...entry} {...options} />;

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

function HintClose({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button data-compact type="button" aria-label={label} onClick={onClick}
      className="ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-control text-xl leading-none hover:bg-surface/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
      <span aria-hidden="true">×</span>
    </button>
  );
}

function ReviewWorkspace({ id, file, extractScale, autostart, initialMode }: ReviewOptions & {
  id: string; file: ReviewFile; extractScale: number;
}) {
  const { fileBuffer, fileName } = file;
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  useEffect(() => { router.prefetch('/'); }, [router]);
  const failedPhotoPages = file.image?.failedPages ?? [];
  const debugEnabled = useSearchParams().get('debug') === '1';
  const doc = useReviewStore((state) => state.docIndex);
  const sourceMode = useReviewStore((state) => state.sourceMode);
  const restored = useReviewStore((state) => state.restored);
  const [restoreDismissed, setRestoreDismissed] = useState(false);
  const hintKey = `review-hints:${id}:`;
  const [dismissedHints, setDismissedHints] = useState<Record<string, boolean>>(() => {
    try {
      return Object.fromEntries(['truncated', 'failed', 'issues', 'amount'].map(key =>
        [key, sessionStorage.getItem(hintKey + key) === '1']));
    } catch {
      return {};
    }
  });
  function dismissHint(key: string) {
    setDismissedHints(current => ({ ...current, [key]: true }));
    try {
      sessionStorage.setItem(hintKey + key, '1');
    } catch {
      // 浏览器禁用存储时，关闭状态只在当前页面生效。
    }
  }
  const viewerRef = useRef<PdfViewerHandle>(null);
  const riskListRef = useRef<RiskListHandle>(null);
  const [negotiationRequestId, setNegotiationRequestId] = useState<string | null>(null);
  const resultsTabRef = useRef<HTMLButtonElement>(null);
  const returnButtonRef = useRef<HTMLButtonElement>(null);
  const manualHighlight = useRef(false);
  const previewTimers = useRef(new Map<string, number>());
  const [focusPhoto, setFocusPhoto] = useState<{ page: number; nonce: number } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [previews, setPreviews] = useState<{ id: string; range: QuoteRange }[]>([]);
  const [showBlocks, setShowBlocks] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanStartedAt, setScanStartedAt] = useState(0);
  const [scanElapsed, setScanElapsed] = useState(0);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [scanError, setScanError] = useState('');
  const scanController = useRef<AbortController | null>(null);
  const [reviewMode, setReviewMode] = useState<ReviewMode>(initialMode);
  const autoStartedRef = useRef(false);
  const [slowReview, setSlowReview] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [privacyShield, setPrivacyShield] = useState(true);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);
  const [redaction, setRedaction] = useState<RedactionResult | null>(null);
  const [activeTab, setActiveTab] = useState<ReviewTab>('results');
  const [issuesExpanded, setIssuesExpanded] = useState(false);
  const hideWhileReading = activeTab === 'document' ? 'mobile:hidden' : '';
  const [panelView, setPanelView] = useState<'review' | 'baseline' | 'ledger'>('review');
  const [ledgerValues, setLedgerValues] = useState<LedgerValues>();
  const [baselineData, setBaselineData] = useState<BaselineResult | null>(null);
  const [baselineLoading, setBaselineLoading] = useState(false);
  const [baselineError, setBaselineError] = useState('');
  const [baselineAttempt, setBaselineAttempt] = useState(0);
  const contractType = useReviewStore((state) => state.plan?.contractType);
  const detection = useMemo(() => doc
    ? detectContractTypeDetailed(doc.fullText, file.image?.sourceFileName ?? doc.fileName)
    : null, [doc, file.image?.sourceFileName]);
  const [typeOverride, setTypeOverride] = useState<ContractType | null>(() => {
    const { plan } = useReviewStore.getState();
    return plan?.manualType ? plan.contractType : null;
  });
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [pendingType, setPendingType] = useState<ContractType | null>(null);
  const [rereviewOpen, setRereviewOpen] = useState(false);
  const typeButtonRef = useRef<HTMLButtonElement>(null);
  const displayedType = typeOverride ?? contractType ?? detection?.type;
  const laborDetected = !typeOverride && detection?.outOfScope === 'labor';
  const [baselineSource, setBaselineSource] = useState<BaselineSource>(contractType === 'tripartite' ? 'builtin' : 'none');
  const [customBaseline, setCustomBaseline] = useState<BaselineResult | null>(null);
  const [customTemplateBlocks, setCustomTemplateBlocks] = useState<TextBlock[]>([]);
  const [customTemplateName, setCustomTemplateName] = useState('');
  const [customTemplateError, setCustomTemplateError] = useState('');
  const [customTemplateLoading, setCustomTemplateLoading] = useState(false);
  const [templateTruncated, setTemplateTruncated] = useState(false);
  const templateRequest = useRef(0);
  const extractionWorker = useRef<Promise<PDFWorker | null> | null>(null);
  const selectedBaseline = baselineSource === 'custom' ? customBaseline : baselineSource === 'builtin' ? baselineData : null;
  const safety = useMemo(() => doc && contractType ? checkContractSafety(doc.fullText, contractType) : undefined, [doc, contractType]);
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, getViewportWidth, getServerViewportWidth);
  const mobileLayout = viewportWidth !== null && viewportWidth <= 900;
  const { phase, dimensions, risks, planError, historyError, setHistoryError, start, submitChallenge } = useContractReview(id, file, extractScale, previewRisk);
  const canExport = phase === 'complete' && !!doc;
  const baselineEnabled = phase === 'complete' && !!doc;
  const showBaseline = baselineEnabled && panelView === 'baseline';
  const ledgerEnabled = contractType === 'lease' && phase === 'complete' && !!doc;
  const showLedger = ledgerEnabled && panelView === 'ledger';
  const tabs = reviewTabs.filter(({ id }) => (id !== 'baseline' || baselineEnabled) && (id !== 'ledger' || ledgerEnabled));
  const busy = phase === 'planning' || phase === 'reviewing';
  const checkingRisk = risks.some(({ status }) => status === 'challenged');
  const reparsing = restored && !doc && !extractError && !file.image;
  const activeRiskId = selection?.riskId ?? null;
  const amountConflicts = file.image?.amountConflicts ?? [];
  const activeRisk = activeRiskId ? risks.find(risk => risk.id === activeRiskId) : undefined;
  const activeFocus = useMemo(() => file.image && activeRisk
    ? focusQuoteRange(activeRisk.quote, activeRisk.quoteRange) : null, [file.image, activeRisk]);
  const hasLocation = activeRiskId !== null || selection?.source === 'baseline' || selection?.source === 'ledger' || selection?.source === 'safety';
  const activeRange = selection && 'range' in selection && (debugEnabled || hasLocation) ? selection.range : null;
  const photoLocation = selection && 'approxPage' in selection ? selection : undefined;
  const documentVisible = !mobileLayout || activeTab === 'document';
  const resultsVisible = !mobileLayout || activeTab === 'results' || activeTab === 'baseline' || activeTab === 'ledger';

  // Reuse the review's extraction worker so choosing a template also works offline.
  useEffect(() => {
    const controller = new AbortController();
    extractionWorker.current = Promise.all([import('@/lib/pdf/load'), import('@/lib/pdf/extract')])
      .then(([{ createPdfWorker }]) => createPdfWorker(controller.signal))
      .catch(() => null);
    return () => {
      templateRequest.current++;
      extractionWorker.current = null;
      controller.abort();
    };
  }, []);

  useEffect(() => () => clearRedaction(id), [id]);
  useEffect(() => () => {
    scanController.current?.abort();
    scanController.current = null;
  }, []);
  useEffect(() => {
    setShieldEnabled(id, privacyShield);
    setRedaction(privacyShield && doc ? getRedaction(id, doc.fullText) : null);
  }, [id, doc, privacyShield]);

  useEffect(() => {
    setBaselineData(null);
    setBaselineAttempt(0);
    setBaselineError('');
    setBaselineLoading(false);
  }, [doc]);

  useEffect(() => {
    setBaselineSource(contractType === 'tripartite' ? 'builtin' : 'none');
    setBaselineAttempt(0);
    setBaselineError('');
    setBaselineLoading(false);
    // A new review briefly clears the plan before the contract type is known.
    if (contractType && contractType !== 'tripartite') setBaselineData(null);
  }, [contractType]);

  useEffect(() => {
    // This endpoint needs unmasked offsets. Only send the original on first use.
    if (!baselineEnabled || !doc || baselineSource !== 'builtin' || contractType !== 'tripartite' || !baselineAttempt || baselineData) return;
    setBaselineError('');
    const controller = new AbortController();
    const { signal } = controller;
    setBaselineLoading(true);
    void fetch('/api/baseline', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullText: doc.fullText, contractType }), signal,
    }).then(async (response) => {
      const result = await response.json();
      if (signal.aborted) return;
      if (response.ok && result.ok && result.data) {
        setBaselineLoading(false);
        setBaselineData(result.data);
      } else setBaselineError(response.status === 404 ? '暂不支持该合同类型的示范文本比对。' : '示范文本比对失败，请重试。');
    }).catch(() => {
      if (!signal.aborted) setBaselineError('无法获取示范文本比对结果，请重试。');
    }).finally(() => {
      if (!signal.aborted) setBaselineLoading(false);
    });
    return () => controller.abort();
  }, [baselineEnabled, contractType, doc, baselineAttempt, baselineSource, baselineData]);

  useEffect(() => {
    setSlowReview(false);
    if (!busy || reviewMode !== 'deep') return;
    const timer = window.setTimeout(() => setSlowReview(true), 45_000);
    return () => window.clearTimeout(timer);
  }, [busy, phase, reviewMode]);

  useEffect(() => {
    if (debugEnabled) return;
    setShowBlocks(false);
    if (selection && !hasLocation) {
      manualHighlight.current = false;
      setSelection(null);
    }
  }, [debugEnabled, selection, hasLocation]);

  useEffect(() => {
    if (file.image || useReviewStore.getState().docIndex) return;
    let alive = true;
    setExtractError('');

    void Promise.all([import('@/lib/pdf/extract'), extractionWorker.current])
      .then(([{ extractDocIndex }, worker]) => {
        if (!alive) return;
        return extractDocIndex(fileBuffer, { scale: extractScale, fileName, worker: worker ?? undefined });
      })
      .then((docIndex) => {
        if (alive && docIndex && useReviewStore.getState().file === file) useReviewStore.setState({ docIndex });
      })
      .catch((error) => {
        if (!alive) return;
        const encrypted = /password/i.test(error?.name) || /password/i.test(error?.message ?? error);
        setExtractError(encrypted
          ? '该 PDF 已加密，请先解除密码后重新上传。'
          : '无法读取这个 PDF，文件可能已损坏，请重新导出后再上传。');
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
    if (mobileLayout && hasLocation) returnButtonRef.current?.focus({ preventScroll: true });
  }, [mobileLayout, selection, hasLocation]);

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

  function selectRange(range: RiskItem['quoteRange'], riskId: string | null = null, source: Selection['source'] = 'risk') {
    manualHighlight.current = range !== null;
    previewTimers.current.forEach((timer) => window.clearTimeout(timer));
    previewTimers.current.clear();
    setPreviews([]);
    setFocusPhoto(null);
    const location = file.image ? getPhotoLocation(file, doc?.blocks ?? [], range) : undefined;
    const target = file.image
      ? location && range ? { ...location, textRange: { ...range } } : undefined
      : range ? { range: { ...range } } : undefined;
    setSelection(target ? { ...target, riskId, source } : null);
    if (target && mobileLayout) setActiveTab('document');
  }

  function locateRisk(risk: RiskItem) {
    const { quote, quoteRange, id } = risk;
    if (sourceMode === 'pdf') {
      if (quoteRange) selectRange(quoteRange, id);
      return;
    }
    const location = (file.image && getPhotoLocation(file, doc?.blocks ?? [], focusQuoteRange(quote, quoteRange))) ?? savedPhotoLocation(risk);
    if (location) {
      setFocusPhoto(null);
      setSelection({ ...location, riskId: id, textRange: quoteRange ?? null });
      if (mobileLayout) setActiveTab('document');
    }
  }

  const switchTab = useCallback((tab: ReviewTab) => {
    setActiveTab(tab);
    if (tab === 'baseline' && baselineSource === 'builtin') setBaselineAttempt((attempt) => attempt || 1);
    if (tab !== 'document') setPanelView(tab === 'results' ? 'review' : tab);
  }, [baselineSource]);

  const reviewQuery = `?from=review&reviewId=${encodeURIComponent(id)}`;
  const features = useMemo(() => contractType && phase === 'complete'
    ? getContractFeatures(contractType).map(feature => ({
      ...feature,
      onClick: feature.id === 'baseline' ? () => switchTab('baseline')
        : feature.id === 'ledger' ? () => switchTab('ledger') : undefined,
      href: feature.id === 'compare' ? '/compare' + reviewQuery : feature.id === 'promise' ? '/promise-check' + reviewQuery : undefined,
    })) : [], [contractType, phase, switchTab, reviewQuery]);

  function selectSource(source: BaselineSource) {
    if (source === baselineSource) return;
    templateRequest.current++;
    setCustomTemplateLoading(false);
    setBaselineSource(source);
    if (source === 'builtin') setBaselineAttempt(n => n || 1);
    else setBaselineLoading(false);
    if (selection?.source === 'baseline') selectRange(null);
  }

  async function handleTemplateFile(file: File) {
    if (!doc || !contractType) return;
    const request = ++templateRequest.current;
    setBaselineSource('custom');
    setCustomTemplateLoading(true);
    setCustomTemplateError('');
    setCustomBaseline(null);
    setCustomTemplateBlocks([]);
    setCustomTemplateName(file.name);
    setTemplateTruncated(false);
    if (selection?.source === 'baseline') selectRange(null);
    try {
      const { extractDocIndex } = await import('@/lib/pdf/extract');
      const worker = await extractionWorker.current;
      if (request !== templateRequest.current) return;
      if (!worker) {
        setCustomTemplateError('本机 PDF 解析工具加载失败，请刷新页面后重试。');
        return;
      }
      const templateDoc = await extractDocIndex(await file.arrayBuffer(), {
        scale: 1, fileName: file.name, worker, offline: true,
      });
      if (request !== templateRequest.current) return;
      setTemplateTruncated(!!templateDoc.truncated);
      if (!templateDoc.fullText.trim()) {
        setCustomTemplateError('这份 PDF 没有文字层，请先到审查页识别扫描件，或换一份文字版 PDF。');
        return;
      }
      const result = compareWithTemplate(doc.fullText, templateDoc.fullText, file.name, contractType);
      setCustomTemplateBlocks(templateDoc.blocks);
      setCustomBaseline(result);
    } catch (error) {
      if (request !== templateRequest.current) return;
      const encrypted = error instanceof Error && /password/i.test(error.name + error.message);
      setCustomTemplateError(error instanceof Error && /^(模板|合同)未识别到条款结构/.test(error.message)
        ? error.message : encrypted ? '这份 PDF 已加密，请先解除密码保护。' : '无法读取这份 PDF，文件可能已损坏，请重新选择。');
    } finally {
      if (request === templateRequest.current) setCustomTemplateLoading(false);
    }
  }

  function returnToResults() {
    const source = selection?.source;
    const tab: ReviewTab = source === 'baseline' ? 'baseline' : source === 'ledger' ? 'ledger' : 'results';
    switchTab(tab);
    const focusTarget = tab === 'results' ? resultsTabRef.current : document.getElementById(`review-tab-${tab}`);
    focusTarget?.focus({ preventScroll: true });
  }

  const returnLabel = selection?.source === 'baseline' ? '返回比对' : selection?.source === 'ledger' ? '返回账本' : '返回结论';

  const scanCandidate = !file.image && !!doc && doc.pageCount > 0 && !doc.fullText.trim() && !extractError;
  const scanLimit = Math.min(doc?.pageCount ?? 0, maxScannedPdfPages);
  const low = Math.max(1, Math.round(scanLimit * 2 / 60));
  const high = Math.max(1, Math.round(scanLimit * 4 / 60));
  const mm = String(Math.floor(scanElapsed / 60)).padStart(2, '0');
  const ss = String(scanElapsed % 60).padStart(2, '0');
  useEffect(() => {
    if (!scanning) return;
    const timer = setInterval(() => setScanElapsed(Math.floor((Date.now() - scanStartedAt) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [scanning, scanStartedAt]);

  const scanTruncated = (doc?.totalPages ?? doc?.pageCount ?? 0) > scanLimit;
  const textError = file.image
    ? (!doc ? '无法读取照片识别结果，请重新拍照上传。' : '')
    : extractError || (doc && !doc.pageCount ? '这份 PDF 没有可读取的页面。' : '');

  async function recognizeScan() {
    if (!scanCandidate || scanController.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    scanController.current = controller;
    setScanElapsed(0);
    setScanStartedAt(Date.now());
    setScanning(true);
    setScanProgress({ page: 1, total: scanLimit, stage: 'render' });
    setScanError('');
    try {
      const result = await recognizeScannedPdf(fileBuffer, fileName, { signal, onProgress: setScanProgress });
      signal.throwIfAborted();
      const nextId = createReviewId();
      await storeReviewPhotoDraft(nextId, result.file, result.docIndex);
      if (signal.aborted) void removeReviewPhotoDraft(nextId).catch(() => {});
      signal.throwIfAborted();
      rememberReviewFile(nextId);
      useReviewStore.getState().setPhoto(nextId, result.file, result.docIndex);
      router.push(`/review?id=${nextId}&autostart=1&mode=${reviewMode}`);
    } catch (error) {
      if (!signal.aborted) setScanError(error instanceof Error ? error.message : '扫描件识别失败，请重试。');
    } finally {
      if (scanController.current === controller) {
        scanController.current = null;
        setScanning(false);
        setScanProgress(null);
      }
    }
  }

  useEffect(() => {
    if (!autostart || !doc || scanCandidate || phase !== 'idle' || textError || restored || autoStartedRef.current || laborDetected) return;
    autoStartedRef.current = true;
    void start(doc, reviewMode);
  }, [autostart, doc, scanCandidate, phase, textError, restored, start, reviewMode, laborDetected]);

  const viewerProps = {
    blocks: doc?.blocks ?? [],
    activeRange,
    previewRanges: previews.map(({ range }) => range),
    visible: documentVisible,
    className: 'max-h-[var(--review-pane-height)] rounded-surface bg-risk-info-bg/50 mobile:min-h-0 mobile:max-h-none mobile:flex-1 mobile:rounded-[0px]',
    debug: debugEnabled && showBlocks,
  };
  const currentRisks = risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const highCount = currentRisks.filter(isCurrentHighRisk).length;
  const pendingHighCount = currentRisks.filter(isPendingHigh).length;
  const mediumCount = currentRisks.filter(({ level }) => level === 'medium').length;
  const infoCount = currentRisks.filter(({ level }) => level === 'info').length;
  const failedDimensions = dimensions.filter(({ error }) => !!error).map(({ name }) => name);
  const missingPages = doc
    ? doc.totalPages !== undefined ? Math.max(0, doc.totalPages - doc.pageCount) : failedPhotoPages.length
    : 0;
  const incompleteChecks = failedDimensions.length > 0 || dimensions.some(({ missingKeywords }) => !!missingKeywords?.length);
  const issues = useMemo(() => phase === 'complete' && doc && file.image && contractType
    ? checkContractCompleteness(doc.fullText, doc.blocks, contractType, { pageMetas: file.image.pageMetas }).issues
    : [], [phase, doc, file.image, contractType]);
  const coverageIncomplete = phase === 'complete' && (missingPages > 0 || incompleteChecks || issues.length > 0);
  const issuesMessage = `材料可能不完整：${formatIssuesNote(issues)}。建议补拍或补全后再审查。`;
  const coverage = useMemo(() => doc && phase === 'complete' ? {
    reviewedPages: doc.pageCount, totalPages: doc.pageCount + missingPages, missingPages, incomplete: coverageIncomplete,
    ...(issues.length > 0 && { issues }),
  } : undefined, [doc, phase, missingPages, coverageIncomplete, issues]);
  // The grid fills the space left by the actual header, notices and type controls.
  const paneHeight = 'flex h-dvh flex-col [--review-pane-height:100%] [--desktop-audit:32px] data-[audit-expanded]:[--desktop-audit:200px] pb-[calc(var(--desktop-audit)+0.75rem)]';
  const redactionCount = redaction ? totalRedactions(redaction) : 0;
  const shieldStatus = privacyShield ? (redactionCount > 0 ? `已脱敏 ${redactionCount} 处` : '已开启') : '未开启';
  const summary = phase === 'complete' && (
    <p role="status" className="flex shrink-0 flex-wrap gap-x-1.5 text-auxiliary font-semibold tabular-nums">
      <span className="text-risk-high"><strong className="font-bold">{highCount}</strong> 条高危</span>
      {pendingHighCount > 0 && <span className="text-risk-medium">/ {pendingHighCount} 条高危线索待核验</span>}
      <span aria-hidden="true" className="text-risk-info">/</span>
      <span className="text-risk-medium">{mediumCount} 条提示</span>
      {infoCount > 0 && (
        <>
          <span aria-hidden="true" className="text-risk-info">/</span>
          <span className="text-risk-info">{infoCount} 条说明</span>
        </>
      )}
    </p>
  );
  function closeTypeMenu() {
    setTypeMenuOpen(false);
    setPendingType(null);
    typeButtonRef.current?.focus({ preventScroll: true });
  }

  function finishCoach({ checked, total }: { checked: number; total: number }) {
    const store = useReviewStore.getState();
    if (store.reviewId !== id || store.file !== file || store.phase !== 'complete') return;
    store.pushAudit({ type: 'system', message: formatCoachFinishMessage(checked, total), at: Date.now() });
    const { plan, risks, auditLog, docIndex } = useReviewStore.getState();
    if (!plan || !docIndex) return;
    void writeReviewSnapshot(id, file, docIndex, extractScale, { plan, risks, auditLog }, 'progress').catch(() => {
      if (useReviewStore.getState().plan === plan) setHistoryError('无法将签前核对记录保存到最近审查。');
    });
  }

  function runReview(type?: ContractType) {
    if (!doc || busy || checkingRisk || scanCandidate || textError) return;
    setTypeMenuOpen(false);
    setPendingType(null);
    setTypeOverride(type ?? null);
    setBaselineAttempt(0);
    templateRequest.current++;
    setCustomBaseline(null);
    setCustomTemplateBlocks([]);
    setCustomTemplateName('');
    setCustomTemplateError('');
    setCustomTemplateLoading(false);
    setTemplateTruncated(false);
    switchTab('results');
    selectRange(null);
    void start(doc, reviewMode, type);
  }

  function chooseType(type: ContractType | null) {
    if (busy || checkingRisk) return;
    closeTypeMenu();
    if (!type) {
      setTypeOverride(null);
      if (phase === 'complete' || (phase === 'idle' && (autoStartedRef.current || planError || contractType))) runReview();
    } else if (type !== (typeOverride ?? contractType)) {
      if (phase === 'complete') setPendingType(type);
      else if (phase === 'idle' || planError) runReview(type);
    }
  }

  const reviewLabel = busy ? '审查中…' : phase === 'complete' ? '重新审查' : '开始审查';
  const reviewButton = (
    <button
      type="button" data-compact aria-label={reviewLabel}
      disabled={!doc || scanCandidate || !!textError || busy || checkingRisk || laborDetected}
      title={phase === 'complete' ? '重新审查会重新调用模型，结论数量和措辞可能有变化，请以原文核验为准' : undefined}
      onClick={() => {
        if (phase === 'complete') setRereviewOpen(true);
        else runReview(typeOverride ?? undefined);
      }}
      className={`inline-flex h-8 items-center justify-center whitespace-nowrap rounded-control bg-primary px-3 text-[13px] leading-none font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark ${
        phase === 'complete' ? 'mobile:w-8 mobile:px-0' : 'mobile:px-2.5 mobile:text-[12.5px]'
      }`}
    >
      {mobileLayout && phase === 'complete' ? (
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8m0-6v6h-6" />
          </svg>
        ) : reviewLabel}
    </button>
  );

  return (
    <main data-audit-expanded={auditExpanded || undefined} className={`mx-auto w-full max-w-[1400px] px-4 pt-3 sm:px-5 mobile:relative mobile:flex mobile:h-screen mobile:flex-col mobile:overflow-clip mobile:pb-[calc(var(--audit-bar-height)+0.25rem)] mobile:pl-[max(0.75rem,env(safe-area-inset-left))] mobile:pr-[max(0.75rem,env(safe-area-inset-right))] mobile:pt-[max(0.375rem,env(safe-area-inset-top))] mobile:[--audit-bar-height:calc(34px+env(safe-area-inset-bottom))] mobile:supports-[height:100dvh]:h-dvh ${paneHeight}`}>
      <header className="mb-2 flex shrink-0 flex-nowrap items-center gap-x-3 border-b border-border pb-2 mobile:mb-1.5 mobile:gap-x-1.5 mobile:pb-1.5">
        <h1 title={fileName} className="min-w-0 flex-1 truncate text-heading-sm font-semibold text-primary-dark mobile:text-[14.5px]">
          {fileName}
        </h1>
        <div className="flex items-center gap-2 mobile:ml-0 mobile:flex-nowrap mobile:gap-1">
          {summary && <div className="mobile:hidden">{summary}</div>}
          <button data-compact type="button" aria-haspopup="dialog" aria-label={`隐私护盾 · ${shieldStatus}`} onClick={() => setPrivacyOpen(true)}
            className={`inline-flex h-8 min-h-0 shrink-0 items-center justify-center gap-1 rounded-control px-2 text-[12px] font-semibold leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${hideWhileReading} ${
              privacyShield ? 'text-success hover:bg-success-bg/70' : 'text-risk-high hover:bg-risk-high-bg/70'
            }`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
              <path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6z" />
              {privacyShield ? <path d="m8 12 3 3 5-6" /> : <path d="M12 8v5m0 3v.2" />}
            </svg>
            <span className="truncate tabular-nums mobile:text-[11px]">{mobileLayout
              ? privacyShield && redactionCount > 0 ? String(redactionCount) : privacyShield ? '开' : '关'
              : `隐私护盾 · ${shieldStatus}`}</span>
          </button>
          <div className={`flex items-center gap-2 mobile:gap-1.5 ${hideWhileReading}`}>
            <div role="group" aria-label="审查模式" className="flex h-8 items-center rounded-control border border-border/70 bg-page p-0.5">
              {(['fast', 'deep'] as const).map((mode) => (
                <button data-compact
                  key={mode}
                  type="button"
                  aria-pressed={reviewMode === mode}
                  title={mode === 'deep' ? '两阶段：先找问题再逐句核对' : undefined}
                  aria-label={mode === 'deep' ? '深度·两阶段，先找问题再逐句核对' : '快速'}
                  disabled={busy || scanning}
                  onClick={() => setReviewMode(mode)}
                  className="h-7 rounded-control px-2.5 text-[12px] font-semibold leading-none text-risk-info mobile:px-1.5 aria-pressed:bg-surface aria-pressed:text-primary-dark aria-pressed:shadow-[0_1px_2px_rgba(20,66,78,0.12)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed"
                >
                  {mode === 'fast' ? '快速' : mobileLayout ? '深度' : '深度·两阶段'}
                </button>
              ))}
            </div>
            {reviewButton}
          </div>
          {(mobileLayout || phase === 'complete') && (
            <Link data-compact
              href="/"
              onClick={(event) => {
                if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) setLeaving(true);
              }}
              aria-busy={leaving}
              aria-label={leaving ? '正在返回…' : '审查另一份'}
              className={`inline-flex h-8 shrink-0 items-center rounded-control border border-border px-1.5 text-[12.5px] font-semibold leading-none text-primary-dark hover:bg-primary-light mobile:border-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${leaving ? 'pointer-events-none opacity-70' : ''}`}
            >
              {leaving ? '正在返回…' : mobileLayout ? '换一份' : '审查另一份'}
            </Link>
          )}
        </div>
      </header>
      {coachOpen && (
        <SigningCoach
          open={coachOpen}
          coverage={coverage}
          risks={risks}
          contractType={contractType}
          fileName={doc?.fileName ?? fileName}
          onClose={() => setCoachOpen(false)}
          onLocate={(risk) => { setCoachOpen(false); locateRisk(risk); }}
          onFinish={finishCoach}
        />
      )}
      {rereviewOpen && (
        <RereviewDialog
          onCancel={() => setRereviewOpen(false)}
          onConfirm={() => {
            setRereviewOpen(false);
            runReview(typeOverride ?? undefined);
          }}
        />
      )}
      {exportOpen && canExport && (
        <ExportReportDialog
          onClose={() => setExportOpen(false)}
          getInput={() => ({
            contractType,
            fileName: doc.fileName,
            pageCount: doc.pageCount,
            totalPages: coverage?.totalPages ?? doc.pageCount,
            coverage,
            mode: reviewMode,
            generatedAt: Date.now(),
            risks,
            auditLog: useReviewStore.getState().auditLog,
            baseline: selectedBaseline,
            safety,
            privacy: {
              shieldEnabled: privacyShield,
              redactionCount,
              stats: redaction?.stats,
            },
          })}
        />
      )}
      {privacyOpen && (
        <PrivacyShieldDialog
          enabled={privacyShield}
          redaction={redaction}
          busy={busy || scanning || checkingRisk}
          onChange={setPrivacyShield}
          onClose={() => setPrivacyOpen(false)}
        />
      )}
      {busy && reviewMode === 'deep' && slowReview && (
        <p role="status" className="mb-3 shrink-0 rounded-control bg-risk-info-bg px-3.5 py-2 text-auxiliary text-risk-info mobile:mb-2">
          深度核验仍在进行，通常需要 30-60 秒；如长时间无结果，可重试或切换快速审查。
        </p>
      )}
      {doc?.truncated && !scanCandidate && !dismissedHints.truncated && (
        <p role="alert" className="mb-3 flex shrink-0 items-start gap-2 rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium mobile:mb-2 mobile:text-[13px]">
          <span className="min-w-0 flex-1">合同共 {doc.totalPages} 页，已覆盖 {doc.pageCount} 页，未覆盖 {missingPages} 页；未覆盖部分无法判断。</span>
          <HintClose label="关闭覆盖提示" onClick={() => dismissHint('truncated')} />
        </p>
      )}
      {doc && failedPhotoPages.length > 0 && !dismissedHints.failed && (
        <p role="alert" className="mb-3 flex shrink-0 items-start gap-2 rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium mobile:mb-2 mobile:text-[13px]">
          <span className="min-w-0 flex-1">
            第 {failedPhotoPages.join('、')} {file.image?.origin === 'pdf-scan' ? '页' : '张照片'}识别失败。
            共识别 {doc.pageCount} 页，未识别 {missingPages} 页，未覆盖部分无法判断。
          </span>
          <HintClose label="关闭识别失败提示" onClick={() => dismissHint('failed')} />
        </p>
      )}
      {issues.length > 0 && !dismissedHints.issues && (
        <>
          <p role="alert" className="mb-3 flex shrink-0 items-start gap-2 break-words rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium mobile:hidden">
            <span className="min-w-0 flex-1">{issuesMessage}</span>
            <HintClose label="关闭材料提示" onClick={() => dismissHint('issues')} />
          </p>
          <div className="mb-2 hidden shrink-0 rounded-control bg-risk-medium-bg pl-2 pr-1 text-[13px] text-risk-medium mobile:block">
            <div className="flex items-center gap-1">
              <p role="alert" id="material-issues" className={issuesExpanded ? 'min-w-0 break-words py-2' : 'min-w-0 truncate text-[length:clamp(12px,3.1vw,13px)] tracking-tight'}>
                {issuesExpanded ? issuesMessage : issues.includes('签章信息不完整')
                  ? `材料可能不完整：${formatIssuesNote(issues)}`
                  : `材料可能不完整：未看到 ${issues.length} 项内容（${issues[0]}${issues.length > 1 ? '等' : ''}）`}
              </p>
              <button data-compact type="button" className="ml-auto h-8 min-w-8 text-[12px] leading-none shrink-0 rounded-control font-semibold underline underline-offset-4 focus-visible:outline-primary"
                aria-expanded={issuesExpanded} aria-controls="material-issues" onClick={() => setIssuesExpanded(value => !value)}>
                {issuesExpanded ? '收起' : '展开'}
              </button>
              <HintClose label="关闭材料提示" onClick={() => dismissHint('issues')} />
            </div>
          </div>
        </>
      )}
      {historyError && <p role="alert" className="mb-3 shrink-0 rounded-control bg-risk-medium-bg px-3.5 py-2 text-auxiliary text-risk-medium">{historyError}</p>}
      {restored && !restoreDismissed && (
        <div className="mb-3 flex shrink-0 items-center justify-between gap-2 rounded-control border border-primary/20 bg-primary-light pl-3.5 text-primary-dark mobile:mb-2">
          <p role="status" className="font-medium">已恢复审查结果</p>
          <button data-compact type="button" aria-label="关闭恢复提示" onClick={() => setRestoreDismissed(true)}
            className="size-8 leading-none shrink-0 rounded-control text-xl hover:bg-primary/10 focus-visible:outline-primary">×</button>
        </div>
      )}
      {debugEnabled && (
        <ReviewDebugControls doc={doc} showBlocks={showBlocks} onShowBlocksChange={setShowBlocks} onRange={selectRange} />
      )}
      {reparsing ? (
        <p role="status" className="rounded-surface border border-border bg-surface px-4 py-4 text-risk-info">正在重新解析文档…</p>
      ) : (
        <>
          {amountConflicts.length > 0 && !dismissedHints.amount && (
            <div role="alert" className="mb-2 shrink-0 rounded-control bg-risk-medium-bg px-3 py-2 text-auxiliary leading-6 text-risk-medium mobile:mb-1.5 mobile:text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">跨页金额识别不一致 {amountConflicts.length} 处，请核对原图</p>
                <HintClose label="关闭金额识别提示" onClick={() => dismissHint('amount')} />
              </div>
              <ul className="mt-0.5 space-y-0.5">
                {amountConflicts.map(item => (
                  <li key={`${item.first}-${item.second}-${item.kind}`} className="flex flex-wrap items-center gap-x-2">
                    <span className="min-w-0 break-words">{item.message}</span>
                    <button type="button" data-compact onClick={() => { setSelection(null); setActiveTab('document'); setFocusPhoto({ page: item.second, nonce: Date.now() }); }}
                      className="h-7 rounded-control px-2 text-[12px] font-semibold underline underline-offset-2 focus-visible:outline-primary">查看第 {item.second} 张</button>
                  </li>
                ))}
              </ul>
              <p className="mt-0.5 text-auxiliary text-risk-info">已按清晰原文审查；半页或字迹不清请整页拍全重拍，不要只拍一半或截掉文字。</p>
            </div>
          )}
          <div
            role="tablist"
            aria-label="审查视图"
            onKeyDown={(event) => {
              const { key } = event;
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
              event.preventDefault();
              const index = tabs.findIndex((tab) => tab.id === activeTab);
              const offset = key === 'ArrowLeft' ? -1 : 1;
              const nextIndex = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length;
              const next = tabs[nextIndex]!.id;
              switchTab(next);
              document.getElementById(`review-tab-${next}`)?.focus({ preventScroll: true });
            }}
            className={`hidden h-10 shrink-0 border-b border-border bg-surface mobile:grid ${tabs.length === 4 ? 'grid-cols-4 text-[13px]' : tabs.length === 3 ? 'grid-cols-3 text-[14px]' : 'grid-cols-2 text-[14px]'}`}
          >
            {tabs.map(({ id, label }) => {
              const selected = activeTab === id;
              return (
                <button data-compact
                  key={id}
                  ref={id === 'results' ? resultsTabRef : undefined}
                  id={`review-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-controls={id === 'document' ? 'review-panel-document' : 'review-panel-results'}
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => switchTab(id)}
                  className={`h-10 leading-none border-b-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    selected ? 'border-primary text-primary-dark' : 'border-transparent text-risk-info'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {doc && !scanCandidate && !textError && (
            <div className={`relative flex h-8 shrink-0 items-center px-3 text-[12.5px] text-risk-info mobile:bg-surface mobile:px-2 ${hideWhileReading}`}
              onKeyDown={event => { if (event.key === 'Escape') closeTypeMenu(); }}>
              <div className="flex h-8 w-full items-center justify-between">
                <p>合同类型：<strong className="text-primary-dark">{laborDetected ? '劳动合同或聘用合同' : displayedType ? typeLabels[displayedType] : '未识别'}</strong>
                  {!typeOverride && !laborDetected && (detection?.confidence === 'low' || detection?.confidence === 'none') && '（自动识别，请确认）'}
                </p>
                <button data-compact ref={typeButtonRef} type="button" className={typeAction} disabled={busy || checkingRisk}
                  aria-expanded={typeMenuOpen} onClick={() => { setPendingType(null); setTypeMenuOpen(!typeMenuOpen); }}>不对？改</button>
              </div>
              {typeMenuOpen && (
                <fieldset role="group" aria-label="选择合同类型" disabled={busy || checkingRisk} className="absolute left-0 top-full z-30 mt-1 flex w-[min(22rem,calc(100vw-1.5rem))] min-w-0 flex-wrap items-center gap-1.5 rounded-surface border border-border bg-surface p-2 shadow-xl">
                  <button data-compact type="button" className={typeAction} aria-pressed={!typeOverride} onClick={() => chooseType(null)}>自动识别</button>
                  {(Object.keys(typeLabels) as ContractType[]).map(type => (
                    <button data-compact key={type} type="button" className={typeAction} aria-pressed={typeOverride === type}
                      onClick={() => chooseType(type)}>{typeLabels[type]}</button>
                  ))}
                  <button data-compact type="button" className={typeAction} onClick={closeTypeMenu}>取消</button>
                  {detection && (
                    <p className="w-full pb-2 leading-5 [overflow-wrap:anywhere]">
                      识别依据：{detection.reasons.map(reason => reason.replace(/^(lease|internship|tripartite)\b/u,
                        type => typeLabels[type as ContractType])).join('；') || '未发现明显标题或关键词'}
                      {' · '}置信度：{confidenceLabels[detection.confidence]}
                    </p>
                  )}
                </fieldset>
              )}
              {pendingType && (
                <div role="group" aria-label="确认合同类型" className="absolute left-0 top-full z-30 mt-1 flex w-[min(22rem,calc(100vw-1.5rem))] flex-wrap items-center gap-2 rounded-surface border border-border bg-surface p-2 shadow-xl">
                  <p role="status">将按「{typeLabels[pendingType]}」重新审查，当前结论会被替换</p>
                  <button data-compact type="button" className={`${typeAction} bg-primary-light`} disabled={busy || checkingRisk}
                    onClick={() => runReview(pendingType)}>重新审查</button>
                  <button data-compact type="button" className={typeAction} onClick={closeTypeMenu}>取消</button>
                </div>
              )}
            </div>
          )}
          <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_30rem] grid-rows-1 items-start gap-3 mobile:grid-cols-1 mobile:items-stretch mobile:gap-0">
            <div
              id="review-panel-document"
              role={mobileLayout ? 'tabpanel' : undefined}
              aria-labelledby={mobileLayout ? 'review-tab-document' : undefined}
              aria-hidden={!documentVisible || undefined}
              className={`isolate h-full min-w-0 mobile:col-start-1 mobile:row-start-1 mobile:flex mobile:min-h-0 mobile:flex-col mobile:overflow-hidden mobile:rounded-b-surface mobile:border mobile:border-border mobile:bg-surface ${
                documentVisible ? '' : 'mobile:invisible mobile:pointer-events-none mobile:opacity-0'
              }`}
            >
              {hasLocation && (
                <button data-compact
                  ref={returnButtonRef}
                  type="button"
                  onClick={returnToResults}
                  className="hidden h-9 text-[13px] leading-none w-full shrink-0 items-center gap-2 border-b border-border/70 px-3 text-left font-semibold text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary mobile:flex"
                >
                  <span aria-hidden="true">←</span> {returnLabel}
                </button>
              )}
              {file.image ? (
                <ImageViewer
                  file={file}
                  location={photoLocation}
                  blocks={doc?.blocks}
                  highlightRange={selection?.textRange ?? activeRisk?.quoteRange ?? null}
                  focusRange={activeFocus}
                  focusPage={focusPhoto}
                  visible={documentVisible}
                  className={viewerProps.className}
                  debugBlocks={viewerProps.debug ? viewerProps.blocks : undefined}
                />
              ) : (
                <PdfViewer
                  ref={viewerRef}
                  fileBuffer={fileBuffer}
                  reviewPageCount={textError ? undefined : scanCandidate ? scanLimit : doc?.pageCount}
                  extractScale={extractScale}
                  viewportWidth={viewportWidth}
                  {...viewerProps}
                />
              )}
            </div>
            <aside
              id="review-panel-results"
              role={mobileLayout ? 'tabpanel' : undefined}
              aria-labelledby={mobileLayout ? (showBaseline ? 'review-tab-baseline' : showLedger ? 'review-tab-ledger' : 'review-tab-results') : undefined}
              aria-label={mobileLayout ? undefined : '合同审查'}
              aria-hidden={!resultsVisible || undefined}
              tabIndex={mobileLayout && resultsVisible ? 0 : undefined}
              className={`review-readable flex h-[var(--review-pane-height)] min-w-0 flex-col overflow-hidden rounded-surface border border-border bg-surface mobile:col-start-1 mobile:row-start-1 mobile:h-auto mobile:min-h-0 mobile:rounded-t-[0px] ${
                resultsVisible ? '' : 'mobile:invisible mobile:pointer-events-none mobile:opacity-0'
              }`}
            >
              {coverageIncomplete && incompleteChecks && (
                <p role="alert" className="border-b border-border bg-risk-medium-bg px-4 py-2 text-auxiliary text-risk-medium mobile:text-[13px]">
                  {failedDimensions.length > 0
                    ? `${failedDimensions.join('、')}未完成审查。可重新审查。`
                    : '审查未完成，仍有必查条款未覆盖。'}
                </p>
              )}
              <div className={`flex items-center justify-between gap-2 px-3 pb-1.5 pt-2 ${summary ? 'mobile:sr-only' : ''}`}>
                {baselineEnabled || ledgerEnabled ? (
                  <div role="group" aria-label="结果视图" className="flex shrink-0 rounded-control border border-border mobile:hidden">
                    {tabs.map(({ id, label }) => id !== 'document' && (
                      <button data-compact key={id} type="button" aria-pressed={id === (showBaseline ? 'baseline' : showLedger ? 'ledger' : 'results')}
                        onClick={() => switchTab(id)}
                        className="h-8 rounded-control px-2.5 text-[12.5px] leading-none font-semibold text-risk-info hover:text-primary aria-pressed:bg-primary-light aria-pressed:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                        {label}
                      </button>
                    ))}
                  </div>
                ) : <h2 className="text-heading-sm font-semibold text-primary-dark">审查结论</h2>}
                {risks.length > 0 && (
                  <span className="text-auxiliary tabular-nums text-risk-info">
                    {showBaseline && !ledgerEnabled && '审查结论 '}{currentRisks.length} 条{risks.length > currentRisks.length && `（另有 ${risks.length - currentRisks.length} 条已撤回）`}
                  </span>
                )}
              </div>
              {showBaseline ? (
                <BaselinePanel
                  loading={baselineLoading}
                  error={baselineError}
                  source={baselineSource}
                  variant={baselineSource === 'custom' ? 'custom' : 'official'}
                  canUseBuiltin={contractType === 'tripartite'}
                  contractType={contractType ?? undefined}
                  templateName={customTemplateName}
                  contractBlocks={doc.blocks}
                  templateBlocks={customTemplateBlocks}
                  customLoading={customTemplateLoading}
                  customError={customTemplateError}
                  templateTruncated={templateTruncated}
                  approxHighlight={doc.source === 'image'}
                  onSelectSource={selectSource}
                  onUploadTemplate={handleTemplateFile}
                  data={selectedBaseline}
                  risks={risks}
                  onRetry={() => setBaselineAttempt((n) => n + 1)}
                  onLocateRange={(range) => selectRange(range, null, 'baseline')}
                />
              ) : showLedger ? (
                <LeaseLedgerPanel doc={doc} approxHighlight={doc.source === 'image'} onLocateRange={(range) => selectRange(range, null, 'ledger')}
                  values={ledgerValues} onValuesChange={setLedgerValues} />
              ) : scanCandidate ? (
                <div className="min-h-0 overflow-y-auto px-3 pb-3">
                  <section aria-labelledby="scan-title" className="space-y-3 rounded-surface border border-border p-4 text-body leading-6">
                    <h3 id="scan-title" className="text-heading-sm font-semibold text-primary-dark">这份 PDF 没有文字层，可能是扫描件</h3>
                    <p>
                      最多识别前 {scanLimit} 页中的文字（合同共 {doc.totalPages ?? doc.pageCount} 页），识别完成后自动开始审查。
                      {scanTruncated && <strong className="block text-risk-medium">超出 {scanLimit} 页的部分不会识别和审查。</strong>}
                    </p>
                    <p className="rounded-control bg-page p-3 text-auxiliary leading-5 text-risk-info">
                      识别时会把扫描页图片发送给视觉模型提取文字；识别后的文字在审查前仍会按隐私护盾脱敏。
                    </p>
                    <p className="text-auxiliary text-risk-info">每页约 2–4 秒，{scanLimit} 页约需 {low}–{high} 分钟；可随时取消。</p>
                    {scanError && <p role="alert" className="text-risk-high">{scanError}</p>}
                    {scanning ? (
                      <>
                        {scanProgress && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap justify-between gap-2 font-medium tabular-nums text-primary-dark">
                              <p role="status">正在{scanProgress.stage === 'render' ? '渲染' : '识别'}第 {scanProgress.page} / {scanProgress.total} 页…</p>
                              <span>已用 {mm}:{ss}</span>
                            </div>
                            <div role="progressbar" aria-label="扫描件识别进度" aria-valuenow={scanProgress.page}
                              aria-valuemin={0} aria-valuemax={scanProgress.total} className="h-2 overflow-hidden rounded-control bg-primary-light">
                              <div className="h-full bg-primary motion-safe:transition-[width]"
                                style={{ width: `${Math.round(scanProgress.page / scanProgress.total * 100)}%` }} />
                            </div>
                          </div>
                        )}
                        <button data-compact type="button" onClick={() => scanController.current?.abort()}
                          className="h-9 text-[13px] leading-none w-full rounded-control border border-border font-semibold text-primary hover:bg-primary-light">
                          取消识别
                        </button>
                      </>
                    ) : (
                      <div className="flex flex-wrap gap-2 mobile:flex-col">
                        <button data-compact type="button" disabled={scanning} onClick={recognizeScan}
                          className="h-9 flex-1 text-[13px] leading-none mobile:flex-none rounded-control bg-primary px-3 py-2 font-semibold text-surface hover:bg-primary-dark">
                          识别扫描件并开始审查
                        </button>
                        <Link data-compact href="/capture" className="inline-flex h-9 text-[13px] leading-none items-center justify-center rounded-control border border-border px-4 font-semibold text-primary hover:bg-primary-light">
                          拍照上传
                        </Link>
                      </div>
                    )}
                  </section>
                </div>
              ) : !textError && (laborDetected || planError === laborScopeMessage) ? (
                <p role="alert" className="break-words px-4 pb-4 text-risk-medium">
                  {laborScopeMessage}
                  <Link href="/promise-check" className="ml-2 font-medium text-primary-dark underline">前往入职前核对</Link>
                </p>
              ) : textError || planError ? (
                <p role="alert" className="break-words px-4 pb-4 text-risk-high">
                  {textError || (planError.startsWith('无法判断合同类型')
                    ? '无法判断合同类型，请点「不对？改」选择类型后开始审查。' : planError)}
                </p>
              ) : dimensions.length > 0 || canExport ? (
                <RiskList
                  ref={riskListRef}
                  isPhoto={!!file.image && file.image.origin !== 'pdf-scan'}
                  contractType={contractType}
                  coverage={coverage}
                  features={features}
                  safety={phase === 'complete' ? safety : undefined}
                  onLocateSafetyRange={(range) => selectRange(range, null, 'safety')}
                  onExport={canExport ? () => setExportOpen(true) : undefined}
                  onStartCoach={canExport ? () => setCoachOpen(true) : undefined}
                  dimensions={dimensions}
                  risks={risks}
                  activeId={activeRiskId}
                  mobileLayout={mobileLayout}
                  afterFindings={phase === 'complete' ? (
                    <>
                      {risks.length > 0 && <ChallengeHint />}
                      <div className="mx-3"><LegalScopeNote /></div>
                    </>
                  ) : null}
                  onLocate={locateRisk}
                  negotiationRequestId={negotiationRequestId}
                  onNegotiate={(risk) => {
                    riskListRef.current?.locateRisk(risk.id);
                    setNegotiationRequestId(risk.id);
                  }}
                  onNegotiationOpened={() => setNegotiationRequestId(null)}
                  onChallenge={(risk, reason) => submitChallenge(risk, reason, doc?.fullText ?? '')}
                />
              ) : (
                <p role="status" className="px-4 pb-4 text-risk-info">
                  {phase === 'planning' && '正在生成审查计划…'}
                  {phase === 'reviewing' && '正在审查合同条款…'}
                  {phase === 'complete' && !coverageIncomplete && '本次审查未返回风险结论。'}
                  {phase === 'idle' && (doc ? '点击「开始审查」查看风险。深度审查分两阶段，先找问题再逐句核对。' : '正在读取合同文字…')}
                  {phase === 'idle' && displayedType && <span className="mt-2 block text-auxiliary">{idleHints[displayedType]}</span>}
                </p>
              )}
            </aside>
          </div>
          <AuditDrawer
            expanded={auditExpanded}
            mobileLayout={mobileLayout}
            onToggle={() => setAuditExpanded((current) => !current)}
            onLocateRisk={(riskId) => {
              if (mobileLayout) setAuditExpanded(false);
              switchTab('results');
              window.requestAnimationFrame(() => riskListRef.current?.locateRisk(riskId));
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
    <div className="mx-3 mb-3 mt-3 flex shrink-0 items-start gap-2 rounded-control border border-primary bg-primary-light px-3.5 py-3 text-auxiliary text-primary-dark">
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
      <p className="min-w-0 flex-1">发现判断有误？点“这里判断不对？”提交理由，AI 会复核并说明维持或撤回的原因。</p>
      <button data-compact
        type="button"
        onClick={dismiss}
        className="h-8 shrink-0 text-[12px] leading-none self-center rounded-control border border-primary/30 px-2 py-1 font-semibold hover:border-primary hover:bg-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        知道了
      </button>
    </div>
  );
}
