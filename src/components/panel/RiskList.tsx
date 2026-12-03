'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useReviewStore } from '@/lib/store/review';
import type { ReviewDimension, RiskItem } from '@/lib/types';
import RiskCard from './RiskCard';

const dimensionHighlightDuration = 1_500;
const riskHighlight = {
  audit: { duration: 2_000, ring: 'ring-2 ring-primary' },
  uncertainty: { duration: 1_500, ring: 'ring-2 ring-ink3' },
};

const indicatorStyles = {
  pending: 'bg-ink3',
  running: 'animate-spin border-2 border-primary border-t-transparent motion-reduce:animate-none',
  found: 'bg-primary',
  checked: 'bg-success',
};

export type RiskListHandle = {
  locateRisk: (riskId: string) => void;
  toggleDimensionFocus: (dimensionId: string) => void;
};

type DimensionTarget = { dimensionId: string };
type RiskTarget = { riskId: string; source: keyof typeof riskHighlight };

type Props = {
  dimensions: ReviewDimension[];
  risks: RiskItem[];
  activeId: string | null;
  auditExpanded: boolean;
  onLocate: (risk: RiskItem) => void;
  onChallenge: (risk: RiskItem, reason: string) => Promise<void>;
};

function compareQuotePosition({ quoteRange: first }: RiskItem, { quoteRange: second }: RiskItem): number {
  if (first === null) return second === null ? 0 : 1;
  if (second === null) return -1;
  return first.start - second.start;
}

