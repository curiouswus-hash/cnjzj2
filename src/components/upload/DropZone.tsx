'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import RecentReviews from '@/components/upload/RecentReviews';
import { openPdf } from './openPdf';

export default function DropZone({ title, meta }: { title: string; meta?: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const reading = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [error, setError] = useState('');

  async function readFile(file: File | undefined) {
    if (!file || reading.current) return;
    const looksPdf = file.type === 'application/pdf'
      || ((file.type === '' || file.type === 'application/octet-stream') && /\.pdf$/i.test(file.name));
    if (!looksPdf) {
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
      className="flex h-full w-full scroll-mt-8 flex-col"
    >
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="upload-title" className="text-heading-md font-semibold">{title}</h2>
        {meta && <span className="text-[13px] text-risk-info">{meta}</span>}
      </div>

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
        className={`group flex min-h-[200px] w-full flex-1 flex-col items-center justify-center gap-3 rounded-control border border-dashed px-5 py-7 text-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait mobile:min-h-[180px] ${
          isDragging ? 'border-primary bg-primary-light/60' : 'border-border bg-[#FAFCFC] hover:border-primary/50 hover:bg-primary-light/30'
        }`}
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-8 text-primary" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 16V4m-5 5 5-5 5 5M5 20h14" />
        </svg>
        <span id="upload-action" className="inline-flex min-h-11 items-center rounded-control bg-primary px-6 font-semibold text-surface group-hover:bg-primary-dark">
          {isReading ? '正在读取…' : '选择 PDF 文件'}
        </span>
        <span id="upload-instructions" className="text-[13px] text-risk-info">或把合同 PDF 拖到这里</span>
      </button>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p id="upload-privacy" className="max-w-[420px] grow basis-64 text-left text-auxiliary leading-6 text-risk-info">
          PDF 在本机解析，审查文字默认脱敏后发给模型；<span className="inline-block">拍照识别（最多 10 页）或扫描件识别（最多 80 页）</span><span className="inline-block">会发送未脱敏图片。</span>
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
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
          className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-primary hover:underline aria-disabled:opacity-50"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
            <path d="M3 7h4l2-3h6l2 3h4v13H3Z" /><circle cx="12" cy="13" r="4" />
          </svg>
          拍照或从相册选择
        </Link>
      </div>
      {error && <p role="alert" className="mt-3 text-risk-high">{error}</p>}
      <RecentReviews />
    </section>
  );
}
