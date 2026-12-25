'use client';

import Link from 'next/link';
import { copyText } from '@/lib/clipboard';
import type { ContractFeature } from '@/lib/features';
import ModuleHeader from './ModuleHeader';
import { useEffect, useRef, useState } from 'react';
import { getFixesTitle, type DecisionSummary } from '@/lib/review-summary';
import type { RiskItem } from '@/lib/types';

export type FeatureAction = ContractFeature & { onClick?: () => void; href?: string };

type Props = {
  features?: FeatureAction[];
  decision: DecisionSummary;
  onLocate: (risk: RiskItem) => void;
  onExport?: () => void;
  onStartCoach?: () => void;
};

const tones = {
  revise: 'bg-risk-high-bg text-risk-high',
  care: 'bg-risk-medium-bg text-risk-medium',
  low: 'bg-success-bg text-success',
};
const action = 'h-8 rounded-control px-2 text-[12.5px] leading-none font-semibold text-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:text-risk-info';

export default function DecisionCard({ features, decision, onLocate, onExport, onStartCoach }: Props) {
  const { level, label, summary, topFixes, questions } = decision;
  const questionsRef = useRef<HTMLOListElement>(null);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copyQuestions() {
    const success = await copyText(questions.map((question, i) => `${i + 1}. ${question}`).join('\n'), questionsRef.current);
    setFeedback(success ? '已复制' : '请手动选择复制');
  }

  return (
    <section aria-labelledby="decision-title" className="mx-3 mb-2 overflow-hidden rounded-surface border border-border/80 text-auxiliary">
      <header className={`px-3 py-2 ${tones[level]}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <ModuleHeader as="h3" id="decision-title" title="签前结论" tone="primary" />
          <strong className="rounded-[999px] bg-surface/70 px-2.5 py-0.5 text-[17px] font-bold">{label}</strong>
        </div>
        <p className="mt-1 text-[13.5px] leading-6 text-black">{summary}</p>
        {decision.pendingHigh > 0 && <p className="mt-1 text-body text-black">请在「全部」中查看待核验的高危线索。</p>}
        <p className="mt-0.5 text-[11.5px] text-risk-info">AI 建议，不构成法律意见</p>
      </header>
      <div className="px-3 pb-2">
        {topFixes.length > 0 && (
          <>
            <h4 className="pt-2.5 text-body font-semibold text-primary-dark">
              {getFixesTitle(decision)}
            </h4>
            <ol className="divide-y divide-border">
              {topFixes.map((risk, index) => (
                <li key={risk.id} className="flex items-center gap-1.5 py-1">
                  <span className={`grid size-5 shrink-0 place-items-center self-start rounded-[999px] tabular-nums font-bold ${tones[level]}`}>{index + 1}</span>
                  <p title={risk.title} className="line-clamp-2 min-w-0 flex-1 break-words text-[13px] font-semibold">{risk.title}</p>
                  <button data-compact type="button" className={action} aria-label={`看原文：${risk.title}`} onClick={() => onLocate(risk)}
                    disabled={!risk.quoteRange && risk.approxPage === undefined}>看原文</button>
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="flex flex-wrap items-center justify-between border-t border-border">
          <h4 className="text-body font-semibold text-primary-dark">签字前问对方的 3 个问题</h4>
          <button data-compact type="button" className={action} aria-live="polite" onClick={copyQuestions}>
            {feedback || '复制 3 个问题'}
          </button>
        </div>
        <ol ref={questionsRef} className="list-decimal space-y-1 pl-4 text-[13px] leading-5 mobile:text-[14px] marker:text-primary">
          {questions.map((question) => <li key={question}>{question}</li>)}
        </ol>
        {!!features?.length && (
          <div className="mt-3 border-t border-border pt-2">
            <h4 className="font-semibold text-primary-dark">专属工具</h4>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {features.map(({ id, label, hint, href, onClick }) => {
                const props = {
                  'aria-label': `${label}：${hint}`,
                  title: hint,
                  'data-compact': true,
                  className: 'inline-flex h-7 items-center rounded-[999px] bg-primary-light/70 px-2.5 text-[12px] font-semibold leading-none text-primary-dark hover:underline focus-visible:outline-primary',
                };
                return href
                  ? <Link key={id} href={href} prefetch={false} {...props}>{label}</Link>
                  : <button key={id} type="button" onClick={onClick} {...props}>{label}</button>;
              })}
            </div>
          </div>
        )}
        {(onExport || onStartCoach) && (
          <footer className="mt-3 border-t border-border pt-2">
            <div className="flex gap-2">
              {onStartCoach && (
                <button data-compact type="button" aria-haspopup="dialog" onClick={onStartCoach}
                  className="h-9 flex-1 rounded-control bg-primary px-3 text-[13px] font-semibold leading-none text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                  开始签前 3 分钟
                </button>
              )}
              {onExport && (
                <button data-compact type="button" aria-haspopup="dialog" className="h-9 rounded-control border border-border px-3 text-[12.5px] font-semibold leading-none text-primary-dark hover:bg-primary-light focus-visible:outline-primary"
                  aria-label="导出报告和修改清单" onClick={onExport}>导出报告</button>
              )}
            </div>
          </footer>
        )}
      </div>
    </section>
  );
}
