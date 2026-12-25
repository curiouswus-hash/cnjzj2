import { conflictingOrphanAmount } from '@/lib/amount';
import type { DocIndex, PhotoPage, PhotoReviewFile, TextBlock } from '@/lib/types';
import { ocrPageSchema, type OcrBlock, type OcrPageMeta } from './blocks';
import { filterScreenNoise } from './noise';
import { photoAmountConflicts } from './order';

const maxPhotoEdge = 2000;
export const maxPhotoPages = 10;

export function pickPhotoFiles<T>(existingCount: number, files: readonly T[], max = maxPhotoPages) {
  const selected = files.slice(0, Math.max(0, max - existingCount));
  return { selected, exceeded: selected.length < files.length };
}

export type RecognizedPhoto = PhotoPage & {
  blocks: OcrBlock[];
  sourcePage?: number;
  filteredBlocks?: number;
  pageMeta?: OcrPageMeta;
};

export function needsEnhance(luminance: number): boolean {
  return luminance < 110;
}

function encodePhoto(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Unable to encode photo')), 'image/jpeg', 0.86);
  });
}

function averageBrightness(canvas: HTMLCanvasElement) {
  const sample = document.createElement('canvas');
  const scale = Math.min(1, 64 / Math.max(canvas.width, canvas.height));
  sample.width = Math.max(1, Math.round(canvas.width * scale));
  sample.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = sample.getContext('2d');
  if (!ctx) throw new Error('Photo canvas is unavailable');
  ctx.drawImage(canvas, 0, 0, sample.width, sample.height);
  const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i]! + data[i + 1]! + data[i + 2]!;
  return sum / (sample.width * sample.height * 3);
}

async function enhance(canvas: HTMLCanvasElement) {
  const output = document.createElement('canvas');
  output.width = canvas.width;
  output.height = canvas.height;
  const ctx = output.getContext('2d');
  if (!ctx) throw new Error('Photo canvas is unavailable');
  const hasFilter = typeof ctx.filter === 'string';
  if (hasFilter) ctx.filter = 'brightness(1.35) contrast(1.15)';
  ctx.drawImage(canvas, 0, 0);
  if (!hasFilter) {
    const pixels = ctx.getImageData(0, 0, output.width, output.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      for (let j = i; j < i + 3; j++) pixels.data[j] = pixels.data[j]! * 1.35 + 20;
    }
    ctx.putImageData(pixels, 0, 0);
  }
  return encodePhoto(output);
}

