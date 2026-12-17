'use client';

import { useRef, useState } from 'react';
import type { BaselineDiff, BaselineResult, ContractClause } from '@/lib/baseline/types';
import { getReviewDecision } from '@/lib/challenge';
import type { RiskItem } from '@/lib/types';

type Range = ContractClause['quoteRange'];
type Props = {
  loading: boolean;
  error: string;
  data: BaselineResult | null;
  risks: RiskItem[];
  onRetry: () => void;
  onLocateRange: (range: Range) => void;
};

const labels = { added: '新增', modified: '改写', missing: '缺失' };
const directions = {
  more_burden: ['对乙方更不利', 'bg-risk-high-bg text-risk-high'],
  less_burden: ['对乙方更有利', 'bg-success-bg text-success'],
  neutral: ['中性', 'bg-risk-info-bg text-risk-info'],
} as const;
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
type Filter = 'all' | 'more_burden' | BaselineDiff['type'];

function relatedRisks(risks: RiskItem[], range: Range) {
  return risks.filter((risk) => {
    const other = risk.quoteRange;
    if (!other || getReviewDecision(risk) === 'retract') return false;
    // A review can quote only the relevant phrase within a longer remark.
    const overlap = Math.min(range.end, other.end) - Math.max(range.start, other.start);
    return overlap > 0.4 * Math.min(range.end - range.start, other.end - other.start);
  });
}

function Comparison({ diff, original }: { diff: BaselineDiff; original: boolean }) {
  const present = original ? diff.baselineClause : diff.userClause;
  return (
    <div className="min-w-0">
      <p className="mb-1 text-auxiliary font-semibold text-risk-info">{original ? '示范文本' : '你的合同'}</p>
      {!present ? <p className="text-risk-info">无此约定</p> : (
        <p className="whitespace-pre-wrap leading-6">
          {diff.segments.map(({ type, text }, i) => {
            if (type === 'same') return text;
            if (type === 'removed') return original && <del key={i} className="bg-risk-high-bg text-risk-high">{text}</del>;
            return !original && <ins key={i} className="bg-success-bg text-success no-underline">{text}</ins>;
          })}
        </p>
      )}
    </div>
  );
}

function DiffCard({ diff, risks, onLocateRange }: Pick<Props, 'risks' | 'onLocateRange'> & { diff: BaselineDiff }) {
  const [direction, color] = directions[diff.direction];
  const range = diff.userClause?.quoteRange;
  const related = range ? relatedRisks(risks, range) : [];
  return (
    <article className="rounded-surface border border-border bg-surface px-3 pb-3">
      <div className="flex min-h-12 items-center gap-1.5 text-auxiliary font-semibold">
        <span className="rounded-[5px] bg-primary-light px-2 py-1 text-primary-dark">{labels[diff.type]}</span>
        <span className={`rounded-[5px] px-2 py-1 ${color}`}>{direction}</span>
        {range && (
          <button type="button" onClick={() => onLocateRange(range)} aria-label={`定位：${diff.title}`}
            className={`ml-auto inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-body text-primary hover:bg-primary-light ${focus}`}>
            <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.5" /><path d="M12 1v5m0 12v5M1 12h5m12 0h5" />
            </svg>
            定位
          </button>
        )}
      </div>
      <h3 className="text-heading-sm font-semibold">{diff.title}</h3>
      <div className="my-2 grid grid-cols-2 gap-3 rounded-control bg-quote p-2.5 mobile:grid-cols-1">
        <Comparison diff={diff} original />
        <Comparison diff={diff} original={false} />
      </div>
      <p className="text-risk-info">{diff.reason}</p>
      {related.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-border pt-2 text-auxiliary text-primary-dark">
          {related.map(({ id, title }) => <li key={id}>审查结论已标记：{title}</li>)}
        </ul>
      )}
    </article>
  );
}

export default function BaselinePanel({ loading, error, data, risks, onRetry, onLocateRange }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const scrollRef = useRef<HTMLDivElement>(null);
  if (error) return (
    <div className="px-4 py-3">
      <p role="alert" className="break-words text-risk-high">{error}</p>
      <button type="button" onClick={onRetry} className={`mt-2 min-h-11 rounded-control bg-primary px-4 font-semibold text-white ${focus}`}>重试</button>
    </div>
  );
  if (loading || !data) return <p role="status" className="p-4 text-risk-info">正在与示范文本逐条比对…</p>;

  const { summary, diffs } = data;
  const { added, modified, missing, moreBurden } = summary;
  const filters: [Filter, string, number][] = [
    ['all', '全部', diffs.length], ['more_burden', '对乙方更不利', moreBurden],
    ['added', labels.added, added], ['modified', labels.modified, modified], ['missing', labels.missing, missing],
  ];
  const visible = diffs.filter((diff) => filter === 'all' || diff.type === filter || diff.direction === filter);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-4 [overflow-wrap:anywhere]" tabIndex={0} aria-label="基准比对明细" role="region">
      <div className="mt-2 rounded-control bg-primary-light px-3 py-2.5">
        <p className="font-semibold leading-6 text-primary-dark mobile:text-[13px]">
          相对示范文本：新增 {added} 条 · 改写 {modified} 条 · <span className="whitespace-nowrap">缺失 {missing} 条</span>
          <span className="block">其中 {moreBurden} 条对乙方更不利</span>
        </p>
        <div className="mt-1.5 space-y-0.5 text-auxiliary text-risk-info">
          <p>{summary.baselineName}</p>
          <p>{summary.baselineVersion} · 来源：{summary.baselineSource}</p>
          <p>仅作对照参考，不构成法律意见</p>
        </div>
      </div>
      {diffs.length === 0 ? (
        <p role="status" className="py-5 text-center text-risk-info">未发现相对示范文本的新增/改写/缺失</p>
      ) : (
        <>
          <div role="group" aria-label="筛选差异" className="sticky top-0 flex flex-wrap gap-x-2 bg-surface py-1 text-auxiliary">
            {filters.map(([id, label, count]) => count > 0 && (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => {
                setFilter(id);
                scrollRef.current?.scrollTo({ top: 0 });
              }}
                className={`group min-h-11 rounded-control font-semibold text-risk-info ${focus}`}>
                <span className="rounded-[999px] border border-border px-2.5 py-1.5 group-hover:border-primary group-aria-pressed:border-primary group-aria-pressed:bg-primary group-aria-pressed:text-white">
                  {label} {count}
                </span>
              </button>
            ))}
          </div>
          <div className="space-y-3">
            {visible.map((diff) => <DiffCard key={diff.id} diff={diff} risks={risks} onLocateRange={onLocateRange} />)}
          </div>
        </>
      )}
    </div>
  );
}
