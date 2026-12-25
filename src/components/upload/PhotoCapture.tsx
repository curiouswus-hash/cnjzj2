'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  auditPhotoOrder, classifyPhotoPages, detectPhotoOrderIssues, detectPhotoOverlap,
  inspectPhotoDuplicates, looksLikeSignaturePage, pageSortStatus, photoAmountConflicts, suggestPhotoOrder,
} from '@/lib/ocr/order';
import { buildPhotoReview, maxPhotoPages, pickPhotoFiles, recognizePhoto, recognizePhotoBatch, type RecognizedPhoto } from '@/lib/ocr/photo';
import { useReviewStore } from '@/lib/store/review';
import { createReviewId, rememberReviewFile, storeReviewPhotoDraft } from '@/lib/store/review-document';
import PhotoOverlapDialog from './PhotoOverlapDialog';

type CapturedPage = { id: number; file: File; status?: 'done' | 'failed'; error?: string };
type PageResult = { status: 'done'; photo: RecognizedPhoto } | { status: 'failed'; error: string };

function orderProblems(entries: Parameters<typeof auditPhotoOrder>[0]) {
  return [...new Set([...detectPhotoOrderIssues(entries), ...auditPhotoOrder(entries)])];
}

function overlapProblems(entries: Parameters<typeof detectPhotoOverlap>[0], conflicts = photoAmountConflicts(entries)) {
  return [...detectPhotoOverlap(entries), ...conflicts.map(({ message }) => message)];
}

const footerAction = 'min-h-11 rounded-control px-3 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

function PhotoImage({ file, page, preview }: { file: File; page: number; preview?: boolean }) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const source = URL.createObjectURL(file);
    setLoaded(false);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);

  if (!preview) return url && <img src={url} alt={`第 ${page} 页照片`} className="block h-full w-full rounded-[4px] object-cover" />;
  return (
    <div className="relative h-[55dvh] max-h-[520px] min-h-[200px] w-full overflow-hidden rounded-control bg-risk-info-bg">
      {!loaded && <p role="status" className="absolute inset-0 grid place-items-center text-risk-info">正在加载照片…</p>}
      {url && <img src={url} alt={`第 ${page} 页照片`} onLoad={() => setLoaded(true)}
        className="absolute inset-0 h-full w-full object-contain" />}
    </div>
  );
}