async function normalizePhoto(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(1, maxPhotoEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo canvas is unavailable');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);

    const blob = await encodePhoto(canvas);
    const luminance = averageBrightness(canvas);
    const enhancedBlob = needsEnhance(luminance) ? await enhance(canvas).catch(() => null) : null;
    return { blob, enhancedBlob, width, height, luminance };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const leadMinLength = 8;
export const leadCoverage = 0.8;
const compactLead = (text: string) => text.replace(/\s+/gu, '');

function leadTrigrams(text: string) {
  const chars = Array.from(text);
  const set = new Set<string>();
  for (let i = 0; i + 2 < chars.length; i++) set.add(chars[i]! + chars[i + 1]! + chars[i + 2]!);
  return set;
}

/** 页首 block 是否与上一页文字重复（覆盖率达阈值或整块被包含）。 */
export function isDuplicateOfPrevious(text: string, previousCompact: string) {
  const compact = compactLead(text);
  if (Array.from(compact).length < leadMinLength) return false;
  if (previousCompact.includes(compact)) return true;
  const grams = leadTrigrams(compact);
  const previous = leadTrigrams(previousCompact);
  if (!grams.size) return false;
  let common = 0;
  for (const gram of grams) if (previous.has(gram)) common++;
  return common / grams.size >= leadCoverage;
}

export function buildPhotoReview(
  pages: RecognizedPhoto[],
  failedPages: number[] = [],
  options: { fileName?: string; origin?: 'photo' | 'pdf-scan'; sourceFileName?: string; maxPages?: number } = {},
): { file: PhotoReviewFile; docIndex: DocIndex } {
  const [first, ...remaining] = pages;
  if (!first || pages.length + failedPages.length > (options.maxPages ?? maxPhotoPages)) throw new Error('Invalid photo page count');
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const fileName = options.fileName ?? `拍照合同-${date}_${time}`;
  const filteredBlocks = pages.reduce((sum, page) => sum + (page.filteredBlocks ?? 0), 0);
  const pageMetas = pages.map(page => page.pageMeta ?? null);
  const amountConflicts = photoAmountConflicts(pages.map(page => ({ blocks: page.blocks, meta: page.pageMeta })));
  const file: PhotoReviewFile = {
    fileName,
    fileBuffer: first.fileBuffer,
    image: {
      id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      ...(options.origin && { origin: options.origin }),
      ...(options.sourceFileName !== undefined && { sourceFileName: options.sourceFileName }),
      ...(pageMetas.some(Boolean) && { pageMetas }),
      sourcePages: pages.map((page, index) => page.sourcePage ?? index + 1),
      ...(amountConflicts.length > 0 && { amountConflicts }),
      width: first.width,
      height: first.height,
      additionalPages: remaining.map(({ fileBuffer, width, height }) => ({ fileBuffer, width, height })),
      ...(failedPages.length > 0 && { failedPages }),
      ...(options.origin !== 'pdf-scan' && { filteredBlocks }),
    },
  };

  let fullText = '';
  const textBlocks: TextBlock[] = [];
  for (const [pageIndex, { width, height, blocks }] of pages.entries()) {
    const page = pageIndex + 1;
    const previousCompact = pageIndex > 0
      ? pages[pageIndex - 1]!.blocks.map(({ text }) => compactLead(text)).join('') : '';
    let skipping = options.origin !== 'pdf-scan' && pageIndex > 0;
    for (const [index, { text, x, y, w, h }] of blocks.entries()) {
      if (skipping) {
        if (isDuplicateOfPrevious(text, previousCompact) || conflictingOrphanAmount(text, previousCompact)) continue;
        skipping = false;
      }
      if (textBlocks.length > 0) fullText += '\n';
      const charStart = fullText.length;
      fullText += text;
      textBlocks.push({
        id: `${page}-${index}`,
        str: text,
        page,
        rect: { page, x: x * width, y: y * height, w: w * width, h: h * height },
        charStart,
        charEnd: fullText.length,
      });
    }
  }
  return { file, docIndex: { fileName, pageCount: pages.length, fullText, blocks: textBlocks, source: 'image' } };
}

export class PhotoOcrError extends Error {
  constructor(message: 'OCR 接口失败' | 'OCR 识别超时' | '未识别到文字') {
    super(message);
  }
}

export async function recognizePhoto(file: File, signal: AbortSignal): Promise<RecognizedPhoto> {
  signal.throwIfAborted();
  const { blob, enhancedBlob, width, height } = await normalizePhoto(file);

  async function recognize(image: Blob) {
    signal.throwIfAborted();
    const imageBase64 = await readAsDataUrl(image);
    signal.throwIfAborted();
    let blocks: OcrBlock[];
    let pageMeta: OcrPageMeta | undefined;
    let filtered = 0;
    try {
      const response = await fetch('/api/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 }),
        signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const timeout = response.status === 504 || (typeof body?.error === 'string' && body.error.includes('超时'));
        throw new PhotoOcrError(timeout ? 'OCR 识别超时' : 'OCR 接口失败');
      }
      const data = await response.json();
      blocks = data.blocks;
      if (!Array.isArray(blocks)) throw new PhotoOcrError('OCR 接口失败');
      const page = ocrPageSchema.safeParse(data.page);
      if (page.success && page.data.kind) pageMeta = page.data;
      if (Number.isSafeInteger(data.filtered) && data.filtered >= 0) {
        filtered = data.filtered;
      } else if (data.filtered === undefined) {
        // 兼容未返回过滤计数、仍包含原始界面块的 OCR 响应。
        ({ blocks, filtered } = filterScreenNoise(blocks));
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof PhotoOcrError) throw error;
      throw new PhotoOcrError('OCR 接口失败');
    }
    if (!blocks.length) throw new PhotoOcrError('未识别到文字');
    return { blocks, filtered, pageMeta };
  }

  const { blocks, filtered, pageMeta } = await recognize(blob).catch(error => {
    signal.throwIfAborted();
    if (enhancedBlob && error instanceof PhotoOcrError && error.message === '未识别到文字') {
      return recognize(enhancedBlob);
    }
    throw error;
  });
  signal.throwIfAborted();
  return { fileBuffer: await blob.arrayBuffer(), width, height, blocks, filteredBlocks: filtered, ...(pageMeta && { pageMeta }) };
}

type PhotoResult =
  | { index: number; photo: RecognizedPhoto; error?: never }
  | { index: number; photo?: never; error: string };

export async function recognizePhotoBatch<T>(
  files: readonly T[],
  recognize: (file: T, signal: AbortSignal) => Promise<RecognizedPhoto>,
  onStatus: (result: PhotoResult) => void,
  signal: AbortSignal,
  limit = 2,
): Promise<PhotoResult[]> {
  signal.throwIfAborted();
  const results: PhotoResult[] = [];
  let next = 0;

  async function worker() {
    while (next < files.length) {
      signal.throwIfAborted();
      const index = next++;
      let result: PhotoResult;
      try {
        result = { index, photo: await recognize(files[index]!, signal) };
      } catch (cause) {
        signal.throwIfAborted();
        result = { index, error: cause instanceof PhotoOcrError ? cause.message : '读取/解码失败' };
      }
      signal.throwIfAborted();
      results[index] = result;
      onStatus(result);
    }
  }

  const concurrency = Math.min(files.length, limit >= 2 ? 2 : 1);
  await Promise.all(Array.from({ length: concurrency }, worker));
  signal.throwIfAborted();
  return results;
}