const RiskList = forwardRef<RiskListHandle, Props>(function RiskList(
  { dimensions, risks, activeId, auditExpanded, onLocate, onChallenge },
  ref,
) {
  const [collapsedIds, setCollapsedIds] = useState<string[]>([]);
  const [riskTarget, setRiskTarget] = useState<RiskTarget | null>(null);
  const [highlightedRisk, setHighlightedRisk] = useState<RiskTarget | null>(null);
  const [dimensionTarget, setDimensionTarget] = useState<DimensionTarget | null>(null);
  const pendingDimension = useRef<DimensionTarget | null>(null);
  const dimensionHighlight = useRef<Animation | null>(null);
  const risksByDimension = new Map<string, RiskItem[]>();

  for (const risk of risks) {
    const group = risksByDimension.get(risk.dimensionId);
    if (group) group.push(risk);
    else risksByDimension.set(risk.dimensionId, [risk]);
  }

  // Summarize the conclusions that have a card in a finished group, including collapsed groups.
  const uncertainRisks = dimensions.flatMap(({ id, status }) => {
    const group = risksByDimension.get(id);
    if (status !== 'done' || !group) return [];
    return group.filter(({ confidence, statute }) => confidence === 'low' || statute === null).sort(compareQuotePosition);
  });

  const showRisk = useCallback(({ id, dimensionId }: RiskItem, source: RiskTarget['source']) => {
    setCollapsedIds((current) => current.filter((item) => item !== dimensionId));
    setHighlightedRisk(null);
    setRiskTarget({ riskId: id, source });
  }, []);

  useImperativeHandle(ref, () => ({
    locateRisk(riskId) {
      const risk = risks.find(({ id }) => id === riskId);
      if (risk) showRisk(risk, 'audit');
    },
    toggleDimensionFocus(dimensionId) {
      const { focusedDimensionId, setFocusedDimensionId } = useReviewStore.getState();
      if ((pendingDimension.current?.dimensionId ?? focusedDimensionId) === dimensionId) {
        pendingDimension.current = null;
        setDimensionTarget(null);
        setFocusedDimensionId(null);
        dimensionHighlight.current?.cancel();
        dimensionHighlight.current = null;
        return;
      }

      setCollapsedIds((current) => current.filter((id) => id !== dimensionId));
      const target = { dimensionId };
      pendingDimension.current = target;
      setDimensionTarget(target);
    },
  }), [risks, showRisk]);

  useLayoutEffect(() => {
    if (!dimensionTarget) return;
    const frame = window.requestAnimationFrame(() => {
      if (pendingDimension.current !== dimensionTarget) return;
      pendingDimension.current = null;

      const { dimensionId } = dimensionTarget;
      const group = document.getElementById(`risk-dimension-${dimensionId}`);
      const header = group?.querySelector('header');
      if (!group || !header) return;

      // The section starts at the header's original position even while the header is sticky.
      // The desktop scrollport already starts below the challenge hint.
      group.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const previousHighlight = dimensionHighlight.current;
      dimensionHighlight.current = header.animate({
        backgroundColor: ['var(--dimension-surface)', 'var(--dimension-highlight)', 'var(--dimension-surface)'],
      }, { duration: dimensionHighlightDuration, easing: 'ease-in-out' });
      useReviewStore.getState().setFocusedDimensionId(dimensionId);
      previousHighlight?.cancel();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [dimensionTarget]);

  useEffect(() => () => dimensionHighlight.current?.cancel(), []);

  useEffect(() => {
    if (!riskTarget) return;
    const { riskId, source } = riskTarget;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      const card = document.getElementById(`risk-${riskId}`);
      if (!card) return;
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      if (source === 'uncertainty') card.focus({ preventScroll: true });
      card.scrollIntoView({ block: 'start', inline: 'nearest', behavior });
      setHighlightedRisk(riskTarget);
      timer = window.setTimeout(() => setHighlightedRisk(null), riskHighlight[source].duration);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [riskTarget]);

  return (
    <div aria-live="polite" className={`min-h-0 flex-1 lg:min-h-24 lg:overflow-y-auto lg:[scrollbar-gutter:stable] ${auditExpanded ? 'pb-[200px]' : 'pb-[44px]'}`}>
      {uncertainRisks.length > 0 && (
        <section
          aria-labelledby="uncertain-risks-title"
          className="mx-3 mb-2.5 mt-1 rounded-control border border-l-[3px] border-border border-l-ink3 bg-quote px-3 py-2.5 text-risk-info"
        >
          <h3 id="uncertain-risks-title" className="text-body font-semibold">这几处我没有把握</h3>
          <p className="mt-0.5 text-auxiliary">建议你自己确认，或找懂的人问一下</p>
          <ul className="mt-1.5 divide-y divide-border">
            {uncertainRisks.map((risk) => (
              <li key={risk.id} className="flex min-h-8 items-center gap-2 py-0.5">
                <span title={risk.title} className="min-w-0 flex-1 truncate text-auxiliary">{risk.title}</span>
                <button
                  type="button"
                  aria-label={`查看「${risk.title}」`}
                  aria-controls={`risk-group-${risk.dimensionId}`}
                  onClick={() => showRisk(risk, 'uncertainty')}
                  className="shrink-0 rounded-control border border-border px-2.5 py-0.5 text-auxiliary font-medium hover:bg-page hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink3"
                >
                  查看
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {dimensions.map(({ id, name, status }) => {
        const group = risksByDimension.get(id) ?? [];
        const expanded = !collapsedIds.includes(id);
        const done = status === 'done';
        const doneWithoutRisks = done && group.length === 0;
        const doneWithRisks = done && group.length > 0;
        const indicator = done ? (doneWithoutRisks ? 'checked' : 'found') : status;
        const stateLabel = status === 'pending' ? '待执行' : status === 'running' ? '审查中' : '已完成';
        const contentId = `risk-group-${id}`;

        return (
          <section key={id} id={`risk-dimension-${id}`} data-dimension-id={id} data-dimension-status={status} className="scroll-mt-14 lg:scroll-mt-0">
            <header className="sticky top-0 z-10 h-9 scroll-mt-14 border-b border-border bg-surface hover:bg-primary-light [--dimension-surface:theme(colors.surface)] [--dimension-highlight:theme(colors.primary-light)]">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={contentId}
                onClick={() => setCollapsedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
                className="flex h-full w-full cursor-pointer items-center gap-2 px-3 text-left text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              >
                <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${indicatorStyles[indicator]}`} />
                <span className="truncate text-[13px] font-medium">{name}</span>
                <span className="sr-only">{stateLabel}</span>
                {doneWithRisks && <span className="shrink-0 text-[11px] tabular-nums text-ink3">{group.length} 条</span>}
                <span aria-hidden="true" className={`ml-auto size-1.5 shrink-0 border-b border-r border-current ${expanded ? '-translate-y-px rotate-45' : '-rotate-45'}`} />
              </button>
            </header>
            <div id={contentId} hidden={!expanded} className="relative z-0">
              {expanded && status === 'running' && (
                <div aria-hidden="true" className="mx-3 my-2 h-20 animate-pulse space-y-2 rounded-control border border-border bg-page p-3 motion-reduce:animate-none">
                  <div className="h-2.5 w-1/3 rounded-full bg-border" />
                  <div className="h-2 w-4/5 rounded-full bg-border" />
                  <div className="h-2 w-3/5 rounded-full bg-border" />
                </div>
              )}
              {expanded && doneWithoutRisks && <p className="px-3 py-2 text-auxiliary text-ink3">已检查，未发现明显风险</p>}
              {expanded && doneWithRisks && (
                <ul className="space-y-2.5 px-3 py-2.5">
                  {[...group].sort(compareQuotePosition).map((risk) => (
                    <li
                      key={risk.id}
                      id={`risk-${risk.id}`}
                      tabIndex={-1}
                      data-audit-highlight={(highlightedRisk?.riskId === risk.id && highlightedRisk.source === 'audit') || undefined}
                      data-uncertain-highlight={(highlightedRisk?.riskId === risk.id && highlightedRisk.source === 'uncertainty') || undefined}
                      className={`risk-enter scroll-mt-12 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink3 ${highlightedRisk?.riskId === risk.id ? riskHighlight[highlightedRisk.source].ring : ''}`}
                    >
                      <RiskCard
                        risk={risk}
                        active={activeId === risk.id}
                        onLocate={() => onLocate(risk)}
                        onChallenge={(reason) => onChallenge(risk, reason)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
});

export default RiskList;
