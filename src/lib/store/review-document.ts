import type { DocIndex, ReviewFile, TextBlock } from '@/lib/types';

const activeFileKey = 'active-review-file';
const databaseName = 'pre-sign-review-cache';
const documentsStore = 'documents';

type StoredDocument = ReviewFile & { pageCount: number; textLength: number; imageBlocks?: TextBlock[] };

export function reviewCacheKey({ fileName, fileBuffer, image }: ReviewFile) {
  if (image) return `review:image:${image.id}`;
  return `review:${fileName}:${fileBuffer.byteLength}`;
}

export function rememberReviewFile(file: ReviewFile) {
  try {
    window.sessionStorage.setItem(activeFileKey, reviewCacheKey(file));
  } catch {
    // The current upload can still be reviewed if session storage is unavailable.
  }
}

function openDocumentsDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(documentsStore);
    request.onsuccess = () => {
      if (blocked) request.result.close();
      else resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Review document storage is blocked'));
    };
  });
}

async function accessDocuments<T>(mode: IDBTransactionMode, access: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openDocumentsDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(documentsStore, mode);
      const request = access(transaction.objectStore(documentsStore));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

export async function storeReviewDocument(file: ReviewFile, doc: DocIndex) {
  try {
    const document: StoredDocument = {
      ...file,
      pageCount: doc.pageCount,
      textLength: doc.fullText.length,
      ...(file.image && { imageBlocks: doc.blocks }),
    };
    await accessDocuments('readwrite', (store) => store.put(document, reviewCacheKey(file)));
  } catch {
    // The result can still be recovered after re-uploading the PDF.
  }
}

export async function readReviewDocument(file?: ReviewFile): Promise<StoredDocument | null> {
  try {
    const key = file ? reviewCacheKey(file) : window.sessionStorage.getItem(activeFileKey);
    if (!key) return null;
    const document = await accessDocuments<StoredDocument | undefined>('readonly', (store) => store.get(key));
    if (document?.fileBuffer instanceof ArrayBuffer && reviewCacheKey(document) === key) return document;
  } catch {
    // A missing or inaccessible PDF falls back to the upload flow.
  }
  return null;
}

export function rebuildDocIndex(document: StoredDocument, blocks: TextBlock[]): DocIndex | null {
  const { fileName, pageCount, textLength } = document;
  if (!Number.isSafeInteger(pageCount) || !Number.isSafeInteger(textLength) || textLength < 0) return null;

  // PDF extraction fills the gaps between blocks with line breaks.
  let fullText = '';
  for (const { str, charStart, charEnd } of blocks) {
    if (charStart < fullText.length || charEnd !== charStart + str.length || charEnd > textLength) return null;
    fullText += '\n'.repeat(charStart - fullText.length) + str;
  }
  fullText += '\n'.repeat(textLength - fullText.length);
  return { fileName, pageCount, fullText, blocks, ...(document.image && { source: 'image' as const }) };
}
