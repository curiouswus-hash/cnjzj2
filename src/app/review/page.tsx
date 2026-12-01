'use client';

import Link from 'next/link';
import { useReviewStore } from '@/lib/store/review';

export default function ReviewPage() {
  const fileBuffer = useReviewStore((state) => state.fileBuffer);
  const fileName = useReviewStore((state) => state.fileName);

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-8">
      <section className="w-full max-w-[640px] rounded-surface border border-border bg-surface p-6 text-center">
        {fileBuffer === null ? (
          <>
            <h1 className="text-heading-lg font-semibold text-primary-dark">请先上传文件</h1>
            <Link
              href="/"
              className="mt-4 inline-block rounded-control bg-primary px-4 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              返回首页
            </Link>
          </>
        ) : (
          <>
            <h1 className="break-words text-heading-lg font-semibold text-primary-dark">已读取 {fileName}</h1>
            <p className="mt-2 text-risk-info">
              大小 {(fileBuffer.byteLength / 1024).toFixed(2)} KB，缓冲区 {fileBuffer.byteLength} 字节。
            </p>
          </>
        )}
      </section>
    </main>
  );
}
