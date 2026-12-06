import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { otherReviewDimension, selfCheckDimension } from '@/lib/agent/plan-rules';
import { useReviewStore } from '@/lib/store/review';
import type { ReviewDimension } from '@/lib/types';

const statusStyles = {
  pending: { text: '待执行', label: 'text-risk-info', indicator: 'border border-current' },
  running: { text: '进行中', label: 'text-primary-dark', indicator: 'animate-spin border-2 border-primary border-t-transparent motion-reduce:animate-none' },
  found: { text: (count: number) => `发现 ${count} 条风险`, label: 'text-primary-dark', indicator: 'bg-primary' },
  checked: { text: '已检查，未发现明显风险', label: 'text-success', indicator: '' },
  failed: { text: '审查未完成', label: 'text-risk-high', indicator: 'border border-current' },
};

type Props = {
  dimensions: ReviewDimension[];
  compact: boolean;
  onToggleFocus: (dimensionId: string) => void;
};

export default function PlanTree({ dimensions, compact, onToggleFocus }: Props) {
  const focusedDimensionId = useReviewStore((state) => state.focusedDimensionId);
  const usesClassification = dimensions.some(({ id }) => id === otherReviewDimension.id);
  const chipsRef = useRef<HTMLUListElement>(null);
  const [hasMoreChips, setHasMoreChips] = useState(false);
  const measureChips = useCallback(() => {
    const chips = chipsRef.current;
    if (chips) setHasMoreChips(chips.scrollWidth - chips.clientWidth - chips.scrollLeft > 1);
  }, []);

  useLayoutEffect(() => {
    const chips = chipsRef.current;
    if (!chips) return;
    measureChips();
    const observer = new ResizeObserver(measureChips);
    observer.observe(chips);
    for (const chip of chips.children) observer.observe(chip);
    return () => observer.disconnect();
  }, [compact, dimensions, measureChips]);

  return (
    <section aria-labelledby="review-plan-heading" className={`border-b border-border ${compact ? 'relative shrink-0 overflow-hidden' : 'min-h-0 overflow-y-auto px-4 py-3.5'}`}>
      <h2 id="review-plan-heading" className={compact ? 'sr-only' : 'text-heading-sm font-semibold text-primary-dark'}>审查计划</h2>
      <ul
        ref={chipsRef}
        onScroll={measureChips}
        className={compact ? 'relative flex gap-2 overflow-x-auto px-2 py-1 [scrollbar-width:thin] mobile:[scrollbar-width:none] mobile:[&::-webkit-scrollbar]:hidden' : '-mx-2 mt-1.5'}
        aria-live="polite"
      >
        {dimensions.map((dimension) => {
          const { id, name, count, status, checkedKeywordCount = 0, error, missingKeywords } = dimension;
          const checked = status === 'done' && count === 0 && !error;
          const style = statusStyles[error ? 'failed' : status === 'done' ? (checked ? 'checked' : 'found') : status];
          const statusText = checked && usesClassification && id !== selfCheckDimension.id
            ? '无归类结论'
            : typeof style.text === 'function' ? style.text(count) : style.text;
          const active = focusedDimensionId === id;

          return (
            <li key={id} data-dimension-status={status} className={compact ? 'shrink-0' : 'border-b border-border/60 last:border-b-0'}>
              <button
                type="button"
                aria-pressed={active}
                aria-controls="review-findings"
                onClick={() => onToggleFocus(id)}
                className={`block w-full cursor-pointer py-1.5 text-left hover:bg-primary-light/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                  compact
                    ? `rounded-[999px] border px-2.5 ${active ? 'border-primary bg-primary-light' : 'border-border'}`
                    : `border-l-[3px] pl-[5px] pr-2 ${active ? 'border-l-primary' : 'border-l-transparent'}`
                }`}
              >
                <span className={`items-center ${compact ? 'flex gap-1.5 whitespace-nowrap' : 'grid grid-cols-[12px_minmax(0,1fr)_auto] gap-x-2.5'} ${style.label}`}>
                  <span aria-hidden="true" className={`grid size-3 place-items-center rounded-[50%] ${checked && compact ? 'bg-success' : style.indicator}`}>
                    {checked && !compact && (
                      <span className="mb-0.5 h-[5px] w-[9px] -rotate-45 border-b-2 border-l-2 border-current" />
                    )}
                  </span>
                  <span className={`min-w-0 ${active ? 'font-semibold text-gray-900' : 'font-medium text-primary-dark'}`}>{name}</span>
                  <span className={compact ? 'sr-only' : 'whitespace-nowrap text-auxiliary tabular-nums'}>
                    {statusText}
                  </span>
                </span>
                {!compact && checked && checkedKeywordCount > 0 && (
                  <span className="ml-[22px] mt-0.5 block text-auxiliary text-risk-info">已检查，命中 {checkedKeywordCount} 个必查词，未发现风险。</span>
                )}
                {!compact && !!missingKeywords?.length && (
                  <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-medium">可能漏检 · {missingKeywords.join('、')}</span>
                )}
                {!compact && error && <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-high">{error}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {compact && hasMoreChips && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-r from-transparent to-surface" />
      )}
    </section>
  );
}
