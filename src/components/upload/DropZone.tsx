'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import { recognizePhoto } from '@/lib/ocr/photo';
import { useReviewStore } from '@/lib/store/review';
import { rememberReviewFile, storeReviewDocument } from '@/lib/store/review-document';

const examples = ['三方协议', '实习协议', '租房合同'];
const photoError = '没识别出文字，建议在光线充足处重拍，或直接上传 PDF';

export default function DropZone({ title }: { title: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const reading = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [error, setError] = useState('');
  const [showExampleNotice, setShowExampleNotice] = useState(false);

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

  async function readPhoto(file: File | undefined) {
    if (!file || reading.current) return;
    reading.current = true;
    setIsRecognizing(true);
    setError('');

    try {
      const { file: uploadedFile, docIndex } = await recognizePhoto(file);
      await storeReviewDocument(uploadedFile, docIndex);
      rememberReviewFile(uploadedFile);
      useReviewStore.getState().setPhoto(uploadedFile, docIndex);
      router.push('/review');
    } catch {
      reading.current = false;
      setIsRecognizing(false);
      setError(photoError);
    }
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
      className="mx-auto grid min-h-dvh w-full max-w-[640px] grid-rows-[1fr_auto_1fr] py-8"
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
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void readPhoto(file);
          }}
        />
        <button
          type="button"
          disabled={isReading || isRecognizing}
          onClick={() => photoInputRef.current?.click()}
          className="mb-1 rounded-control px-3 py-2 font-medium text-primary-dark enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-wait disabled:text-risk-info"
        >
          纸质合同？<span className="underline underline-offset-4">拍张照</span>
        </button>
        <p role="status" className="mb-2 flex items-center justify-center gap-2 text-risk-info empty:hidden">
          {isRecognizing && (
            <>
              <span aria-hidden="true" className="size-4 animate-spin rounded-[50%] border-2 border-primary/25 border-t-primary motion-reduce:animate-none" />
              正在识别…
            </>
          )}
        </p>
        {error && <p role="alert" className="mb-2 text-risk-high">{error}</p>}
        <p id="upload-privacy" className="text-auxiliary text-risk-info">
          PDF 在浏览器内解析。开始审查后会发送提取的合同文字。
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
