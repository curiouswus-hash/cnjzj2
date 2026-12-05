'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { buildPhotoReview, maxPhotoPages, recognizePhoto, type RecognizedPhoto } from '@/lib/ocr/photo';
import { useReviewStore } from '@/lib/store/review';
import { rememberReviewFile, storeReviewDocument } from '@/lib/store/review-document';

const examples = ['三方协议', '实习协议', '租房合同'];
const photoLimit = '建议分次上传，一次不要超过 5 页';
const photoAction = 'rounded-control border border-border px-3 py-2 font-medium text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';
type PhotoEntry = { file: File; result?: RecognizedPhoto; skipped?: true };

export default function DropZone({ title }: { title: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const photoController = useRef<AbortController | null>(null);
  const dragDepth = useRef(0);
  const reading = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [photoPages, setPhotoPages] = useState<PhotoEntry[]>([]);
  const [recognizingPage, setRecognizingPage] = useState<number | null>(null);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  const [photoCancelled, setPhotoCancelled] = useState(false);
  const [error, setError] = useState('');
  const [showExampleNotice, setShowExampleNotice] = useState(false);

  useEffect(() => () => {
    photoController.current?.abort();
    photoController.current = null;
  }, []);

  async function readFile(file: File | undefined) {
    if (!file || reading.current) return;
    if (file.type !== 'application/pdf') {
      setError('仅支持 PDF 文件，请选择或拖入 PDF 文件。');
      return;
    }

    reading.current = true;
    setIsReading(true);
    setError('');

    try {
      const uploadedFile = { fileName: file.name, fileBuffer: await file.arrayBuffer() };
      rememberReviewFile(uploadedFile);
      useReviewStore.getState().setFile(uploadedFile);
      router.push('/review');
    } catch {
      reading.current = false;
      setIsReading(false);
      setError('无法读取这个文件，请重新选择 PDF 文件。');
    }
  }

  async function readPhotos(pages: PhotoEntry[]) {
    if (pages.length === 0 || reading.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    photoController.current = controller;
    reading.current = true;
    setIsRecognizing(true);
    setFailedPage(null);
    setPhotoCancelled(false);
    setError('');

    const next = [...pages];
    try {
      for (const [index, page] of next.entries()) {
        if (page.result || page.skipped) continue;
        signal.throwIfAborted();
        setRecognizingPage(index + 1);
        try {
          const result = await recognizePhoto(page.file, signal);
          signal.throwIfAborted();
          next[index] = { ...page, result };
          setPhotoPages([...next]);
        } catch {
          signal.throwIfAborted();
          setFailedPage(index);
          return;
        }
      }

      setRecognizingPage(null);
      const recognized = next.flatMap(({ result }) => result ? [result] : []);
      if (recognized.length === 0) {
        setPhotoPages([]);
        setError('没有识别到可审查的文字，请重新拍照或上传 PDF。');
        return;
      }

      const { file: uploadedFile, docIndex } = buildPhotoReview(recognized);
      await storeReviewDocument(uploadedFile, docIndex);
      signal.throwIfAborted();
      rememberReviewFile(uploadedFile);
      useReviewStore.getState().setPhoto(uploadedFile, docIndex);
      router.push('/review');
    } catch {
      if (photoController.current !== controller) return;
      if (signal.aborted) setPhotoCancelled(true);
      else setError('无法整理合同照片，请重试。');
    } finally {
      if (photoController.current === controller) {
        photoController.current = null;
        reading.current = false;
        setIsRecognizing(false);
        setRecognizingPage(null);
      }
    }
  }

  function selectPhotos(files: File[]) {
    const first = files[0];
    if (!first || reading.current) return;
    if (failedPage !== null) {
      const next = photoPages.map((page, index) => index === failedPage ? { file: first } : page);
      setPhotoPages(next);
      void readPhotos(next);
      return;
    }
    if (photoPages.length + files.length > maxPhotoPages) {
      setError(photoLimit);
      return;
    }
    setError('');
    setPhotoPages([...photoPages, ...files.map((file) => ({ file }))]);
  }

  function skipFailedPage() {
    const next = photoPages.map((page, index): PhotoEntry => index === failedPage ? { ...page, skipped: true } : page);
    setPhotoPages(next);
    void readPhotos(next);
  }

  function handleDragEnter(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (!event.dataTransfer.types.includes('Files') || reading.current) return;

    // Descendants also receive drag events while the pointer stays inside the card.
    dragDepth.current += 1;
    setIsDragging(true);
  }

  function handleDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    if (reading.current) return;

    const { files } = event.dataTransfer;
    if (files.length > 1) {
      setError('每次只能上传一份 PDF 文件。');
      return;
    }

    void readFile(files[0]);
  }

  return (
    <section
      aria-labelledby="upload-title"
      className="mx-auto grid w-full max-w-[640px] flex-1 grid-rows-[1fr_auto_1fr] py-8"
    >
      <h1 id="upload-title" className="self-end pb-5 text-center text-heading-lg font-semibold text-primary-dark">
        {title}
      </h1>

      <button
        type="button"
        aria-labelledby="upload-action"
        aria-describedby="upload-instructions upload-privacy"
        aria-busy={isReading}
        disabled={isReading || isRecognizing}
        onClick={() => inputRef.current?.click()}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        className={`group flex w-full flex-col items-center gap-3 rounded-surface border-2 border-dashed px-5 py-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:cursor-wait ${
          isDragging ? 'border-primary bg-primary-light' : 'border-border bg-surface hover:border-primary'
        }`}
      >
        <span id="upload-action" className="rounded-control bg-primary px-5 py-2.5 font-semibold text-surface group-hover:bg-primary-dark">
          {isReading ? '正在读取…' : '选择 PDF 文件'}
        </span>
        <span id="upload-instructions" className="text-risk-info">也可以将 PDF 拖到这里</span>
      </button>

      <div className="pt-3 text-center">
        <p id="upload-privacy" className="mb-4 text-auxiliary text-risk-info">
          PDF 文件在你的浏览器内解析，原始 PDF 不会上传。<br />
          审查时，合同文字内容会发送至大模型服务进行分析。本站服务器不留存合同内容。
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void readFile(file);
          }}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          multiple={failedPage === null}
          hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            selectPhotos(files);
          }}
        />
        <p role="status" className="mb-2 text-risk-info empty:hidden">
          {isRecognizing
            ? recognizingPage === null ? '正在整理合同照片…' : `正在识别第 ${recognizingPage}/${photoPages.length} 页…`
            : failedPage === null && photoPages.length > 0
              ? `${photoCancelled ? '已取消识别。' : ''}已选 ${photoPages.length} 页`
              : null}
        </p>
        {failedPage !== null && (
          <p role="alert" className="mb-2 text-risk-high">第 {failedPage + 1} 页识别失败，可以单独重拍这一页或跳过</p>
        )}
        <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
          {isRecognizing ? (
            <button type="button" className={photoAction} onClick={() => photoController.current?.abort()}>取消</button>
          ) : failedPage !== null ? (
            <>
              <button type="button" className={photoAction} aria-describedby="photo-privacy" disabled={isReading} onClick={() => photoInputRef.current?.click()}>重拍第 {failedPage + 1} 页</button>
              <button type="button" className={photoAction} disabled={isReading} onClick={skipFailedPage}>跳过这一页</button>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-describedby="photo-privacy"
                disabled={isReading}
                onClick={() => {
                  if (photoPages.length >= maxPhotoPages) setError(photoLimit);
                  else photoInputRef.current?.click();
                }}
                className="rounded-control px-3 py-2 font-medium text-primary-dark enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
              >
                {photoPages.length > 0 ? '+ 继续添加一页' : <>纸质合同？<span className="underline underline-offset-4">拍张照</span></>}
              </button>
              {photoPages.length > 0 && (
                <button
                  type="button"
                  aria-describedby="photo-privacy"
                  disabled={isReading}
                  onClick={() => { void readPhotos(photoPages); }}
                  className="rounded-control bg-primary px-3 py-2 font-semibold text-surface enabled:hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                >
                  {photoCancelled ? '继续识别' : '开始识别'}
                </button>
              )}
            </>
          )}
        </div>
        {error && <p role="alert" className="mb-2 text-risk-high">{error}</p>}
        <p id="photo-privacy" className="text-auxiliary text-risk-info">
          拍照识别时，处理后的照片会发送至大模型服务，用于提取文字。
        </p>

        <ul aria-label="示例合同" className="mt-6 flex flex-wrap justify-center gap-2">
          {examples.map((example) => (
            <li key={example}>
              <button
                type="button"
                className="rounded-control border border-border bg-surface px-3 py-2 text-auxiliary font-medium text-primary-dark hover:border-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                onClick={() => setShowExampleNotice(true)}
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
        <p role="status" className="mt-2 text-auxiliary text-risk-info">
          {showExampleNotice ? '示例文件待接入' : ''}
        </p>
      </div>
    </section>
  );
}
