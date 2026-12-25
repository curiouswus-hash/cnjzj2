'use client';

import ModuleHeader from './ModuleHeader';
import { useEffect, useId, useRef, useState } from 'react';
import { isPartialReview, noSafetyAlerts, type ReviewCoverage } from '@/lib/review-summary';
import type { SafetyAlert, SafetyReport } from '@/lib/safety/scam-check';

type Props = {
  coverage?: ReviewCoverage;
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
    <div className="my-1.5 flex items-center gap-2 rounded-control border border-border/70 bg-quote/70 pl-2.5">
      <div className="min-w-0 flex-1 py-1.5">
        <blockquote ref={ref} className={`whitespace-pre-wrap border-l-2 border-quote-line pl-2 [overflow-wrap:anywhere] ${expanded ? '' : 'line-clamp-3'}`}>
          {quote}
        </blockquote>
        {(expanded || clipped) && (
          <button data-compact type="button" className="h-7 rounded-control text-[12px] leading-none px-2 font-semibold text-primary hover:underline"
            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起引句' : '展开引句'}
          </button>
        )}
      </div>
      {quoteRange && onLocateRange && (
        <button data-compact type="button" onClick={() => onLocateRange(quoteRange)}
          className="h-8 text-[12px] leading-none shrink-0 rounded-control px-2.5 font-semibold text-primary hover:bg-primary-light">
          看原文
        </button>
      )}
    </div>
  );
}

function AlertList({ items, onLocateRange }: { items: SafetyAlert[] } & Pick<Props, 'onLocateRange'>) {
  return (
    <ol className="divide-y divide-border px-3">
      {items.map(({ id, severity, title, reason, quote, quoteRange, suggestion }) => (
        <li key={id} className="py-3 [overflow-wrap:anywhere]">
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
  );
}

export default function SafetyBanner({ report, coverage, onLocateRange }: Props) {
  const titleId = useId();
  const { alerts, checked } = report;
  const remaining = alerts.slice(5);

  if (!alerts.length) {
    return (
      <div className={`mx-3 mb-3 flex flex-wrap items-center justify-between gap-x-1 rounded-control px-3 text-auxiliary mobile:px-2 mobile:text-[14px] mobile:leading-6 ${
        isPartialReview(coverage) ? 'bg-risk-medium-bg text-risk-medium' : 'bg-success-bg text-success'
      }`}>
        <p role="status" className="py-1.5 font-semibold mobile:py-1">{noSafetyAlerts(coverage)}</p>
        <details className="open:w-full">
          <summary data-compact className="h-8 cursor-pointer py-1.5 text-[12px] leading-5 hover:underline">已检查哪些</summary>
          <p className="pb-2">{checked.join('、')}</p>
        </details>
      </div>
    );
  }

  return (
    <section role="region" aria-labelledby={titleId}
      className="mx-3 mb-3 overflow-hidden rounded-surface border border-risk-medium/25 text-[13px] leading-5 mobile:text-[14px] mobile:leading-6">
      <header className="bg-risk-medium-bg px-3 py-2.5 text-risk-medium">
        <div>
          <ModuleHeader icon={(
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 size-5 shrink-0">
              <path d="M12 2 3.5 5v6q0 7 8.5 11 8.5-4 8.5-11V5L12 2ZM12 7v5m0 4h.01" />
            </svg>
          )} as="h3" id={titleId} tone="amber" title={`安全体检 · 发现 ${alerts.length} 条提醒`}
            description="查押金、扣证件、培训贷等陷阱" />
          <p className="text-auxiliary">仅供参考</p>
        </div>
      </header>
      <AlertList items={alerts.slice(0, 5)} onLocateRange={onLocateRange} />
      {remaining.length > 0 && (
        <details className="border-t border-border">
          <summary data-compact className="h-8 cursor-pointer px-3 py-1.5 text-[12px] leading-5 font-semibold text-primary [overflow-wrap:anywhere] hover:underline focus-visible:outline-primary">
            另有 {remaining.length} 条提醒（{remaining.slice(0, 2).map(({ title }) => title).join('、')}）
          </summary>
          <AlertList items={remaining} onLocateRange={onLocateRange} />
        </details>
      )}
    </section>
  );
}
