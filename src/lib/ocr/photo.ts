import type { DocIndex, PhotoPage, PhotoReviewFile, TextBlock } from '@/lib/types';
import type { OcrBlock } from './blocks';

const maxPhotoEdge = 3000;
export const maxPhotoPages = 10;
export type RecognizedPhoto = PhotoPage & { blocks: OcrBlock[] };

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

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Unable to encode photo')), 'image/jpeg', 0.94);
    });
    return { blob, width, height };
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

export function buildPhotoReview(
  pages: RecognizedPhoto[],
  failedPages: number[] = [],
  options: { fileName?: string; origin?: 'photo' | 'pdf-scan'; sourceFileName?: string } = {},
): { file: PhotoReviewFile; docIndex: DocIndex } {
  const [first, ...remaining] = pages;
  if (!first || pages.length + failedPages.length > maxPhotoPages) throw new Error('Invalid photo page count');
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const fileName = options.fileName ?? `拍照合同-${date}_${time}`;
  const file: PhotoReviewFile = {
    fileName,
    fileBuffer: first.fileBuffer,
    image: {
      id: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      ...(options.origin && { origin: options.origin }),
      ...(options.sourceFileName !== undefined && { sourceFileName: options.sourceFileName }),
      width: first.width,
      height: first.height,
      additionalPages: remaining.map(({ fileBuffer, width, height }) => ({ fileBuffer, width, height })),
      ...(failedPages.length > 0 && { failedPages }),
    },
  };

  let fullText = '';
  const textBlocks: TextBlock[] = [];
  for (const [pageIndex, { width, height, blocks }] of pages.entries()) {
    const page = pageIndex + 1;
    for (const [index, { text, x, y, w, h }] of blocks.entries()) {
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

export async function recognizePhoto(file: File, signal: AbortSignal): Promise<RecognizedPhoto> {
  signal.throwIfAborted();
  const { blob, width, height } = await normalizePhoto(file);
  signal.throwIfAborted();
  const response = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: await readAsDataUrl(blob) }),
    signal,
  });
  if (!response.ok) throw new Error('Photo OCR failed');
  const { blocks } = await response.json() as { blocks: OcrBlock[] };
  if (!blocks?.length) throw new Error('No contract text found');

  return { fileBuffer: await blob.arrayBuffer(), width, height, blocks };
}
