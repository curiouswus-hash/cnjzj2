import pdfjs, { type PDFPageProxy } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';

// pdfjs-dist 3.x is CommonJS; a default import keeps named exports working under
// both the Next.js bundler and Node's native ESM loader (used by node:test).
export const { renderTextLayer, Util } = pdfjs;
const { getDocument, GlobalWorkerOptions } = pdfjs;

const textByFile = new WeakMap<ArrayBuffer, Map<number, Promise<TextContent>>>();
const cancelledTextRead = new Error('PDF page text read cancelled');

export function getPdfPageTextContent(buffer: ArrayBuffer, page: PDFPageProxy, signal?: AbortSignal): Promise<TextContent> {
  if (signal?.aborted) return Promise.reject(cancelledTextRead);

  let pages = textByFile.get(buffer);
  if (!pages) {
    pages = new Map();
    textByFile.set(buffer, pages);
  }

  const { pageNumber } = page;
  const cached = pages.get(pageNumber);
  if (cached) {
    return cached.catch((error: unknown) => {
      // The worker that started the read may have closed while another consumer still needs it.
      if (error === cancelledTextRead) return getPdfPageTextContent(buffer, page, signal);
      throw error;
    });
  }

  const source = page.getTextContent({ includeMarkedContent: false });
  const read = signal ? new Promise<TextContent>((resolve, reject) => {
    const cancel = () => reject(cancelledTextRead);
    signal.addEventListener('abort', cancel, { once: true });
    void source.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  }) : source;

  const cachedRead = read.catch((error: unknown) => {
    pages.delete(pageNumber);
    throw error;
  });
  pages.set(pageNumber, cachedRead);
  return cachedRead;
}

export function loadPdfDocument(buffer: ArrayBuffer) {
  if (typeof window !== 'undefined') {
    GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';
  }

  // Keep the uploaded buffer available when PDF.js transfers its copy to the worker.
  return getDocument({
    data: buffer.slice(0),
    isEvalSupported: false,
    cMapUrl: '/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/standard_fonts/',
  });
}
