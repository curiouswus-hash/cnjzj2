'use client';

import type { PageViewport, TextLayerRenderTask } from 'pdfjs-dist';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RiskItem, TextBlock } from '@/lib/types';
import HighlightLayer from './HighlightLayer';
import { cancelPdfRenders, getPdfErrorMessage, INVALID_PDF_MESSAGE, usePdfDocument } from './usePdfDocument';

export type PdfViewerHandle = {
  scrollToPage: (page: number) => void;
  scrollToBlock: (blockId: string, revealViewer?: boolean) => void;
};

type RenderProgress = {
  viewports: PageViewport[];
  count: number;
  error?: string;
};

type Props = {
  fileBuffer: ArrayBuffer;
  blocks: TextBlock[];
  activeRange: RiskItem['quoteRange'];
  previewRanges: NonNullable<RiskItem['quoteRange']>[];
  extractScale: number;
  className?: string;
  debug?: boolean;
};

const skeletonClass = 'animate-pulse bg-risk-info-bg motion-reduce:animate-none';

const PdfViewer = forwardRef<PdfViewerHandle, Props>(function PdfViewer({ fileBuffer, blocks, activeRange, previewRanges, extractScale, className, debug }, ref) {
  const containerRef = useRef<HTMLElement>(null);
  const textLayersRef = useRef(new Map<HTMLDivElement, TextLayerRenderTask>());
  const [containerWidth, setContainerWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<RenderProgress>();
  const result = usePdfDocument(fileBuffer, attempt);
  const pdf = result?.status === 'ready' ? result : null;
  const scale = pdf && containerWidth > 0 ? Math.min(2, containerWidth / pdf.baseWidth) : null;
  const viewports = useMemo(() => pdf && scale !== null ? pdf.pages.map((page) => page.getViewport({ scale })) : [], [pdf, scale]);
  const scaleRatio = scale === null ? 1 : scale / extractScale;
  const currentProgress = progress?.viewports === viewports ? progress : undefined;
  const error = result?.status === 'error' ? result.message : currentProgress?.error;
  const renderedCount = currentProgress?.count ?? 0;

  useImperativeHandle(ref, () => ({
    scrollToPage(page) {
      if (!Number.isInteger(page) || page < 1) return;
      containerRef.current?.querySelector(`[data-page-number="${page}"]`)?.scrollIntoView({ block: 'start', inline: 'nearest' });
    },
    scrollToBlock(blockId, revealViewer = false) {
      const container = containerRef.current;
      const target = container?.querySelector(`[data-text-block-id="${CSS.escape(blockId)}"]`);
      if (!container || !target) return;
      if (revealViewer) container.scrollIntoView({ block: 'nearest', inline: 'nearest' });

      if (container.scrollHeight <= container.clientHeight) {
        if (revealViewer) target.scrollIntoView({ block: 'center', inline: 'nearest' });
        return;
      }

      const viewport = container.getBoundingClientRect();
      const block = target.getBoundingClientRect();
      container.scrollBy({
        top: block.top - viewport.top + (block.height - viewport.height) / 2,
        left: block.left - viewport.left + (block.width - viewport.width) / 2,
      });
    },
  }), []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!pdf || viewports.length === 0) return;

    const canvases = containerRef.current?.querySelectorAll<HTMLCanvasElement>('.page > canvas');
    const textLayers = textLayersRef.current;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    let cancelled = false;

    const renderPages = async () => {
      try {
        const { getPdfPageTextContent, renderTextLayer } = await import('@/lib/pdf/load');
        for (const [index, page] of pdf.pages.entries()) {
          if (cancelled) return;

          const canvas = canvases?.[index];
          const viewport = viewports[index];
          const canvasContext = canvas?.getContext('2d');
          if (!canvas || !viewport || !canvasContext) throw new Error('PDF canvas is unavailable');

          canvas.width = Math.ceil(viewport.width * pixelRatio);
          canvas.height = Math.ceil(viewport.height * pixelRatio);
          const task = page.render({
            canvasContext,
            viewport,
            transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
          });
          pdf.renderTasks.add(task);

          try {
            await task.promise;
          } finally {
            pdf.renderTasks.delete(task);
          }
          if (cancelled) return;

          const textLayerDiv = document.createElement('div');
          try {
            const tc = await getPdfPageTextContent(fileBuffer, page, pdf.textReadSignal);
            if (cancelled) return;

            textLayerDiv.className = 'textLayer';
            textLayerDiv.style.setProperty('--scale-factor', String(viewport.scale));
            canvas.after(textLayerDiv);
            const textTask = renderTextLayer({ textContentSource: tc, container: textLayerDiv, viewport });
            textLayers.set(textLayerDiv, textTask);
            await textTask.promise;
          } catch {
            // Keep the canvas visible if the PDF's text layer fails to render.
            textLayerDiv.remove();
            textLayers.delete(textLayerDiv);
          }

          if (!cancelled) setProgress({ viewports, count: index + 1 });
        }
      } catch (renderError) {
        if (!cancelled) setProgress({ viewports, count: 0, error: getPdfErrorMessage(renderError) });
      }
    };

    void renderPages();
    return () => {
      cancelled = true;
      cancelPdfRenders(pdf.renderTasks);
      for (const [element, task] of textLayers) {
        task.cancel();
        element.remove();
      }
      textLayers.clear();
    };
  }, [fileBuffer, pdf, viewports]);

  return (
    <section ref={containerRef} aria-label="PDF 预览" className={`w-full min-w-0 overflow-x-auto px-2 pb-3 pt-2 ${className ?? ''}`}>
      {error ? (
        <div className="rounded-surface border border-border bg-surface px-5 py-8 text-center">
          <p role="alert" className="font-semibold text-risk-high">{error}</p>
          {error !== INVALID_PDF_MESSAGE && (
            <button
              type="button"
              className="mt-4 rounded-control bg-primary px-4 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={() => setAttempt((value) => value + 1)}
            >
              重试
            </button>
          )}
        </div>
      ) : viewports.length === 0 ? (
        <div role="status" className="mx-auto w-full max-w-[640px]">
          <span className="sr-only">正在加载 PDF</span>
          <div aria-hidden="true" className={`aspect-[1/1.414] w-full shadow-sm ${skeletonClass}`} />
        </div>
      ) : (
        <>
          <div aria-busy={renderedCount < viewports.length} className="mx-auto flex w-max flex-col items-center gap-[18px]">
            {viewports.map((viewport, index) => (
              <div
                key={index + 1}
                data-page-number={index + 1}
                className="page relative isolate shrink-0 bg-white shadow-sm"
                style={{ width: viewport.width, height: viewport.height }}
              >
                <canvas
                  role="img"
                  aria-label={`第 ${index + 1} 页`}
                  className="absolute left-0 top-0 z-0 h-full w-full"
                />
                <HighlightLayer
                  blocks={blocks}
                  page={index + 1}
                  activeRange={activeRange}
                  previewRanges={previewRanges}
                  scaleRatio={scaleRatio}
                  debug={debug}
                />
                {index >= renderedCount && <div aria-hidden="true" className={`absolute inset-0 ${skeletonClass}`} />}
              </div>
            ))}
          </div>
          {pdf && pdf.pageCount > viewports.length && (
            <p className="mt-4 text-center text-auxiliary text-risk-info">仅预览前 {viewports.length} 页，共 {pdf.pageCount} 页。</p>
          )}
        </>
      )}
    </section>
  );
});

export default PdfViewer;
