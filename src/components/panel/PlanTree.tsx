import { useReviewStore } from '@/lib/store/review';
import type { ReviewDimension } from '@/lib/types';

const statusStyles = {
  pending: { text: '待执行', label: 'text-risk-info', indicator: 'border border-current' },
  running: { text: '进行中', label: 'text-primary-dark', indicator: 'animate-spin border-2 border-primary border-t-transparent motion-reduce:animate-none' },
  found: { text: (count: number) => `发现 ${count} 条风险`, label: 'text-primary-dark', indicator: 'bg-primary' },
  checked: { text: '已检查未见异常', label: 'text-success', indicator: '' },
};

type Props = {
  dimensions: ReviewDimension[];
  onToggleFocus: (dimensionId: string) => void;
};

export default function PlanTree({ dimensions, onToggleFocus }: Props) {
  const focusedDimensionId = useReviewStore((state) => state.focusedDimensionId);

  return (
    <section aria-labelledby="review-plan-heading" className="border-b border-border px-4 py-3.5 lg:min-h-0 lg:overflow-y-auto">
      <h2 id="review-plan-heading" className="text-heading-sm font-semibold text-primary-dark">审查计划</h2>
      <ul className="-mx-2 mt-1.5" aria-live="polite">
        {dimensions.map((dimension) => {
          const { id, name, count, status, checkedKeywordCount = 0, error, missingKeywords } = dimension;
          const checked = status === 'done' && count === 0;
          const style = statusStyles[status === 'done' ? (checked ? 'checked' : 'found') : status];
          const active = focusedDimensionId === id;

          return (
            <li key={id} data-dimension-status={status} className="border-b border-border/60 last:border-b-0">
              <button
                type="button"
                aria-pressed={active}
                aria-controls={`risk-dimension-${id}`}
                onClick={() => onToggleFocus(id)}
                className={`block w-full cursor-pointer border-l-[3px] py-1.5 pl-[5px] pr-2 text-left hover:bg-primary-light/50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                  active ? 'border-l-primary' : 'border-l-transparent'
                }`}
              >
                <span className={`grid grid-cols-[12px_minmax(0,1fr)_auto] items-center gap-x-2.5 ${style.label}`}>
                  <span aria-hidden="true" className={`grid size-3 place-items-center rounded-[50%] ${style.indicator}`}>
                    {checked && (
                      <span className="mb-0.5 h-[5px] w-[9px] -rotate-45 border-b-2 border-l-2 border-current" />
                    )}
                  </span>
                  <span className={`min-w-0 ${active ? 'font-semibold text-gray-900' : 'font-medium text-primary-dark'}`}>{name}</span>
                  <span className="whitespace-nowrap text-auxiliary tabular-nums">
                    {typeof style.text === 'function' ? style.text(count) : style.text}
                  </span>
                </span>
                {checked && checkedKeywordCount > 0 && (
                  <span className="ml-[22px] mt-0.5 block text-auxiliary text-risk-info">已检查，命中 {checkedKeywordCount} 个必查词，未发现风险。</span>
                )}
                {!!missingKeywords?.length && (
                  <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-medium">可能漏检 · {missingKeywords.join('、')}</span>
                )}
                {error && <span className="ml-[22px] mt-0.5 block break-words text-auxiliary text-risk-high">{error}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
