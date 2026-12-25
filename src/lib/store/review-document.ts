import type { DocIndex, ReviewFile, TextBlock } from '@/lib/types';

const activeFileKey = 'active-review-file';
const databaseName = 'pre-sign-review-cache';
const documentsStore = 'documents';
const photoDraftKey = 'photo-draft';

type StoredDocument = ReviewFile & { pageCount: number; totalPages?: number; textLength: number; imageBlocks?: TextBlock[] };
type PhotoDraft = { id: string; document: StoredDocument };

const pdfKey = (id: string) => `pdf:${id}`;

export function createReviewId() {
  const suffix = String(Math.floor(Math.random() * 10_000)).padStart(4, '0');
  return `${Date.now()}-${suffix}`;
}

export function isReviewId(id: string) {
  return /^\d+-\d{4}$/.test(id);
}

export function rememberReviewFile(id: string) {
  try {
    window.sessionStorage.setItem(activeFileKey, id);
  } catch {
    // The current upload can still be reviewed if session storage is unavailable.
  }
}

export function getActiveReviewId() {
  try {
    const id = window.sessionStorage.getItem(activeFileKey);
    if (id === null || isReviewId(id)) return id;
    window.sessionStorage.removeItem(activeFileKey);
  } catch {
    // The active document can still be selected by its URL.
  }
  return null;
}

function openDocumentsDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(databaseName, 2);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion === 0) {
        request.result.createObjectStore(documentsStore);
        return;
      }
      const store = request.transaction!.objectStore(documentsStore);
      const cursor = store.openCursor(IDBKeyRange.bound('review:', 'review;', false, true));
      cursor.onsuccess = () => {
        cursor.result?.delete();
        cursor.result?.continue();
      };
    };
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

function toStoredDocument(file: ReviewFile, doc: DocIndex): StoredDocument {
  return {
    ...file,
    pageCount: doc.pageCount,
    ...(doc.totalPages !== undefined && { totalPages: doc.totalPages }),
    textLength: doc.fullText.length,
  };
}

export async function storeReviewPhotoDraft(id: string, file: ReviewFile, doc: DocIndex) {
  try {
    const draft: PhotoDraft = { id, document: { ...toStoredDocument(file, doc), imageBlocks: doc.blocks } };
    await accessDocuments('readwrite', (store) => store.put(draft, photoDraftKey));
  } catch {
    // The current photo can still be reviewed in memory.
  }
}

export async function storeReviewDocument(id: string, file: ReviewFile, doc: DocIndex) {
  const document = toStoredDocument(file, doc);
  await accessDocuments('readwrite', (store) => store.put(document, pdfKey(id)));
}

export async function readReviewDocument(id: string, { draft = false } = {}): Promise<StoredDocument | null> {
  try {
    if (draft) {
      const pending = await accessDocuments<PhotoDraft | undefined>('readonly', (store) => store.get(photoDraftKey));
      if (pending?.id === id && pending.document?.fileBuffer instanceof ArrayBuffer) return pending.document;
    } else {
      const document = await accessDocuments<StoredDocument | undefined>('readonly', (store) => store.get(pdfKey(id)));
      if (document?.fileBuffer instanceof ArrayBuffer) return document;
    }
  } catch {
    // A missing or inaccessible document falls back to the upload flow.
  }
  return null;
}

function deleteMatchingDraft(store: IDBObjectStore, ids: string[]) {
  const draft: IDBRequest<PhotoDraft | undefined> = store.get(photoDraftKey);
  draft.onsuccess = () => {
    if (draft.result && ids.includes(draft.result.id)) store.delete(photoDraftKey);
  };
  return draft;
}

export async function removeReviewPhotoDraft(id: string) {
  await accessDocuments('readwrite', (store) => deleteMatchingDraft(store, [id]));
}

export async function removeReviewDocuments(ids: string[], includeDraft = true) {
  const [firstId, ...otherIds] = ids;
  if (!firstId) return;
  await accessDocuments('readwrite', (store) => {
    for (const id of ids) store.delete(`thumbnail:${id}`);
    for (const id of otherIds) store.delete(pdfKey(id));
    if (includeDraft) deleteMatchingDraft(store, ids);
    return store.delete(pdfKey(firstId));
  });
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
  const { totalPages } = document;
  return {
    fileName, pageCount, fullText, blocks,
    ...(document.image && { source: 'image' as const }),
    ...(totalPages !== undefined && { totalPages, truncated: totalPages > pageCount + (document.image?.failedPages?.length ?? 0) }),
  };
}