function PhotoPreviewDialog({ page, label, summary, position, total, busy, onMove, onRemove, onClose }: {
  page: CapturedPage;
  label: string;
  summary?: string;
  position: number;
  total: number;
  busy: boolean;
  onMove: (id: number, direction: -1 | 1) => void;
  onRemove: (id: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby="photo-preview-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      className="m-auto max-h-[95dvh] w-[calc(100%-1.5rem)] max-w-3xl rounded-surface bg-surface px-3 py-2 backdrop:bg-black/60">
      <div className="mb-2 flex items-center gap-2">
        <h2 id="photo-preview-title" aria-live="polite" className="font-semibold tabular-nums text-primary-dark">第 {position} 张 / 共 {total} 张</h2>
        {page.status && <span className={page.status === 'done' ? 'text-success' : 'text-risk-high'}>
          {page.status === 'done' ? '已识别' : '识别失败'}
        </span>}
        <button type="button" onClick={onClose} className={`${footerAction} ml-auto text-primary`}>关闭</button>
      </div>
      <p className="break-words text-auxiliary font-semibold text-primary-dark">{label}</p>
      <p className="mb-2 break-words text-auxiliary text-risk-info">{summary ? `识别首行　${summary}` : '未识别到文字'}</p>
      <PhotoImage file={page.file} page={position} preview />
      <div className="mt-3 grid grid-cols-3 gap-2">
        <button type="button" disabled={busy || position === 1} onClick={() => onMove(page.id, -1)}
          className={`${footerAction} bg-primary-light text-primary-dark`}>前移</button>
        <button type="button" disabled={busy || position === total} onClick={() => onMove(page.id, 1)}
          className={`${footerAction} bg-primary-light text-primary-dark`}>后移</button>
        <button type="button" disabled={busy} onClick={() => onRemove(page.id)}
          className={`${footerAction} text-risk-high`}>删除</button>
      </div>
    </dialog>
  );
}

export default function PhotoCapture() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const album = useRef<HTMLInputElement>(null);
  useEffect(() => { router.prefetch('/'); }, [router]);
  const nextPageId = useRef(0);
  const lastDeleteAt = useRef(0);
  const resultsRef = useRef(new Map<number, PageResult>());
  const orderPanel = useRef<HTMLDivElement>(null);
  const scrollToIssues = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const [{ pages, limitMessage }, setBatch] = useState({ pages: [] as CapturedPage[], limitMessage: '' });
  const preparingRef = useRef(false);
  const [preparing, setPreparing] = useState(false);
  const [notice, setNotice] = useState('');
  const [orderIssues, setOrderIssues] = useState<string[]>([]);
  const [previousOrder, setPreviousOrder] = useState<number[] | null>(null);
  const [lastRemoved, setLastRemoved] = useState<{ page: CapturedPage; index: number; result?: PageResult } | null>(null);
  const [reorderMode, setReorderMode] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [tipsOpen, setTipsOpen] = useState(true);
  const [cancelled, setCancelled] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [overlapDialogOpen, setOverlapDialogOpen] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const successful = pages.filter(page => page.status === 'done').length;
  const failedIds = pages.filter(page => page.status === 'failed').map(page => page.id);
  const completed = successful + failedIds.length;
  const allDone = successful > 0 && successful === pages.length;
  const partial = !isRecognizing && successful > 0 && !allDone;
  const retryOnly = failedIds.length > 0 && completed === pages.length;
  const busy = isRecognizing || preparing || opening;
  const action = isRecognizing ? `识别中 ${completed}/${pages.length}`
    : allDone ? '查看审查结果' : retryOnly ? '重试失败页' : completed || cancelled ? '继续识别' : '开始识别';
  const atLimit = pages.length === maxPhotoPages;
  const previewIndex = pages.findIndex(page => page.id === previewId);
  const preview = pages[previewIndex];
  const entries = orderPages(pages);
  const duplicateInspections = inspectPhotoDuplicates(entries);
  const amountConflicts = photoAmountConflicts(entries);
  const overlapIssues = allDone ? overlapProblems(entries, amountConflicts) : [];
  const classified = classifyPhotoPages(entries);
  const tailLabels = classified.flatMap(({ kind, tail, label }, index) =>
    kind === 'body' && tail !== 0 ? [`第 ${index + 1} 张为${label}`] : []).join('，');
  const candidates = orderIssues.length && allDone ? entries : null;
  const { sorted, reason } = candidates ? pageSortStatus(candidates) : { sorted: null, reason: '' };
  const suggested = candidates && !sorted ? suggestPhotoOrder(candidates) : null;
  const unchanged = suggested?.every(({ page }, index) => page === pages[index]);
  const numbersUnchanged = sorted?.every(({ page }, index) => page === pages[index]);

  useEffect(() => {
    if (!scrollToIssues.current || (!orderIssues.length && !overlapIssues.length)) return;
    const frame = requestAnimationFrame(() => {
      scrollToIssues.current = false;
      orderPanel.current?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [orderIssues, overlapIssues.length]);

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  async function addPages(input: HTMLInputElement, source: 'camera' | 'album') {
    const files = Array.from(input.files ?? []);
    if (!files.length || controller.current || preparingRef.current) {
      input.value = '';
      return;
    }
    preparingRef.current = true;
    setLastRemoved(null);
    setSelectedId(null);
    setReorderMode(false);
    setCancelled(false);
    setPreparing(true);
    setError('');
    setNotice('');
    try {
      // Keep the picker alive until its temporary files have been copied.
      const additions: CapturedPage[] = [];
      let failed = 0;
      for (const [index, file] of files.entries()) {
        try {
          const buffer = await file.arrayBuffer();
          if (!buffer.byteLength) {
            failed++;
            continue;
          }
          // Read sequentially and retain at most the remaining page capacity.
          if (pages.length + additions.length < maxPhotoPages) {
            const copy = new File([buffer], file.name || `photo-${Date.now()}-${index + 1}.jpg`, {
              type: file.type || 'image/jpeg',
            });
            additions.push({ id: nextPageId.current++, file: copy });
          }
        } catch {
          failed++;
        }
      }
      const read = files.length - failed;
      const { selected } = pickPhotoFiles(pages.length, additions);
      if (failed) setError(`有 ${failed} 张照片读取失败，请重拍或重新选择。`);
      if (!selected.length) return;
      setOrderIssues([]);
      setPreviousOrder(null);
      setBatch({
        pages: [...pages, ...selected],
        limitMessage: read > selected.length ? `最多 ${maxPhotoPages} 页，已加入前 ${selected.length} 张` : '',
      });
      setNotice(source === 'album' && files.length === 1
        ? '本次读取 1 张。若在相册中选了多张但只收到 1 张，可能是当前浏览器未回传多张，请换用 Chrome 或逐张添加。'
        : `本次已读取 ${read} 张，加入 ${selected.length} 张`);
    } finally {
      input.value = '';
      preparingRef.current = false;
      setPreparing(false);
    }
  }

  // 识别结果跟随照片 id，未识别的照片用空块占位，提示中的张号始终对应当前顺序。
  function orderPages(items: CapturedPage[]) {
    return items.map(page => {
      const result = resultsRef.current.get(page.id);
      const photo = result?.status === 'done' ? result.photo : undefined;
      return { page, blocks: photo?.blocks ?? [], meta: photo?.pageMeta };
    });
  }

  function applyOrder(next: CapturedPage[], message: string, sorting = false) {
    const issues = orderProblems(orderPages(next));
    setBatch({ pages: next, limitMessage: next.length === pages.length ? limitMessage : '' });
    setSelectedId(null);
    if (next.length < 2) setReorderMode(false);
    setPreviousOrder(sorting ? pages.map(page => page.id) : null);
    setOrderIssues(issues);
    setNotice(sorting && issues.length ? '' : message);
    setError('');
  }

  function removePage(id: number) {
    if (busy || controller.current || preparingRef.current) return;
    const now = Date.now();
    if (now - lastDeleteAt.current < 450) return;
    lastDeleteAt.current = now;
    const index = pages.findIndex(page => page.id === id);
    if (index < 0) return;
    setLastRemoved({ page: pages[index]!, index, result: resultsRef.current.get(id) });
    if (previewId === id) setPreviewId(null);
    resultsRef.current.delete(id);
    applyOrder(pages.filter(page => page.id !== id), `已删除第 ${index + 1} 张照片`);
  }

  function undoRemove() {
    if (!lastRemoved || busy || controller.current || preparingRef.current) return;
    const { page, index, result } = lastRemoved;
    const next = [...pages];
    next.splice(index, 0, page);
    if (result) resultsRef.current.set(page.id, result);
    setLastRemoved(null);
    applyOrder(next, `已恢复第 ${index + 1} 张照片`);
  }

  function movePage(id: number, direction: -1 | 1) {
    const index = pages.findIndex(page => page.id === id);
    swapPages(index, index + direction, '顺序已调整');
  }

  function selectPage(id: number, index: number) {
    if (!reorderMode) return setPreviewId(id);
    if (selectedId === null || selectedId === id) return setSelectedId(selectedId === id ? null : id);
    const from = pages.findIndex(page => page.id === selectedId);
    swapPages(from, index, `已交换第 ${from + 1} 张和第 ${index + 1} 张`);
  }

  function swapPages(index: number, to: number, message: string) {
    if (busy || controller.current || preparingRef.current || !pages[index] || !pages[to]) return;
    const next = [...pages];
    [next[index], next[to]] = [next[to]!, next[index]!];
    applyOrder(next, message);
  }

  function sortPages() {
    if (!sorted || numbersUnchanged || busy || controller.current || preparingRef.current) return;
    applyOrder(sorted.map(({ page }) => page), '已按识别页码排序，请核对顺序后查看结果', true);
  }

  function sortByChapter() {
    if (!suggested || unchanged || busy || controller.current || preparingRef.current) return;
    applyOrder(suggested.map(({ page }) => page), '已按合同章节推测排序，请核对顺序后查看结果', true);
  }

  function undoSort() {
    if (!previousOrder || busy || controller.current || preparingRef.current) return;
    const byId = new Map(entries.map(entry => [entry.page.id, entry]));
    const restored = previousOrder.map(id => byId.get(id)!);
    applyOrder(restored.map(({ page }) => page), '已撤销排序，识别结果已保留');
  }

  function handlePrimary() {
    if (allDone) requestReview();
    else void runRecognition(retryOnly ? failedIds : undefined);
  }

  function requestReview() {
    if (duplicateInspections.length) setOverlapDialogOpen(true);
    else void openReviewFromResults();
  }

  function removeDuplicatesAndContinue() {
    const removeIds = new Set(duplicateInspections.filter(item => item.removable).map(item => pages[item.second - 1]!.id));
    const next = pages.filter(page => !removeIds.has(page.id));
    setOverlapDialogOpen(false);
    setBatch({ pages: next, limitMessage: '' });
    setLastRemoved(null);
    setPreviousOrder(null);
    setOrderIssues([]);
    void openReviewFromPages(next);
  }

  function openReviewFromResults() {
    return openReviewFromPages(pages);
  }

  async function openReviewFromPages(list: CapturedPage[]) {
    if (controller.current || preparingRef.current) return;
    const recognized: RecognizedPhoto[] = [];
    const failedPages: number[] = [];
    for (const [index, page] of list.entries()) {
      const result = resultsRef.current.get(page.id);
      if (result?.status === 'done') recognized.push({ ...result.photo, sourcePage: index + 1 });
      else failedPages.push(index + 1);
    }
    if (!recognized.length) return;

    const run = new AbortController();
    controller.current = run;
    setOpening(true);
    setError('');
    try {
      const { file, docIndex } = buildPhotoReview(recognized, failedPages);
      const id = createReviewId();
      await storeReviewPhotoDraft(id, file, docIndex);
      run.signal.throwIfAborted();
      rememberReviewFile(id);
      useReviewStore.getState().setPhoto(id, file, docIndex);
      router.push(`/review?id=${id}`);
    } catch {
      if (run.signal.aborted) return;
      controller.current = null;
      setOpening(false);
      setError('无法整理合同照片，请重试。');
    }
  }

  async function runRecognition(targetIds?: number[]) {
    if (controller.current || preparingRef.current) return;
    const results = resultsRef.current;
    const targets = pages.filter(({ id }) => results.get(id)?.status !== 'done' && (!targetIds || targetIds.includes(id)));
    if (!targets.length) return;
    setLastRemoved(null);
    setPreviousOrder(null);
    setReorderMode(false);
    setSelectedId(null);
    setCancelled(false);
    setOrderIssues([]);
    const ids = new Set(targets.map(page => page.id));
    for (const id of ids) results.delete(id);
    setBatch(current => ({
      pages: current.pages.map(page => ids.has(page.id) ? { id: page.id, file: page.file } : page),
      limitMessage: '',
    }));
    setNotice('');
    const run = new AbortController();
    controller.current = run;
    const { signal } = run;
    setError('');
    setIsRecognizing(true);
    setElapsed(0);
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    const stopTimer = () => window.clearInterval(timer);
    signal.addEventListener('abort', stopTimer, { once: true });
    try {
      await recognizePhotoBatch(targets.map(page => page.file), recognizePhoto, ({ index, photo, error }) => {
        const id = targets[index]!.id;
        results.set(id, photo ? { status: 'done', photo } : { status: 'failed', error });
        setBatch(current => ({
          ...current,
          pages: current.pages.map(item => item.id === id ? { ...item, status: photo ? 'done' : 'failed', error } : item),
        }));
      }, signal);
      signal.throwIfAborted();
      setTipsOpen(false);
      const failureReasons = pages.flatMap(({ id }) => {
        const result = results.get(id);
        return result?.status === 'failed' ? [result.error] : [];
      });
      if (failureReasons.length === pages.length) {
        if (failureReasons.every(reason => reason === 'OCR 识别超时')) {
          setError('OCR 识别超时，请检查网络或减少单次照片数量后重试。');
        } else if (failureReasons.every(reason => reason === 'OCR 接口失败')) {
          setError('OCR 服务暂时不可用，请稍后重试或改用文字版 PDF。');
        } else if (failureReasons.every(reason => reason === '读取/解码失败')) {
          setError('照片读取失败，请重新拍照或从相册选择。');
        } else {
          setError('没有识别出文字。请确认照片里包含合同标题和条款（纸质/屏幕/截图均可），可删除失败页后重试；也可以改用文字版 PDF。');
        }
        return;
      }
    } catch {
      if (signal.aborted) {
        setCancelled(true);
        const done = pages.filter(({ id }) => results.get(id)?.status === 'done').length;
        const unfinished = pages.length - done;
        setNotice(`已取消识别：已完成 ${done} 页${unfinished ? `，${unfinished} 页未完成` : ''}。可点「继续识别」接着识别。`);
      } else setError('无法整理合同照片，请重试。');
      return;
    } finally {
      stopTimer();
      signal.removeEventListener('abort', stopTimer);
      if (controller.current === run) {
        controller.current = null;
        setIsRecognizing(false);
      }
    }
    // 当前渲染的状态尚未包含最后一张识别结果，跳转前从本批结果重新计算。
    const recognized = orderPages(pages);
    const issues = orderProblems(recognized);
    const complete = pages.every(page => results.get(page.id)?.status === 'done');
    const overlapIssues = complete ? overlapProblems(recognized) : [];
    scrollToIssues.current = issues.length > 0 || overlapIssues.length > 0;
    setOrderIssues(issues);
    if (complete && !issues.length && !overlapIssues.length) await openReviewFromResults();
  }

  return (
    <main className={`mx-auto min-h-dvh w-full max-w-[640px] px-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-5 ${partial
      ? 'pb-[calc(10rem+env(safe-area-inset-bottom))] mobile:pb-[calc(14rem+env(safe-area-inset-bottom))]'
      : 'pb-[calc(5rem+env(safe-area-inset-bottom))] mobile:pb-[calc(8.5rem+env(safe-area-inset-bottom))]'}`}>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border pb-2">
        <h1 className="text-heading-lg font-semibold text-primary-dark">拍照合同</h1>
        {isRecognizing ? (
          <button type="button" onClick={() => controller.current?.abort()} className="inline-flex min-h-11 items-center rounded-control px-2 text-primary underline underline-offset-4">
            取消识别
          </button>
        ) : (
          <Link href="/" className="inline-flex min-h-11 items-center rounded-control px-2 text-primary underline underline-offset-4">
            返回上传
          </Link>
        )}
      </header>

      <p role="status" className="mb-3 flex flex-wrap gap-x-3 font-semibold tabular-nums text-primary-dark">
        <span>已添加 {pages.length} 页</span>
        {preparing && <span>正在读取照片…</span>}
        {isRecognizing && <span>正在识别（已完成 {completed} / {pages.length}，已用时 {elapsed} 秒）</span>}
      </p>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
        <button type="button" aria-expanded={tipsOpen} aria-controls="photo-tips" onClick={() => setTipsOpen(!tipsOpen)}
          className="min-h-11 font-semibold text-primary">
          拍摄说明与隐私提示 <span aria-hidden="true">{tipsOpen ? '▴' : '▾'}</span>
        </button>
        {pages.length > 1 && <button type="button" disabled={busy} aria-pressed={reorderMode}
          onClick={() => { setSelectedId(null); setReorderMode(!reorderMode); }}
          className={`${footerAction} bg-primary-light text-primary-dark`}>{reorderMode ? '完成调整' : '调整顺序'}</button>}
      </div>
      <div id="photo-tips" hidden={!tipsOpen} className="mb-3 space-y-2 text-auxiliary leading-5 text-risk-info mobile:text-[14px] mobile:leading-6">
        <p>纸质合同、电脑屏幕、聊天截图都可以。<strong>请把整页拍全</strong>，不要只拍一半、截掉一截或把数字/文字拍糊、反光；半页或看不清的内容会影响识别。拍全标题和条款，一页一张。相册可多选，最多 10 页。若多选后只收到 1 张，请换用 Chrome 或逐张添加。偏暗照片未识别到文字时，会尝试增强后再识别。</p>
        <p>点缩略图可放大查看。全部识别成功后若提示乱序，可按页码或章节辅助排序。</p>
        <p id="photo-privacy">识别时，图片未经脱敏，会发送至模型服务提取文字。隐私护盾默认开启，审查前在本机脱敏文字。</p>
      </div>
      {(notice || lastRemoved || previousOrder) && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 text-auxiliary text-risk-info mobile:text-[14px] mobile:leading-6">
          {notice && <p role="status">{notice}</p>}
          {lastRemoved && <button type="button" disabled={busy} onClick={undoRemove}
            className={`${footerAction} bg-primary-light text-primary-dark`}>撤销删除</button>}
          {previousOrder && <button type="button" disabled={busy} onClick={undoSort}
            className={`${footerAction} bg-primary-light text-primary-dark`}>撤销排序</button>}
        </div>
      )}
      {reorderMode && <p role="status" className="mb-2 text-sm text-primary-dark">
        {selectedId === null ? '依次点两张照片，交换位置。' : '再点另一张照片交换位置，点原图取消选择。'}
      </p>}
      {pages.length > 0 && (
        <ul aria-label="已添加页面" className="flex gap-2 overflow-x-auto overscroll-x-contain p-1">
          {pages.map(({ id, file, status, error }, index) => {
            const page = index + 1;
            const { kind, label, key, tail } = classified[index]!;
            const shortLabel = kind === 'body' && tail === 0 ? '正文' : kind === 'front' && key === 30 ? '术语'
              : kind === 'front' && key === 10 ? '说明' : label;
            return (
              <li key={id} title={error} className="flex shrink-0 flex-col items-center">
                <div className="relative h-24 w-24 rounded-[4px] bg-risk-info-bg">
                  <button type="button" aria-label={`${reorderMode ? '选择' : '放大查看'}第 ${page} 张`}
                    aria-pressed={reorderMode ? selectedId === id : undefined} onClick={() => selectPage(id, index)}
                    className={`block h-full w-full rounded-[4px] focus-visible:-outline-offset-2 focus-visible:outline-primary ${selectedId === id ? 'ring-2 ring-primary' : ''}`}>
                    <PhotoImage file={file} page={page} />
                    <span className="absolute bottom-1 left-1 rounded-[4px] bg-white/95 px-1 text-auxiliary font-semibold text-primary-dark">第 {page} 张</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`删除第 ${page} 页`}
                    disabled={busy}
                    onClick={() => removePage(id)}
                    className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end rounded-[4px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                  >
                    <span aria-hidden="true" className="grid h-5 w-5 place-items-center rounded-full bg-white text-[16px] leading-none text-gray-600 shadow-sm">×</span>
                  </button>
                  {status && (
                    <span
                      role="img"
                      aria-label={`第 ${page} 页识别${status === 'done' ? '成功' : '失败'}`}
                      className={`pointer-events-none absolute bottom-1 right-1 grid h-5 w-5 place-items-center rounded-full text-[16px] font-semibold leading-none ${status === 'done' ? 'bg-success-bg text-success' : 'bg-risk-high-bg text-risk-high'}`}
                    >
                      {status === 'done' ? '✓' : '×'}
                    </span>
                  )}
                </div>
                <span className="mt-1 text-auxiliary font-semibold text-risk-info">{shortLabel}</span>
                <div className="flex text-auxiliary font-semibold text-primary">
                  {([-1, 1] as const).map(direction => (
                    <button key={direction} type="button" disabled={busy || !pages[index + direction]}
                      aria-label={`${direction === -1 ? '前移' : '后移'}第 ${page} 张`}
                      onClick={() => movePage(id, direction)}
                      className="min-h-11 min-w-11 rounded-control px-1 hover:enabled:bg-primary-light focus-visible:outline-primary disabled:opacity-40">
                      {direction === -1 ? '← 前移' : '后移 →'}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {overlapDialogOpen && duplicateInspections.length > 0 && (
        <PhotoOverlapDialog
          amountConflicts={amountConflicts}
          items={duplicateInspections.map(item => ({
            ...item,
            firstFile: pages[item.first - 1]!.file,
            secondFile: pages[item.second - 1]!.file,
            signaturePages: [item.first, item.second].filter(n => {
              const entry = entries[n - 1];
              return entry ? looksLikeSignaturePage(entry) : false;
            }),
          }))}
          total={pages.length}
          onCancel={() => setOverlapDialogOpen(false)}
          onContinueAll={() => { setOverlapDialogOpen(false); void openReviewFromResults(); }}
          onRemoveAndContinue={removeDuplicatesAndContinue}
        />
      )}
      {preview && <PhotoPreviewDialog page={preview} position={previewIndex + 1} total={pages.length}
        label={classified[previewIndex]!.label}
        summary={entries[previewIndex]!.blocks.find(block => block.text.trim())?.text.trim().split(/[\r\n]/, 1)[0]?.slice(0, 30)}
        busy={busy} onMove={movePage} onRemove={removePage} onClose={() => setPreviewId(null)} />}
      {atLimit && <p role="status" className="mt-2 text-auxiliary text-risk-info mobile:text-[14px] mobile:leading-6">{limitMessage || '已添加 10 页，已达上限'}</p>}
      {pages.some(page => page.error) && (
        <p className="mt-2 text-auxiliary text-risk-high mobile:text-[14px] mobile:leading-6">
          {pages.flatMap((page, index) => page.error ? [`第 ${index + 1} 张：${page.error}`] : []).join('；')}
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-risk-high mobile:text-[14px] mobile:leading-6">{error}</p>}
      {orderIssues.length > 0 && (
        <div ref={orderPanel} role="alert" className="mt-2 rounded-control bg-risk-medium-bg px-3 py-3 text-risk-medium mobile:text-[14px] mobile:leading-6">
          <h2 className="font-semibold">顺序需要核对</h2>
          {previousOrder && <p>已排序，但仍需人工确认：</p>}
          <ul className="my-1 list-disc pl-5">{orderIssues.map(issue => <li key={issue}>{issue}</li>)}</ul>
          {tailLabels && <p>{tailLabels}</p>}
          <p>请核对照片顺序，确认后再查看结果。</p>
          {sorted && <button type="button" aria-label="按识别页码自动排序照片" disabled={busy || numbersUnchanged} onClick={sortPages}
            className={`${footerAction} mt-2 bg-surface text-primary`}>按识别页码排序</button>}
          {suggested && (
            <>
              <p className="mt-1 text-auxiliary">{reason}</p>
              <button type="button" aria-label="按合同章节推测照片顺序" disabled={busy || unchanged} onClick={sortByChapter}
                className={`${footerAction} mt-2 bg-surface text-primary`}>按合同章节辅助排序</button>
              {unchanged && <p className="mt-1 text-auxiliary">无法进一步自动调整，请手动核对。</p>}
            </>
          )}
        </div>
      )}

      {overlapIssues.length > 0 && (
        <div ref={orderIssues.length ? undefined : orderPanel} role="status" className="mt-2 text-sm leading-6 text-amber-800">
          {overlapIssues.map(issue => <p key={issue}>{issue}</p>)}
          {!orderIssues.length && tailLabels && <p>{tailLabels}</p>}
        </div>
      )}

      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        disabled={atLimit || busy}
        onChange={event => void addPages(event.currentTarget, 'camera')}
      />

      <input ref={album} type="file" accept="image/*" hidden multiple disabled={atLimit || busy}
        onChange={event => void addPages(event.currentTarget, 'album')}
      />

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid w-full max-w-[640px] grid-cols-3 gap-2 px-4 py-3 sm:px-5 mobile:pb-[calc(0.75rem+64px)]">
          {partial && (
            <div className="col-span-3 flex flex-wrap items-center justify-between gap-x-2 text-[14px] leading-6">
              <p role="status">已识别 {successful} 页成功，{pages.length - successful} 页未完成</p>
              <button type="button" disabled={busy} onClick={requestReview}
                className={`${footerAction} bg-primary-light text-primary-dark mobile:w-full`}>
                先审查已识别 {successful} 页
              </button>
            </div>
          )}
          <button
            type="button"
            disabled={atLimit || busy}
            onClick={() => input.current?.click()}
            className={`${footerAction} border border-primary text-primary enabled:hover:bg-primary-light`}
          >
            拍照
          </button>
          <button type="button" disabled={atLimit || busy} onClick={() => album.current?.click()}
            className={`${footerAction} border border-primary text-primary enabled:hover:bg-primary-light`}>
            相册
          </button>
          <button
            type="button"
            disabled={!pages.length || busy}
            aria-describedby="photo-privacy"
            onClick={handlePrimary}
            className={`${footerAction} bg-primary text-surface enabled:hover:bg-primary-dark disabled:bg-gray-500 mobile:px-1`}
          >
            {action}
          </button>
        </div>
      </footer>
    </main>
  );
}
