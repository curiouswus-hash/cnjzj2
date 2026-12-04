import type { DocIndex, PhotoReviewFile } from '@/lib/types';
import type { OcrBlock } from './blocks';

const maxPhotoEdge = 3000;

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

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function indexPhoto(file: PhotoReviewFile, blocks: OcrBlock[]): DocIndex {
  const { fileName, image: { width, height } } = file;
  let fullText = '';
  const textBlocks = blocks.map(({ text, x, y, w, h }, index) => {
    if (index > 0) fullText += '\n';
    const charStart = fullText.length;
    fullText += text;
    return {
      id: `1-${index}`,
      str: text,
      page: 1,
      rect: { page: 1, x: x * width, y: y * height, w: w * width, h: h * height },
      charStart,
      charEnd: fullText.length,
    };
  });
  return { fileName, pageCount: 1, fullText, blocks: textBlocks, source: 'image' };
}

export async function recognizePhoto(file: File) {
  const { blob, width, height } = await normalizePhoto(file);
  const response = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: await readAsDataUrl(blob) }),
  });
  if (!response.ok) throw new Error('Photo OCR failed');
  const { blocks } = await response.json() as { blocks: OcrBlock[] };
  if (!blocks?.length) throw new Error('No contract text found');

  const uploadedFile: PhotoReviewFile = {
    fileName: file.name || '合同照片',
    fileBuffer: await blob.arrayBuffer(),
    image: { id: crypto.getRandomValues(new Uint32Array(4)).join('-'), width, height },
  };
  return { file: uploadedFile, docIndex: indexPhoto(uploadedFile, blocks) };
}
