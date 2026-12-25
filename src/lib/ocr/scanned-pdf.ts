'use client';

import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DocIndex, PhotoReviewFile } from '@/lib/types';
import { parseOcrPage } from './blocks';
import { buildPhotoReview, readAsDataUrl, type RecognizedPhoto } from './photo';

export const maxScannedPdfPages = 80;

export class ScannedPdfError extends Error {
  constructor(message: string, readonly page?: number) {
    super(message);
  }
}

export type ScanProgress = { page: number; total: number; stage: 'render' | 'ocr' };
export type ScannedPdfResult = {
  file: PhotoReviewFile;
  docIndex: DocIndex;
  totalPages: number;
  scannedPages: number;
  truncated: boolean;
};

type ScanOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
  maxPages?: number;
};

export function scanFileName(fileName: string) {
  const clean = fileName.trim().replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\r\n]/g, '').trim();
  return `扫描件-${Array.from(clean).slice(0, 40).join('') || '合同'}`;
}

export function buildScannedPdfReview(pages: RecognizedPhoto[], totalPages: number, fileName: string, failedPages: number[] = []) {
  if (totalPages <= 0 || !pages.length) throw new ScannedPdfError('这份 PDF 没有可识别的页面。');
  if (pages.length + failedPages.length > maxScannedPdfPages) {
    throw new ScannedPdfError(`扫描件最多识别前 ${maxScannedPdfPages} 页。`);
  }
  const { file, docIndex } = buildPhotoReview(pages, failedPages, {
    fileName: scanFileName(fileName), origin: 'pdf-scan', sourceFileName: fileName, maxPages: maxScannedPdfPages,
  });
  return {
    file,
    docIndex: { ...docIndex, totalPages, pageCount: pages.length, truncated: totalPages > pages.length + failedPages.length },
  };
}

async function renderPage(pdf: PDFDocumentProxy, number: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  const page = await pdf.getPage(number);
  try {
    signal?.throwIfAborted();
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.max(1, 1800 / Math.max(base.width, base.height)));
    const viewport = page.getViewport({ scale });
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ScannedPdfError('无法创建扫描页画布。', number);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const task = page.render({ canvasContext: ctx, viewport });
    const cancel = () => task.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      await task.promise;
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    signal?.throwIfAborted();
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((jpeg) => jpeg?.type === 'image/jpeg'
        ? resolve(jpeg) : reject(new ScannedPdfError('无法生成扫描页图片。', number)), 'image/jpeg', 0.92);
    });
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    page.cleanup();
    canvas.width = canvas.height = 0;
  }
}

function waitForRetry(signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, 600);
    function cancel() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

async function recognizePage(pdf: PDFDocumentProxy, page: number, total: number, { signal, onProgress }: ScanOptions) {
  // Reuse this page's JPEG on an OCR retry, without keeping earlier data URLs in memory.
  let image: Awaited<ReturnType<typeof renderPage>> | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    signal?.throwIfAborted();
    try {
      if (!image) {
        onProgress?.({ page, total, stage: 'render' });
        image = await renderPage(pdf, page, signal);
      }
      const { blob, width, height } = image;
      signal?.throwIfAborted();
      const imageBase64 = await readAsDataUrl(blob);
      signal?.throwIfAborted();
      onProgress?.({ page, total, stage: 'ocr' });
      signal?.throwIfAborted();
      const response = await fetch('/api/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }), signal,
      });
      if (!response.ok) throw new Error('扫描件识别失败');
      const { blocks, page: pageMeta } = parseOcrPage(await response.text());
      if (!blocks.length) throw new Error('未识别到文字');
      return { fileBuffer: await blob.arrayBuffer(), width, height, blocks, pageMeta };
    } catch {
      signal?.throwIfAborted();
      if (attempt === 0) await waitForRetry(signal);
    }
  }
  throw new ScannedPdfError(`第 ${page} 页识别失败，请重试；也可以改用拍照上传这一页。`, page);
}

export async function recognizeScannedPdf(
  buffer: ArrayBuffer, fileName: string, opts: ScanOptions = {},
): Promise<ScannedPdfResult> {
  const { signal, maxPages = maxScannedPdfPages } = opts;
  signal?.throwIfAborted();
  const { loadPdfDocument } = await import('@/lib/pdf/load');
  signal?.throwIfAborted();
  const loading = loadPdfDocument(buffer);
  let pdf: PDFDocumentProxy;
  try {
    pdf = await loading.promise;
  } catch {
    await loading.destroy();
    signal?.throwIfAborted();
    throw new ScannedPdfError('无法打开扫描件，请检查 PDF 后重试。');
  }
  try {
    signal?.throwIfAborted();
    const totalPages = pdf.numPages;
    const limit = Math.min(totalPages, maxScannedPdfPages, Math.floor(maxPages));
    const pages: RecognizedPhoto[] = [];
    const failedPages: number[] = [];
    for (let page = 1; page <= limit; page++) {
      try {
        pages.push({ ...(await recognizePage(pdf, page, limit, opts)), sourcePage: page });
      } catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof ScannedPdfError)) throw error;
        failedPages.push(page);
        if (failedPages.length >= 3) {
          throw new ScannedPdfError(`第 ${page} 页识别失败，且失败页已达 3 页，已停止识别；请重试或改用文字版 PDF。`, page);
        }
      }
    }
    signal?.throwIfAborted();
    if (!pages.length) throw new ScannedPdfError('没有识别出可用的页面，请重试或改用文字版 PDF。');
    return {
      ...buildScannedPdfReview(pages, totalPages, fileName, failedPages),
      totalPages, scannedPages: pages.length, truncated: totalPages > pages.length + failedPages.length,
    };
  } finally {
    await pdf.destroy();
  }
}
