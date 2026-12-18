'use client';

import { useEffect, useState } from 'react';
import { getDecisionSummary, getFixesTitle } from '@/lib/review-summary';
import type { RiskItem } from '@/lib/types';

type Props = {
  risks: RiskItem[];
  onLocate: (risk: RiskItem) => void;
  onNegotiate: (risk: RiskItem) => void;
  onShowAll: () => void;
  onShowHigh: () => void;
  onExport?: () => void;
  onStartCoach?: () => void;
};

const tones = {
  revise: 'bg-risk-high-bg text-risk-high',
  care: 'bg-risk-medium-bg text-risk-medium',
  low: 'bg-success-bg text-success',
};
const action = 'min-h-11 rounded-control px-1.5 font-semibold text-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:text-ink3';

export default function DecisionCard({ risks, onLocate, onNegotiate, onShowAll, onShowHigh, onExport, onStartCoach }: Props) {
  const decision = getDecisionSummary(risks);
  const { level, label, summary, high, medium, info, topFixes, questions } = decision;
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 1500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copyQuestions() {
    try {
      await navigator.clipboard.writeText(questions.map((question, i) => `${i + 1}. ${question}`).join('\n'));
      setFeedback('已复制');
    } catch {
      setFeedback('请手动选择复制');
    }
  }

  return (
    <section aria-labelledby="decision-title" className="mx-3 mb-3 mt-1 overflow-hidden rounded-surface border border-border text-auxiliary">
      <header className={`px-3 py-2.5 ${tones[level]}`}>
        <div className="flex items-center justify-between">
          <h3 id="decision-title" className="font-semibold">签前结论</h3>
          <span>预计 3 分钟读完</span>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <strong className="text-heading-lg">{label}</strong>
          <span className="tabular-nums">{high} 高危 / {medium} 提示 / {info} 说明</span>
        </div>
        <p className="mt-1 text-body text-black">{summary}</p>
        <p className="mt-0.5 text-risk-info">AI 建议，不构成法律意见</p>
      </header>
      <div className="px-3 pb-2">
        {topFixes.length > 0 && (
          <>
            <h4 className="pt-2.5 text-body font-semibold text-primary-dark">
              {getFixesTitle(decision)}
            </h4>
            <ol className="divide-y divide-border">
              {topFixes.map((risk, index) => (
                <li key={risk.id} className="flex items-center gap-1.5 py-1.5">
                  <span className={`grid size-5 shrink-0 place-items-center self-start rounded-full font-bold ${tones[level]}`}>{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p title={risk.title} className="line-clamp-2 break-words text-[13px] font-semibold">{risk.title}</p>
                    <p className="truncate text-risk-info">{risk.issue.split(/[。！？!?]/, 1)[0]}</p>
                  </div>
                  <div role="group" aria-label={risk.title} className="flex shrink-0">
                    <button type="button" className={action} onClick={() => onLocate(risk)}
                      disabled={!risk.quoteRange && risk.approxPage === undefined}>看原文</button>
                    <button type="button" className={action} aria-haspopup="dialog" disabled={risk.status === 'challenged'}
                      onClick={() => onNegotiate(risk)}>怎么谈</button>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
        <div className="flex flex-wrap items-center justify-between border-t border-border">
          <h4 className="text-body font-semibold text-primary-dark">签字前问对方的 3 个问题</h4>
          <button type="button" className={action} aria-live="polite" onClick={copyQuestions}>
            {feedback || '复制 3 个问题'}
          </button>
        </div>
        <ol className="list-decimal space-y-1 pl-4 text-[13px] leading-5 marker:text-primary">
          {questions.map((question) => <li key={question}>{question}</li>)}
        </ol>
        {(risks.length > 0 || onExport || onStartCoach) && (
          <footer className="mt-3 flex flex-col gap-2 border-t border-border pt-2">
            {onStartCoach && (
              <button type="button" aria-haspopup="dialog" onClick={onStartCoach}
                className="min-h-11 w-full rounded-control bg-primary text-body font-semibold text-surface hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                开始签前 3 分钟
              </button>
            )}
            {risks.length > 0 && (
              <div className="flex gap-2">
                <button type="button" className={`${action} flex-1 bg-primary-light`} onClick={onShowAll}>查看全部 {risks.length} 条</button>
                {high > 0 && (
                  <button type="button" className={`${action} flex-1 border border-border`} onClick={onShowHigh}>只看高危 {high} 条</button>
                )}
              </div>
            )}
            {onExport && (
              <button type="button" aria-haspopup="dialog" className={`${action} w-full border border-border bg-surface`}
                onClick={onExport}>导出报告 / 修改清单</button>
            )}
          </footer>
        )}
      </div>
    </section>
  );
}
