import { useReviewStore } from '@/lib/store/review';
import { createReviewId, rememberReviewFile } from '@/lib/store/review-document';

export async function openPdf(file: File, signal?: AbortSignal) {
  const fileBuffer = await file.arrayBuffer();
  signal?.throwIfAborted();
  const id = createReviewId();
  rememberReviewFile(id);
  useReviewStore.getState().setFile(id, { fileName: file.name, fileBuffer });
  return `/review?id=${id}`;
}
