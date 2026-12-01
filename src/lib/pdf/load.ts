import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

export { Util } from 'pdfjs-dist';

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
