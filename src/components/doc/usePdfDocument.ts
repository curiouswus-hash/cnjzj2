import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useState } from 'react';

export const INVALID_PDF_MESSAGE = '文件已损坏或不是有效的 PDF';

type PdfLoadResult =
  | {
    status: 'ready';
    pages: PDFPageProxy[];
    pageCount: number;
    baseWidth: number;
    renderTasks: Set<RenderTask>;
    textReadSignal: AbortSignal;
  }
  | { status: 'error'; message: string };

export function getPdfErrorMessage(error: unknown) {
  return error instanceof Error && error.name === 'InvalidPDFException'
    ? INVALID_PDF_MESSAGE
    : '加载失败，请重试';
}

export function cancelPdfRenders(tasks: Set<RenderTask>) {
  for (const task of tasks) task.cancel();
  tasks.clear();
}

export function usePdfDocument(fileBuffer: ArrayBuffer, attempt: number, pageLimit: number | null) {
  const [result, setResult] = useState<{ fileBuffer: ArrayBuffer; attempt: number; pageLimit: number; value: PdfLoadResult }>();

  useEffect(() => {
    if (pageLimit === null) return;
    const limit = pageLimit;
    let disposed = false;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let pdf: PDFDocumentProxy | undefined;
    const renderTasks = new Set<RenderTask>();
    const textReadController = new AbortController();

    function releaseDocument() {
      textReadController.abort();
      cancelPdfRenders(renderTasks);
      const destruction = pdf ? pdf.destroy() : loadingTask?.destroy();
      pdf = undefined;
      loadingTask = undefined;
      void destruction?.catch(() => {});
    }

    async function loadDocument() {
      try {
        const { loadPdfDocument } = await import('@/lib/pdf/load');
        if (disposed) return;

        loadingTask = loadPdfDocument(fileBuffer);
        pdf = await loadingTask.promise;
        if (disposed) return;

        const pageCount = pdf.numPages;
        const pages: PDFPageProxy[] = [];
        for (let number = 1; number <= Math.min(pageCount, limit); number += 1) {
          pages.push(await pdf.getPage(number));
          if (disposed) return;
        }

        const baseWidth = pages[0]?.getViewport({ scale: 1 }).width;
        if (!baseWidth) throw new Error('PDF has no measurable first page');
        setResult({
          fileBuffer,
          attempt,
          pageLimit: limit,
          value: { status: 'ready', pages, pageCount, baseWidth, renderTasks, textReadSignal: textReadController.signal },
        });
      } catch (error) {
        if (disposed) return;
        releaseDocument();
        setResult({ fileBuffer, attempt, pageLimit: limit, value: { status: 'error', message: getPdfErrorMessage(error) } });
      }
    }

    void loadDocument();
    return () => {
      disposed = true;
      releaseDocument();
    };
  }, [fileBuffer, attempt, pageLimit]);

  return result?.fileBuffer === fileBuffer && result.attempt === attempt && result.pageLimit === pageLimit ? result.value : null;
}
