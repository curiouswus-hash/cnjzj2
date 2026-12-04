import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useReviewStore } from '@/lib/store/review';
import type { ReviewDimension } from '@/lib/types';

const statusStyles = {
  pending: { text: '待执行', label: 'text-risk-info', indicator: 'border border-current' },
  running: { text: '进行中', label: 'text-primary-dark', indicator: 'animate-spin border-2 border-primary border-t-transparent motion-reduce:animate-none' },
  found: { text: (count: number) => `发现 ${count} 条风险`, label: 'text-primary-dark', indicator: 'bg-primary' },
  checked: { text: '已检查，未发现明显风险', label: 'text-success', indicator: 'mobile:bg-success' },
};

type Props = {
  dimensions: ReviewDimension[];
  onToggleFocus: (dimensionId: string) => void;
};

export default function PlanTree({ dimensions, onToggleFocus }: Props) {
  const focusedDimensionId = useReviewStore((state) => state.focusedDimensionId);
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
  }, [dimensions, measureChips]);

  return (
    <section aria-labelledby="review-plan-heading" className="min-h-0 overflow-y-auto border-b border-border px-4 py-3.5 mobile:relative mobile:shrink-0 mobile:overflow-hidden mobile:p-0">
      <h2 id="review-plan-heading" className="text-heading-sm font-semibold text-primary-dark mobile:sr-only">审查计划</h2>
      <ul
        ref={chipsRef}
        onScroll={measureChips}
        className="-mx-2 mt-1.5 mobile:relative mobile:m-0 mobile:flex mobile:gap-2 mobile:overflow-x-auto mobile:px-2 mobile:py-1 mobile:[scrollbar-width:none] mobile:[&::-webkit-scrollbar]:hidden"
        aria-live="polite"
      >
        {dimensions.map((dimension) => {
          const { id, name, count, status, checkedKeywordCount = 0, error, missingKeywords } = dimension;
          const checked = status === 'done' && count === 0;
          const style = statusStyles[status === 'done' ? (checked ? 'checked' : 'found') : status];
          const active = focusedDimensionId === id;

          return (
            <li key={id} data-dimension-status={status} className="border-b border-border/60 last:border-b-0 mobile:shrink-0 mobile:border-0">
              <button
                type="button"
                aria-pressed={active}
                aria-controls={`risk-dimension-${id}`}
                onClick={() => onToggleFocus(id)}
                className={`block w-full cursor-pointer border-l-[3px] py-1.5 pl-[5px] pr-2 text-left hover:bg-primary-light/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary mobile:rounded-[999px] mobile:border mobile:px-2.5 ${
                  active ? 'border-l-primary mobile:border-primary mobile:bg-primary-light' : 'border-l-transparent mobile:border-border'
                }`}
              >
                <span className={`grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2.5 mobile:flex mobile:gap-1.5 mobile:whitespace-nowrap ${style.label}`}>
                  <span aria-hidden="true" className={`grid size-3 place-items-center rounded-[50%] ${style.indicator}`}>
                    {checked && (
                      <span className="mb-0.5 h-[5px] w-[9px] -rotate-45 border-b-2 border-l-2 border-current mobile:hidden" />
                    )}
                  </span>
                  <span className={`min-w-0 ${active ? 'font-semibold text-gray-900' : 'font-medium text-primary-dark'}`}>{name}</span>
                  <span className="whitespace-nowrap text-auxiliary tabular-nums mobile:sr-only">
                    {typeof style.text === 'function' ? style.text(count) : style.text}
                  </span>
                </span>
                {checked && checkedKeywordCount > 0 && (
                  <span className="ml-[22px] mt-0.5 block text-auxiliary text-risk-info mobile:hidden">已检查，命中 {checkedKeywordCount} 个必查词，未发现风险。</span>
                )}
                {!!missingKeywords?.length && (
                  <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-medium mobile:hidden">可能漏检 · {missingKeywords.join('、')}</span>
                )}
                {error && <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-high mobile:hidden">{error}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {hasMoreChips && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 hidden w-6 bg-gradient-to-r from-transparent to-surface mobile:block" />
      )}
    </section>
  );
}
