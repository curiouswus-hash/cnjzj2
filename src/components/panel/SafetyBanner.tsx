'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { SafetyAlert, SafetyReport } from '@/lib/safety/scam-check';

type Props = {
  report: SafetyReport;
  onLocateRange?: (range: { start: number; end: number }) => void;
};

function SafetyQuote({ quote, quoteRange, onLocateRange }: Pick<SafetyAlert, 'quote' | 'quoteRange'> & Pick<Props, 'onLocateRange'>) {
  const ref = useRef<HTMLQuoteElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || expanded) return;
    const observer = new ResizeObserver(() => setClipped(element.scrollHeight > element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, quote]);

  return (
    <div className="my-1.5 flex items-center gap-2 rounded-control bg-quote pl-2.5">
      <div className="min-w-0 flex-1 py-1.5">
        <blockquote ref={ref} className={`whitespace-pre-wrap border-l-2 border-quote-line pl-2 [overflow-wrap:anywhere] ${expanded ? '' : 'line-clamp-3'}`}>
          {quote}
        </blockquote>
        {(expanded || clipped) && (
          <button type="button" className="min-h-11 px-2 font-semibold text-primary hover:underline"
            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起引句' : '展开引句'}
          </button>
        )}
      </div>
      {quoteRange && onLocateRange && (
        <button type="button" onClick={() => onLocateRange(quoteRange)}
          className="min-h-11 shrink-0 rounded-control px-2.5 font-semibold text-primary hover:bg-primary-light">
          看原文
        </button>
      )}
    </div>
  );
}

export default function SafetyBanner({ report, onLocateRange }: Props) {
  const titleId = useId();
  const { alerts, high, medium, checked } = report;

  if (!alerts.length) {
    return (
      <div className="mx-3 mb-2 mt-1 flex flex-wrap items-center justify-between gap-x-2 rounded-control bg-success-bg px-3 text-auxiliary text-success">
        <p role="status" className="py-1.5 font-semibold">安全体检：未发现常见招聘/租房陷阱</p>
        <details className="open:w-full">
          <summary className="min-h-11 cursor-pointer py-3 hover:underline">已检查哪些</summary>
          <p className="pb-2">{checked.join('、')}</p>
        </details>
      </div>
    );
  }

  return (
    <section role="region" aria-labelledby={titleId}
      className="mx-3 mb-3 mt-1 overflow-hidden rounded-surface border border-amber-200 text-[13px] leading-5">
      <header className="flex gap-2 bg-risk-medium-bg px-3 py-2.5 text-risk-medium">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 size-5 shrink-0">
          <path d="M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5L12 2ZM12 7v5m0 4h.01" />
        </svg>
        <div>
          <h3 id={titleId} className="text-heading-sm font-bold mobile:text-body">安全提醒：发现 {high + medium} 条疑似招聘/租房陷阱</h3>
          <p className="text-auxiliary">疑似，请核实；不构成法律意见</p>
        </div>
      </header>
      <ol className="divide-y divide-border px-3">
        {alerts.slice(0, 5).map(({ id, severity, title, reason, quote, quoteRange, suggestion }) => (
          <li key={id} className="py-3">
            <h4 className="mb-1 text-body font-semibold">
              <span className={`mr-1.5 inline-block rounded-[4px] px-1.5 text-auxiliary ${severity === 'high' ? 'bg-risk-high-bg text-risk-high' : 'bg-risk-medium-bg text-risk-medium'}`}>
                {severity === 'high' ? '高度警惕' : '需要核实'}
              </span>
              {title}
            </h4>
            <p className="text-risk-info">{reason}</p>
            <SafetyQuote quote={quote} quoteRange={quoteRange} onLocateRange={onLocateRange} />
            <p>{suggestion}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
