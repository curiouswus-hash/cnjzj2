'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import PdfViewer, { type PdfViewerHandle } from '@/components/doc/PdfViewer';
import MockRiskPanel from '@/components/panel/MockRiskPanel';
import { extractDocIndex } from '@/lib/pdf/extract';
import { locateQuote } from '@/lib/pdf/locate';
import { useReviewStore } from '@/lib/store/review';
import type { TextBlock } from '@/lib/types';

type QuoteRange = ReturnType<typeof locateQuote>;
const isDevelopment = process.env.NODE_ENV === 'development';

export default function ReviewPage() {
  const fileBuffer = useReviewStore((state) => state.fileBuffer);
  const fileName = useReviewStore((state) => state.fileName);
  const pdfScale = useReviewStore((state) => state.pdfScale);
  const doc = useReviewStore((state) => state.docIndex);
  const viewerRef = useRef<PdfViewerHandle>(null);
  const [debug, setDebug] = useState(false);
  const [blocks, setBlocks] = useState<TextBlock[]>([]);
  const [activeRange, setActiveRange] = useState<QuoteRange>(null);
  const [quote, setQuote] = useState('');
  const [quoteResult, setQuoteResult] = useState<QuoteRange | undefined>();
  const [fullText, setFullText] = useState('');
  const [extractScale, setExtractScale] = useState(1);
  const [err, setErr] = useState('');

  useEffect(() => {
    setBlocks([]);
    setFullText('');
    setActiveRange(null);
    setQuote('');
    setQuoteResult(undefined);
  }, [fileBuffer]);

  useEffect(() => {
    if (!fileBuffer || !pdfScale) return;
    let alive = true;
    setErr('');

    extractDocIndex(fileBuffer, { scale: pdfScale, fileName })
      .then((doc) => {
        if (!alive) return;
        const state = useReviewStore.getState();
        if (state.fileBuffer !== fileBuffer || state.pdfScale !== pdfScale || state.fileName !== fileName) return;
        setBlocks(doc.blocks);
        setFullText(doc.fullText);
        setExtractScale(pdfScale);
        useReviewStore.setState({ docIndex: doc });
      })
      .catch((e) => {
        if (alive) setErr(String(e));
      });

    return () => { alive = false; };
  }, [fileBuffer, pdfScale, fileName]);

  function showDebugRange(range: QuoteRange) {
    setActiveRange(range);
    setQuoteResult(undefined);
  }

  if (fileBuffer === null) {
    return (
      <main className="grid min-h-dvh place-items-center px-4 py-8">
        <section className="w-full max-w-[640px] rounded-surface border border-border bg-surface p-6 text-center">
          <h1 className="text-heading-lg font-semibold text-primary-dark">请先上传文件</h1>
          <Link
            href="/"
            className="mt-4 inline-block rounded-control bg-primary px-4 py-2 font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            返回首页
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className={`mx-auto w-full px-4 pb-8 pt-5 ${isDevelopment ? 'max-w-7xl' : 'max-w-5xl'}`}>
      <h1 title={fileName} className="mx-2 mb-3 truncate text-heading-sm font-semibold text-primary-dark">
        {fileName}
      </h1>
      {isDevelopment && (
        <div className="border-b bg-white px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} />
              显示全部文字块
            </label>

            <button
              className="rounded border px-2 py-1"
              onClick={() => {
                const b = blocks[0];
                if (b) showDebugRange({ start: b.charStart, end: b.charEnd });
              }}
            >
              高亮第 1 块
            </button>

            <button
              className="rounded border px-2 py-1"
              onClick={() => {
                const b = blocks[blocks.length - 1];
                if (b) showDebugRange({ start: b.charStart, end: b.charEnd });
              }}
            >
              高亮最后 1 块
            </button>

            <button
              className="rounded border px-2 py-1"
              onClick={() => {
                const b = blocks.find((x) => x.page === 2) ?? blocks[0];
                if (b) showDebugRange({ start: b.charStart, end: b.charEnd });
              }}
            >
              高亮第 2 页首块
            </button>

            <button className="rounded border px-2 py-1" onClick={() => showDebugRange(null)}>
              清除
            </button>

            <span className="ml-auto text-gray-500">
              {blocks.length} 块 / {blocks.filter((b) => b.page === 1).length} 块在第 1 页
            </span>
          </div>
          <form
            className="mt-2 flex flex-wrap items-start gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!doc || !quote.trim()) return;

              const range = locateQuote(doc, quote);
              setActiveRange(range);
              setQuoteResult(range);
            }}
          >
            <label htmlFor="quote-input" className="sr-only">合同原文</label>
            <textarea
              id="quote-input"
              rows={2}
              value={quote}
              onChange={(event) => setQuote(event.target.value)}
              placeholder="粘贴合同原文"
              className="min-w-0 flex-1 resize-y rounded-control border border-border px-2 py-1 text-body placeholder:text-risk-info focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            />
            <button
              type="submit"
              disabled={!doc}
              className="rounded-control border border-border px-3 py-2 font-semibold text-primary-dark hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
            >
              定位
            </button>
            <p role="status" className={`basis-full empty:hidden ${quoteResult === null ? 'text-risk-high' : 'text-primary-dark'}`}>
              {quoteResult === null ? '未定位到' : quoteResult ? `命中，位置 ${quoteResult.start}–${quoteResult.end}` : null}
            </p>
          </form>
        </div>
      )}
      {err && <p role="alert" className="mx-2 mb-2 text-risk-high">文字层提取失败：{err}</p>}
      <div className={isDevelopment ? 'mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]' : undefined}>
        {isDevelopment && (
          <MockRiskPanel
            fileBuffer={fileBuffer}
            doc={doc}
            onRange={(range, blockId) => {
              showDebugRange(range);
              if (blockId) viewerRef.current?.scrollToBlock(blockId);
            }}
          />
        )}
        <PdfViewer
          ref={viewerRef}
          fileBuffer={fileBuffer}
          blocks={blocks}
          activeRange={activeRange}
          extractScale={extractScale}
          className={isDevelopment ? 'max-h-[60dvh] lg:col-start-1 lg:row-start-1 lg:max-h-[max(18rem,calc(100dvh-12rem))]' : undefined}
          debug={debug}
          onBlockClick={isDevelopment && fullText ? (b) => console.log(b.str) : undefined}
        />
      </div>
    </main>
  );
}
