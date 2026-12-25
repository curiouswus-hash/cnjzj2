import * as pdfjsModule from 'pdfjs-dist';
import type { PDFPageProxy, PDFWorker } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';

// pdfjs-dist 3.x ships CommonJS: the Next.js bundle exposes its exports on the
// module namespace, while Node's native ESM loader (node:test) exposes them on
// `default`. Support both so PDF viewing and tests use the same module.
const pdfjs = ((pdfjsModule as unknown as { default?: typeof pdfjsModule }).default
  ?? pdfjsModule) as typeof pdfjsModule;
const { getDocument, GlobalWorkerOptions, renderTextLayer, Util } = pdfjs;
export { renderTextLayer, Util };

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

if (typeof window !== 'undefined') GlobalWorkerOptions.workerSrc = '/pdf.worker.min.js';

export async function createPdfWorker(signal?: AbortSignal) {
  if (signal?.aborted) return null;
  const worker = new pdfjs.PDFWorker();
  try {
    // Destroying a PDF.js 3 worker during its handshake rejects its readiness promise.
    await worker.promise;
  } catch (error) {
    worker.destroy();
    throw error;
  }
  if (signal?.aborted) {
    worker.destroy();
    return null;
  }
  signal?.addEventListener('abort', () => worker.destroy(), { once: true });
  return worker;
}

export function loadPdfDocument(buffer: ArrayBuffer, options: { worker?: PDFWorker; offline?: boolean } = {}) {
  // Keep the uploaded buffer available when PDF.js transfers its copy to the worker.
  return getDocument({
    data: buffer.slice(0),
    isEvalSupported: false,
    worker: options.worker,
    // Local templates must not trigger secondary font or character-map downloads.
    ...(!options.offline && {
      cMapUrl: '/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/standard_fonts/',
    }),
  });
}
