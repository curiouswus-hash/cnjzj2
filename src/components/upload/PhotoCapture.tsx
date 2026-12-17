'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { buildPhotoReview, maxPhotoPages, recognizePhoto, type RecognizedPhoto } from '@/lib/ocr/photo';
import { useReviewStore } from '@/lib/store/review';
import { createReviewId, rememberReviewFile, storeReviewPhotoDraft } from '@/lib/store/review-document';

type CapturedPage = { id: number; file: File; status?: 'done' | 'failed' };

const footerAction = 'min-h-11 rounded-control px-3 py-2 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

function Thumbnail({ file, page }: { file: File; page: number }) {
  const [url, setUrl] = useState('');

  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);

  return url && <img src={url} width={80} height={80} alt={`第 ${page} 页照片`} className="block h-full w-full rounded-[4px] object-cover" />;
}

export default function PhotoCapture() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const nextPageId = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const [pages, setPages] = useState<CapturedPage[]>([]);
  const [recognizingPage, setRecognizingPage] = useState<number | null>(null);
  const [error, setError] = useState('');
  const isRecognizing = recognizingPage !== null;
  const atLimit = pages.length === maxPhotoPages;

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  function addPage(file: File | undefined) {
    if (!file || controller.current || atLimit) return;
    const page = { id: nextPageId.current++, file };
    setPages((current) => current.length < maxPhotoPages ? [...current, page] : current);
    setError('');
  }

  function removePage(id: number) {
    if (controller.current) return;
    setPages((current) => current.filter((page) => page.id !== id));
    setError('');
  }

  async function startRecognition() {
    if (!pages.length || controller.current) return;
    const run = new AbortController();
    controller.current = run;
    const { signal } = run;
    const recognized: RecognizedPhoto[] = [];
    const failedPages: number[] = [];
    let navigating = false;
    setError('');
    setPages((current) => current.map(({ id, file }) => ({ id, file })));

    try {
      for (const [index, page] of pages.entries()) {
        setRecognizingPage(index + 1);
        let status: CapturedPage['status'];
        try {
          recognized.push(await recognizePhoto(page.file, signal));
          status = 'done';
        } catch {
          signal.throwIfAborted();
          failedPages.push(index + 1);
          status = 'failed';
        }
        signal.throwIfAborted();
        setPages((current) => current.map((item) => item.id === page.id ? { ...item, status } : item));
      }

      if (!recognized.length) {
        setError('没有识别出文字，建议在光线充足处重拍');
        return;
      }

      const { file, docIndex } = buildPhotoReview(recognized, failedPages);
      const id = createReviewId();
      await storeReviewPhotoDraft(id, file, docIndex);
      signal.throwIfAborted();
      rememberReviewFile(id);
      useReviewStore.getState().setPhoto(id, file, docIndex);
      router.push(`/review?id=${id}`);
      navigating = true;
    } catch {
      if (!signal.aborted) setError('无法整理合同照片，请重试。');
    } finally {
      if (controller.current === run && !navigating) {
        controller.current = null;
        setRecognizingPage(null);
      }
    }
  }

  return (
    <main className="mx-auto min-h-dvh w-full max-w-[640px] px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-5 mobile:pb-[calc(8.5rem+env(safe-area-inset-bottom))]">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border pb-2">
        <h1 className="text-heading-lg font-semibold text-primary-dark">拍照合同</h1>
        {isRecognizing ? (
          <button type="button" onClick={() => controller.current?.abort()} className="inline-flex min-h-11 items-center rounded-control px-2 text-primary underline underline-offset-4">
            取消识别
          </button>
        ) : (
          <Link href="/" className="inline-flex min-h-11 items-center rounded-control px-2 text-primary underline underline-offset-4">
            返回上传
          </Link>
        )}
      </header>

      <p role="status" className="mb-3 flex flex-wrap gap-x-3 font-semibold tabular-nums text-primary-dark">
        <span>已拍 {pages.length} 页</span>
        {isRecognizing && <span>正在识别 {recognizingPage}/{pages.length}</span>}
      </p>
      {pages.length > 0 && (
        <ul aria-label="已拍页面" className="flex gap-2 overflow-x-auto overscroll-x-contain pb-2">
          {pages.map(({ id, file, status }, index) => {
            const page = index + 1;
            return (
              <li key={id} className="relative h-20 w-20 shrink-0 rounded-[4px] bg-risk-info-bg">
                <Thumbnail file={file} page={page} />
                <button
                  type="button"
                  aria-label={`删除第 ${page} 页`}
                  disabled={isRecognizing}
                  onClick={() => removePage(id)}
                  className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end rounded-[4px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  <span aria-hidden="true" className="grid h-5 w-5 place-items-center rounded-full bg-white text-[16px] leading-none text-gray-600 shadow-sm">×</span>
                </button>
                {status && (
                  <span
                    role="img"
                    aria-label={`第 ${page} 页识别${status === 'done' ? '成功' : '失败'}`}
                    className={`absolute bottom-1 right-1 grid h-5 w-5 place-items-center rounded-full text-[16px] font-semibold leading-none ${status === 'done' ? 'bg-success-bg text-success' : 'bg-risk-high-bg text-risk-high'}`}
                  >
                    {status === 'done' ? '✓' : '×'}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {atLimit && <p role="status" className="mt-2 text-auxiliary text-risk-info">一次最多 10 页，可先识别这批，之后再追加</p>}
      {error && <p role="alert" className="mt-2 text-risk-high">{error}</p>}
      <p id="photo-privacy" className="mt-4 text-auxiliary text-risk-info">拍照识别时，处理后的照片会发送至大模型服务，用于提取文字。隐私护盾默认开启，识别后的文字在审查前会在本机脱敏。</p>

      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          addPage(file);
        }}
      />

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid w-full max-w-[640px] grid-cols-2 gap-2 px-4 py-3 sm:px-5 mobile:pb-[calc(0.75rem+64px)]">
          <button
            type="button"
            disabled={atLimit || isRecognizing}
            onClick={() => input.current?.click()}
            className={`${footerAction} border border-primary text-primary enabled:hover:bg-primary-light`}
          >
            继续添加
          </button>
          <button
            type="button"
            disabled={!pages.length || isRecognizing}
            aria-describedby="photo-privacy"
            onClick={() => { void startRecognition(); }}
            className={`${footerAction} bg-primary text-surface enabled:hover:bg-primary-dark disabled:bg-gray-500`}
          >
            开始识别
          </button>
        </div>
      </footer>
    </main>
  );
}
