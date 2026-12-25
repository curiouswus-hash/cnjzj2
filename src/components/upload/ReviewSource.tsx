'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { readReviewSnapshot } from '@/lib/store/review-cache';
import { isReviewId, readReviewDocument } from '@/lib/store/review-document';

export function useSourceReviewId() {
  const params = useSearchParams();
  const id = params.get('reviewId');
  return params.get('from') === 'review' && id && isReviewId(id) ? id : null;
}

export function ReviewLinks({ id }: { id: string | null }) {
  const link = 'inline-flex min-h-11 items-center font-semibold text-primary-dark hover:underline';
  return (
    <nav className="flex flex-wrap gap-x-4 mobile:gap-x-3">
      {id && <Link href={`/review?id=${encodeURIComponent(id)}`} prefetch={false} className={link}>← 返回审查结果</Link>}
      <Link href="/" prefetch={false} className={link}>{id ? '返回首页' : '← 返回首页'}</Link>
    </nav>
  );
}

export function useReviewPrefill<T extends { error?: string }>(
  id: string | null, tripartiteOnly: boolean, readPdf: (file: File) => Promise<T>,
) {
  const [prefill, setPrefill] = useState<T>();
  const [message, setMessage] = useState('');
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!id || dismissed) return;
    let active = true;
    async function load(reviewId: string) {
      const stored = await readReviewDocument(reviewId);
      if (!active) return;
      if (!stored || stored.image) throw new Error();
      if (tripartiteOnly) {
        const snapshot = readReviewSnapshot(reviewId);
        if (!snapshot || snapshot.fileName !== stored.fileName || snapshot.fileSize !== stored.fileBuffer.byteLength) throw new Error();
        if (snapshot.plan.contractType !== 'tripartite') return;
      }
      const file = new File([stored.fileBuffer], stored.fileName, { type: 'application/pdf' });
      const parsed = await readPdf(file);
      if (parsed.error) throw new Error();
      if (active) setPrefill(parsed);
    }
    void load(id).catch(() => { if (active) setMessage('请手动上传文字版 PDF'); });
    return () => { active = false; };
  }, [id, tripartiteOnly, readPdf, dismissed]);

  return { prefill: dismissed ? undefined : prefill, message: dismissed ? '' : message, dismiss: () => setDismissed(true) };
}
