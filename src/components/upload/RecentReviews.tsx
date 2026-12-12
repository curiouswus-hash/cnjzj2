'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { clearReviewHistory, listReviewHistory, removeReviewHistory, type ReviewHistoryEntry } from '@/lib/store/review-cache';

function formatRelative(savedAt: number, now = new Date()) {
  const date = new Date(savedAt);
  if (date.toDateString() === now.toDateString()) {
    const minutes = Math.max(0, Math.floor((now.getTime() - savedAt) / 60_000));
    if (minutes < 1) return '刚刚';
    return minutes < 60 ? `${minutes} 分钟前` : `${Math.floor(minutes / 60)} 小时前`;
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return '昨天';
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function FileName({ fileName }: { fileName: string }) {
  const extensionStart = fileName.lastIndexOf('.');
  const hasExtension = extensionStart > 0 && fileName.length - extensionStart <= 10;
  const stem = hasExtension ? fileName.slice(0, extensionStart) : fileName;
  const extension = hasExtension ? fileName.slice(extensionStart) : '';
  const characters = Array.from(stem);
  const prefix = characters.slice(0, -2).join('');
  const suffix = characters.slice(-2).join('') + extension;

  return (
    <span className="min-w-0" title={fileName}>
      <span className="sr-only">{fileName}</span>
      <span aria-hidden="true" className="flex">
        <span className="min-w-0 truncate">{prefix}</span>
        <span className="max-w-full shrink-0 truncate">{suffix}</span>
      </span>
    </span>
  );
}

export default function RecentReviews() {
  const [entries, setEntries] = useState<ReviewHistoryEntry[]>([]);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const refresh = () => setEntries(listReviewHistory());
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'review:index' || event.key === null) refresh();
    };
    refresh();
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);

  async function updateHistory(update: () => Promise<void>) {
    setIsUpdating(true);
    setError('');
    try {
      await update();
    } catch {
      setError('无法更新最近审查，请重试。');
    } finally {
      setEntries(listReviewHistory());
      setIsUpdating(false);
    }
  }

  if (entries.length === 0) return null;

  return (
    <section aria-labelledby="recent-reviews-title" className="mt-6 text-left">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 id="recent-reviews-title" className="text-heading-sm font-semibold text-primary-dark">最近审查</h2>
        <button
          type="button"
          disabled={isUpdating}
          onClick={() => { void updateHistory(clearReviewHistory); }}
          className="rounded-control px-3 py-1 text-auxiliary font-medium text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
        >
          清空
        </button>
      </div>
      {error && <p role="alert" className="mb-2 text-risk-high">{error}</p>}
      <ul className="divide-y divide-border rounded-surface border border-border bg-surface">
        {entries.map(({ id, fileName, savedAt, highCount }) => (
          <li key={id} className="group flex min-w-0 items-center hover:bg-primary-light first:rounded-t-surface last:rounded-b-surface">
            <Link
              href={`/review?id=${id}`}
              className="grid min-h-11 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_4rem_2.5rem] items-center gap-2 rounded-control py-2 pl-3 pr-1 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            >
              <FileName fileName={fileName} />
              <time dateTime={new Date(savedAt).toISOString()} className="whitespace-nowrap text-right text-auxiliary text-risk-info">
                {formatRelative(savedAt)}
              </time>
              <span className="justify-self-center">
                <span className="sr-only">{highCount > 0 ? `${highCount} 条高危结论` : '无高危结论'}</span>
                <span aria-hidden="true" className={`flex items-center gap-1 rounded-full px-1.5 text-auxiliary ${highCount > 0 ? 'bg-risk-high-bg font-semibold text-risk-high' : ''}`}>
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${highCount > 0 ? 'bg-risk-high' : 'bg-ink3'}`} />
                  {highCount > 0 && highCount}
                </span>
              </span>
            </Link>
            <button
              type="button"
              aria-label={`删除 ${fileName}`}
              disabled={isUpdating}
              onClick={() => { void updateHistory(() => removeReviewHistory(id)); }}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-heading-lg text-risk-info opacity-0 hover:bg-risk-high-bg hover:text-risk-high focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary group-hover:opacity-100 group-focus-within:opacity-100 mobile:opacity-100 [@media(hover:none)]:opacity-100 disabled:text-ink3"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
