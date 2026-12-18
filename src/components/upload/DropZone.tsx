'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import RecentReviews from '@/components/upload/RecentReviews';
import { openPdf } from './openPdf';

export default function DropZone({ title }: { title: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const reading = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [error, setError] = useState('');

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
      router.push(await openPdf(file));
    } catch {
      reading.current = false;
      setIsReading(false);
      setError('无法读取这个文件，请重新选择 PDF 文件。');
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
      id="upload"
      aria-labelledby="upload-title"
      className="scroll-mt-6 text-center"
    >
      <h2 id="upload-title" className="mb-5 text-[26px] font-bold tracking-tight mobile:text-[23px]">
        {title}
      </h2>

      <button
        type="button"
        aria-labelledby="upload-action"
        aria-describedby="upload-instructions upload-privacy"
        aria-busy={isReading}
        disabled={isReading}
        onClick={() => inputRef.current?.click()}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        className={`group flex w-full items-center justify-center gap-5 rounded-[18px] border-2 border-dashed px-5 py-9 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary disabled:cursor-wait mobile:flex-col mobile:gap-3 mobile:py-6 ${
          isDragging ? 'border-primary bg-primary-light' : 'border-primary/30 bg-primary-light/35 hover:border-primary hover:bg-primary-light/60'
        }`}
      >
        <svg aria-hidden="true" viewBox="0 0 48 48" className="size-12 text-primary" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 8a4 4 0 0 1 4-4h14l10 10v26a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4Z" fill="white" />
          <path d="M29 4v10h10M25 35V20m-6 6 6-6 6 6" />
        </svg>
        <span id="upload-action" className="inline-flex min-h-11 items-center rounded-control bg-primary px-6 font-semibold text-surface group-hover:bg-primary-dark">
          {isReading ? '正在读取…' : '选择 PDF 文件'}
        </span>
        <span id="upload-instructions" className="hidden text-risk-info [@media(min-width:901px)_and_(hover:hover)]:inline">也可以将 PDF 拖到这里</span>
      </button>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4 mobile:flex-col-reverse">
        <p id="upload-privacy" className="text-left text-auxiliary leading-6 text-risk-info mobile:text-center">
          PDF 文件在你的浏览器内解析，原始 PDF 不会上传。<br />
          扫描件 PDF 上传后可选择识别文字，最多识别前 10 页。<br />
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
        <Link
          href="/capture"
          aria-disabled={isReading || undefined}
          onClick={(event) => { if (reading.current) event.preventDefault(); }}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-primary/60 bg-surface px-4 py-2 font-semibold text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary aria-disabled:opacity-50 mobile:w-full"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
            <path d="M3 7h4l2-3h6l2 3h4v13H3Z" /><circle cx="12" cy="13" r="4" />
          </svg>
          纸质合同？拍张照
        </Link>
      </div>
      {error && <p role="alert" className="mt-3 text-risk-high">{error}</p>}
      <RecentReviews />
    </section>
  );
}
