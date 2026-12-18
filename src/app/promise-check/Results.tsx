import { useEffect, useRef, useState } from 'react';
import type { CompareStatus, PromiseComparison, PromiseRow, PromiseSeverity, PromiseTerm } from '@/lib/promise/types';

const statuses: Record<CompareStatus, string> = {
  match: '一致', better: '更好', different: '不一致', downgrade: '可能缩水',
  missing: '劳动合同缺失', new_burden: '新增负担', unknown: '未明确',
};
const colors = {
  high: 'bg-risk-high-bg text-risk-high',
  medium: 'bg-risk-medium-bg text-risk-medium',
  info: 'bg-risk-info-bg text-risk-info',
  none: 'bg-risk-info-bg text-risk-info',
};
const order: PromiseSeverity[] = ['high', 'medium', 'info', 'none'];

function Evidence({ title, term }: { title: string; term: PromiseTerm }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-[13px] text-risk-info">{title}</h4>
      <p className="text-heading-sm font-semibold">{term.value || <span className="font-normal text-risk-info">未约定/未写明</span>}</p>
      {term.quote ? (
        <blockquote className="mt-2 border-l-2 border-quote-line bg-quote px-3 py-2 leading-6 text-risk-info">{term.quote}</blockquote>
      ) : term.value && <p className="mt-2 text-[13px] text-risk-medium">未定位到原文</p>}
    </div>
  );
}

function ComparisonCard({ row }: { row: PromiseRow }) {
  const positive = row.status === 'match' || row.status === 'better';
  return (
    <article className="rounded-surface border border-border bg-white p-5 mobile:p-4">
      <header className="flex items-center gap-3">
        <h3 className="text-heading-md font-bold">{row.label}</h3>
        <span className={`rounded-control px-2.5 py-1 text-[13px] font-semibold ${positive ? 'bg-success-bg text-success' : colors[row.severity]}`}>
          {statuses[row.status]}
        </span>
      </header>
      <div className="my-4 grid gap-4 md:grid-cols-2 md:gap-7">
        <Evidence title="三方协议" term={row.tripartite} />
        <Evidence title="劳动合同" term={row.labor} />
      </div>
      <p className={`border-t border-border pt-3 leading-6 ${row.severity === 'high' ? 'text-risk-high' : 'text-risk-info'}`}>{row.explanation}</p>
    </article>
  );
}

function Questions({ questions }: { questions: string[] }) {
  const [feedback, setFeedback] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(questions.map((q, i) => `${i + 1}. ${q}`).join('\n'));
      setFeedback('已复制');
    } catch {
      setFeedback('复制失败，请手动复制');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setFeedback(''), 1500);
  }

  return (
    <section id="questions" className="mt-6 rounded-surface border border-primary/20 bg-primary-light/70 p-6 mobile:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-heading-md font-bold">入职前问 HR 的 {questions.length} 个问题</h2>
        {questions.length > 0 && (
          <button onClick={copy} aria-live="polite" className="min-h-11 rounded-control border border-primary/30 bg-white px-4 font-semibold text-primary-dark hover:border-primary">
            {feedback || '复制问题'}
          </button>
        )}
      </div>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-7 marker:font-semibold marker:text-primary">
        {questions.map(question => <li key={question}>{question}</li>)}
      </ol>
    </section>
  );
}

export default function Results({ comparison }: { comparison: PromiseComparison }) {
  const { rows, headline, high, medium, info, questions } = comparison;
  const sorted = [...rows].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  return (
    <div className="[overflow-wrap:anywhere]">
      <section className="rounded-surface border border-border bg-white p-6 mobile:p-4">
        <h2 className="text-balance text-[22px] font-bold leading-snug mobile:text-heading-lg">{headline}</h2>
        <div className="my-4 flex flex-wrap items-center gap-2 font-semibold mobile:my-2 mobile:gap-1 mobile:text-[13px] mobile:[&_span]:px-2">
          <span className={`rounded-control px-3 py-1.5 ${colors.high}`}>高危 {high}</span>
          <span className={`rounded-control px-3 py-1.5 ${colors.medium}`}>需核对 {medium}</span>
          <span className={`rounded-control px-3 py-1.5 ${colors.info}`}>说明 {info}</span>
          {questions.length > 0 && <a href="#questions" className="ml-auto inline-flex min-h-11 items-center text-primary hover:underline">查看 HR 问题 ↓</a>}
        </div>
        <p className="text-[13px] text-risk-info">仅作核对参考，不构成法律意见；<span className="inline-block">以两份合同原文为准。</span></p>
      </section>
      <section className="mt-7 space-y-4">
        <h2 className="text-heading-lg font-bold">逐项对照 <span className="ml-1 text-body font-normal text-risk-info">共 {rows.length} 项</span></h2>
        {sorted.map(row => <ComparisonCard key={row.key} row={row} />)}
      </section>
      <Questions questions={questions} />
    </div>
  );
}
