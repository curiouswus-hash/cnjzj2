import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '@/lib/clipboard';
import { createEvidenceLocator } from '@/lib/promise/location';
import type { DocIndex } from '@/lib/types';
import { promiseStatusLabel } from '@/lib/promise/compare';
import type { PromiseComparison, PromiseRow, PromiseSeverity, PromiseTerm } from '@/lib/promise/types';

const colors = {
  high: 'bg-risk-high-bg text-risk-high',
  medium: 'bg-risk-medium-bg text-risk-medium',
  info: 'bg-risk-info-bg text-risk-info',
  none: 'bg-risk-info-bg text-risk-info',
};
const order: PromiseSeverity[] = ['high', 'medium', 'info', 'none'];

type Locators = Record<'tripartite' | 'labor', ReturnType<typeof createEvidenceLocator>>;

function Evidence({ title, term, location }: { title: string; term: PromiseTerm; location: string }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-[13px] text-risk-info">{title}</h4>
      <p className="text-heading-sm font-semibold">{term.value || <span className="font-normal text-risk-info">未约定/未写明</span>}</p>
      <p className="mt-1 text-balance text-[13px] text-risk-info mobile:text-auxiliary mobile:tracking-tight">{location ? `原文位置：${location}` : '未定位到原文'}</p>
    </div>
  );
}

function Quote({ title, term }: { title: string; term: PromiseTerm }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 font-semibold">{title}</p>
      <blockquote className="whitespace-pre-wrap border-l-2 border-quote-line pl-3">{term.quote}</blockquote>
      {!term.quote && <p>未定位到原文</p>}
    </div>
  );
}

function ComparisonCard({ row, locate }: { row: PromiseRow; locate: Locators }) {
  const positive = row.status === 'match' || row.status === 'better';
  return (
    <article className="rounded-surface border border-border bg-white p-5 mobile:p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="text-heading-sm font-semibold">{row.label}</h3>
        <span className={`rounded-control px-2.5 py-1 text-[13px] font-semibold ${positive ? 'bg-success-bg text-success' : colors[row.severity]}`}>
          {promiseStatusLabel(row)}
        </span>
      </header>
      <div className="my-3 grid grid-cols-2 gap-3 md:gap-7">
        <Evidence title="三方协议" term={row.tripartite} location={locate.tripartite(row.tripartite.quote)} />
        <Evidence title="劳动合同" term={row.labor} location={locate.labor(row.labor.quote)} />
      </div>
      <p className={`leading-6 ${row.severity === 'high' ? 'text-risk-high' : row.severity === 'medium' ? 'text-risk-medium' : 'text-risk-info'}`}>{row.explanation}</p>
      <details className="mt-2 text-[13px] leading-6 text-risk-info">
        <summary className="w-fit cursor-pointer font-semibold text-primary hover:underline mobile:min-h-11 mobile:py-2.5">查看原文依据</summary>
        <div className="mt-2 grid gap-3 md:grid-cols-2 md:gap-7">
          <Quote title="三方协议" term={row.tripartite} />
          <Quote title="劳动合同" term={row.labor} />
        </div>
      </details>
    </article>
  );
}

function Questions({ questions }: { questions: string[] }) {
  const [feedback, setFeedback] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    const success = await copyText(questions.map((q, i) => `${i + 1}. ${q}`).join('\n'));
    setFeedback(success ? '已复制' : '复制失败，请手动复制');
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

export default function Results({ comparison, tripartite, labor }: { comparison: PromiseComparison; tripartite?: DocIndex; labor?: DocIndex }) {
  const locate = useMemo(() => ({
    tripartite: createEvidenceLocator(tripartite), labor: createEvidenceLocator(labor),
  }), [tripartite, labor]);
  const { rows, headline, high, medium, info, none, unclear, questions } = comparison;
  const matched = none - unclear;
  const adviceStart = headline.indexOf('，') + 1;
  const sorted = [...rows].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
  const priority = sorted.filter(row => row.severity === 'high' || row.severity === 'medium');
  const others = sorted.filter(row => row.severity !== 'high' && row.severity !== 'medium');
  return (
    <div className="[overflow-wrap:anywhere]">
      <section className="rounded-surface border border-border bg-white p-6 mobile:p-4">
        <h2 className="text-[22px] font-bold leading-snug mobile:text-heading-lg">
          {headline.slice(0, adviceStart)}<span className="inline-block">{headline.slice(adviceStart)}</span>
        </h2>
        <div className="my-2 flex flex-wrap items-center justify-between gap-x-4 mobile:text-[13px]">
          <p>高危 <strong className="text-risk-high">{high}</strong> · 需核对 <strong className="text-risk-medium">{medium}</strong> · 说明 <strong className="text-risk-info">{info}</strong>{matched > 0 && <> · 一致 <strong className="text-success">{matched}</strong></>}{unclear > 0 && <> · 未写明 <strong className="text-risk-info">{unclear}</strong></>} · 共 {rows.length} 项</p>
          {questions.length > 0 && <a href="#questions" className="ml-auto inline-flex min-h-11 items-center font-semibold text-primary hover:underline">查看 HR 问题 ↓</a>}
        </div>
        <p className="text-[13px] leading-6 text-risk-info">仅作核对参考，不构成法律意见；<span className="inline-block">以两份合同原文为准。</span></p>
        <p className="text-[13px] leading-6 text-risk-info">仅试用期上限核对引用《劳动合同法》第十九条，<span className="inline-block">其余只对照两份合同文字。</span></p>
      </section>
      <section className="mt-6 space-y-3">
        <h2 className="text-heading-lg font-bold">需要确认 <span className="ml-1 text-body font-normal text-risk-info">{priority.length} 项</span></h2>
        {priority.length === 0 && <p className="text-risk-info">未发现需要重点确认的项目</p>}
        {priority.map(row => <ComparisonCard key={row.key} row={row} locate={locate} />)}
        {others.length > 0 && (
          <details className="space-y-3">
            <summary className="min-h-11 cursor-pointer rounded-control bg-primary-light px-3 py-3 font-semibold text-primary-dark focus-visible:outline-primary">
              其余 {others.length} 项
            </summary>
            {others.map(row => <ComparisonCard key={row.key} row={row} locate={locate} />)}
          </details>
        )}
      </section>
      {questions.length > 0 && <Questions questions={questions} />}
    </div>
  );
}
