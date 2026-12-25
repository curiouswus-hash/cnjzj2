'use client';

import ModuleHeader from './ModuleHeader';
import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { otherReviewDimension, selfCheckDimension } from '@/lib/agent/plan-rules';
import { compareRiskOrder } from '@/lib/agent/risk-summary';
import { getDecisionSummary, isCurrentHighRisk, isPendingHigh, type ReviewCoverage } from '@/lib/review-summary';
import { getReviewDecision } from '@/lib/challenge';
import type { SafetyReport } from '@/lib/safety/scam-check';
import type { ContractType, ReviewDimension, RiskItem } from '@/lib/types';
import DecisionCard, { type FeatureAction } from './DecisionCard';
import PlanTree from './PlanTree';
import RiskCard from './RiskCard';
import SafetyBanner from './SafetyBanner';

const jumpHighlight = {
  audit: { duration: 2_000, ring: 'ring-2 ring-primary' },
  uncertainty: { duration: 1_500, ring: 'ring-2 ring-ink3' },
};
const headingActivationInset = 80;

export type RiskListHandle = {
  locateRisk: (riskId: string) => void;
};

type RiskFilter = 'focus' | 'all' | 'high';
type JumpTarget = { elementId: string; source: keyof typeof jumpHighlight };
type FindingGroup = { id: string; name: string; items: RiskItem[] };

type Props = {
  contractType?: ContractType;
  isPhoto?: boolean;
  features?: FeatureAction[];
  safety?: SafetyReport;
  coverage?: ReviewCoverage;
  onLocateSafetyRange?: (range: { start: number; end: number }) => void;
  dimensions: ReviewDimension[];
  risks: RiskItem[];
  activeId: string | null;
  mobileLayout: boolean;
  afterFindings?: ReactNode;
  onExport?: () => void;
  onStartCoach?: () => void;
  onLocate: (risk: RiskItem) => void;
  negotiationRequestId?: string | null;
  onNegotiate?: (risk: RiskItem) => void;
  onNegotiationOpened?: () => void;
  onChallenge: (risk: RiskItem, reason: string) => Promise<void>;
};

function groupFindings(dimensions: ReviewDimension[], risks: RiskItem[]) {
  const byDimension = new Map<string, RiskItem[]>();
  for (const risk of risks) {
    const items = byDimension.get(risk.dimensionId);
    if (items) items.push(risk);
    else byDimension.set(risk.dimensionId, [risk]);
  }

  const groups: FindingGroup[] = [];
  for (const { id, name } of dimensions) {
    const items = byDimension.get(id);
    if (id === otherReviewDimension.id || !items) continue;
    groups.push({ id, name, items: items.sort(compareRiskOrder) });
    byDimension.delete(id);
  }

  const otherItems = [...byDimension.values()].flat().sort(compareRiskOrder);
  if (otherItems.length) groups.push({ ...otherReviewDimension, items: otherItems });
  return groups.sort((a, b) => Number(b.items.some(isCurrentHighRisk)) - Number(a.items.some(isCurrentHighRisk)));
}

const RiskList = forwardRef<RiskListHandle, Props>(function RiskList(
  { contractType, isPhoto, features, dimensions, risks, activeId, mobileLayout, afterFindings, onLocate, onChallenge,
    negotiationRequestId, onNegotiationOpened, onExport, onStartCoach, safety, coverage, onLocateSafetyRange },
  ref,
) {
  const listRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<RiskFilter>('focus');
  const [activeGroupId, setActiveGroupId] = useState<string>();
  const [target, setTarget] = useState<JumpTarget | null>(null);
  const [highlighted, setHighlighted] = useState<JumpTarget | null>(null);
  const dimensionsById = new Map(dimensions.map((dimension) => [dimension.id, dimension]));
  const complete = dimensions.length > 0 && dimensions.every(({ status }) => status === 'done');
  const highRisks = useMemo(() => risks.filter(isCurrentHighRisk), [risks]);
  const decision = useMemo(() => getDecisionSummary(risks, coverage, contractType), [risks, coverage, contractType]);
  const focusRisks = useMemo(() => {
    const byId = new Map([...highRisks, ...decision.topFixes].map(risk => [risk.id, risk]));
    // 没有优先项时仍展示普通提示，但照片待核验线索仅在「全部」展示。
    if (!byId.size) return isPhoto ? risks.filter(risk => !isPendingHigh(risk)) : risks;
    return [...byId.values()].sort(compareRiskOrder);
  }, [highRisks, decision, risks, isPhoto]);
  const focusSet = useMemo(() => new Set(focusRisks.map(risk => risk.id)), [focusRisks]);
  const visibleRisks = filter === 'high' ? highRisks : filter === 'focus' ? focusRisks : risks;
  const displayGroups = useMemo(() => groupFindings(dimensions, visibleRisks), [dimensions, visibleRisks]);
  const filters: [RiskFilter, string, number][] = [
    ['focus', '重点', focusRisks.length], ['all', '全部', risks.length], ['high', '高危', highRisks.length],
  ];
  const dimensionsWithFindings = new Set(risks.map(({ dimensionId }) => dimensionId));
  const uncertainRisks = risks
    .filter(({ level, confidence, quoteRange }) => level !== 'high' && confidence === 'low' && quoteRange === null)
    .sort(compareRiskOrder);
  const lastGroup = displayGroups.at(-1);
  const usesClassification = dimensionsById.has(otherReviewDimension.id);

  function showRisk(risk: RiskItem, source: JumpTarget['source']) {
    if ((filter === 'high' && !isCurrentHighRisk(risk)) || (filter === 'focus' && !focusSet.has(risk.id))) {
      setFilter('all');
    }
    setHighlighted(null);
    setTarget({ elementId: `risk-${risk.id}`, source });
  }

  function navigateToGroup(id: string) {
    const heading = document.getElementById(`risk-dimension-${id}`);
    const section = heading?.parentElement;
    if (!heading || !section) return;

    // A pinned header has moved away from the group's start.
    const destination = heading.getBoundingClientRect().top > section.getBoundingClientRect().top ? section : heading;
    destination.scrollIntoView({ block: 'start', inline: 'nearest' });
    setActiveGroupId(id);
  }

  useImperativeHandle(ref, () => ({
    locateRisk(riskId) {
      const risk = risks.find(({ id }) => id === riskId);
      if (risk) showRisk(risk, 'audit');
    },
  }));

  useLayoutEffect(() => {
    const root = listRef.current;
    if (!root || displayGroups.length === 0) return;

    const sections = Array.from(root.querySelectorAll<HTMLElement>('section[data-dim-id]'));
    let frame: number | undefined;
    const updateActiveGroup = () => {
      frame = undefined;
      const activationLine = root.getBoundingClientRect().top + root.clientTop
        + Math.min(headingActivationInset, root.clientHeight / 2);
      let current = sections[0];
      for (const section of sections) {
        if (section.getBoundingClientRect().top > activationLine) break;
        current = section;
      }
      setActiveGroupId(current?.dataset.dimId);
    };

    function scheduleUpdate() {
      frame ??= window.requestAnimationFrame(updateActiveGroup);
    }

    const observer = new IntersectionObserver(scheduleUpdate, { root, rootMargin: '-80px 0px -70% 0px' });
    for (const header of root.querySelectorAll('.group-header')) observer.observe(header);
    // Sticky headers can cross above the observer band. Read their section starts on scroll.
    root.addEventListener('scroll', scheduleUpdate, { passive: true });
    scheduleUpdate();
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', scheduleUpdate);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [displayGroups, mobileLayout]);

  useLayoutEffect(() => {
    if (!target) return;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(target.elementId);
      if (!element) return;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'start', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      setHighlighted(target);
      timer = window.setTimeout(() => setHighlighted(null), jumpHighlight[target.source].duration);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [target]);

  function highlightClass(elementId: string) {
    return highlighted?.elementId === elementId ? jumpHighlight[highlighted.source].ring : '';
  }

  function renderGroup({ id, name, items }: FindingGroup, index: number) {
    const headingId = `risk-dimension-${id}`;
    const hasRisk = items.some((risk) => risk.level !== 'info' && getReviewDecision(risk) !== 'retract');
    return (
      <section data-dim-id={id} aria-labelledby={headingId} className={`scroll-mt-2 ${index > 0 ? 'mt-6' : ''}`}>
        <header id={headingId} className="group-header sticky top-0 z-10 flex h-8 scroll-mt-2 items-center gap-2 border-b border-border bg-surface/95 px-3 text-[12.5px] font-medium backdrop-blur-sm mobile:h-9">
          <span role="img" aria-label={hasRisk ? '有风险' : '无风险'} className={`size-2 shrink-0 rounded-[50%] ${hasRisk ? 'bg-primary' : 'bg-success'}`} />
          <h3 className="min-w-0 truncate text-primary-dark" title={name}>{name}</h3>
          <span className="ml-auto shrink-0 tabular-nums text-risk-info">{items.length} 条</span>
        </header>
        <ul className="space-y-1.5 px-3 pt-2">
          {items.map((risk) => {
            const elementId = `risk-${risk.id}`;
            return (
              <li
                key={risk.id}
                id={elementId}
                tabIndex={-1}
                data-audit-highlight={(highlighted?.elementId === elementId && highlighted.source === 'audit') || undefined}
                data-uncertain-highlight={(highlighted?.elementId === elementId && highlighted.source === 'uncertainty') || undefined}
                className={`risk-enter scroll-mt-12 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-primary ${highlightClass(elementId)}`}
              >
                <RiskCard
                  risk={risk}
                  dimensionName={dimensionsById.get(risk.dimensionId)?.name}
                  mobileLayout={mobileLayout}
                  active={activeId === risk.id}
                  autoOpenNegotiation={negotiationRequestId === risk.id}
                  onNegotiationOpened={onNegotiationOpened}
                  onLocate={() => onLocate(risk)}
                  onChallenge={(reason) => onChallenge(risk, reason)}
                />
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  const uncertaintyHeading = uncertainRisks.some(({ statute, review }) => statute || review?.newStatute)
    ? '未能定位原文的结论'
    : '缺少法条依据的结论';

  const followup = (
    <div className={lastGroup ? 'mt-3' : undefined}>
      {!lastGroup && <h3 className="px-4 pb-2 text-body font-medium text-primary-dark">审查计划</h3>}
      {filter !== 'high' && uncertainRisks.length > 0 && (
        <details className="mx-3 mb-3 rounded-control border border-border bg-quote px-3 text-risk-info">
          <summary className="h-8 cursor-pointer rounded-control py-1.5 text-[12px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            {uncertaintyHeading} · {uncertainRisks.length} 条
          </summary>
          <p className="text-auxiliary">建议人工核对</p>
          <ul className="mt-1.5 divide-y divide-border pb-2">
            {uncertainRisks.map((risk) => (
              <li key={risk.id} className="flex min-h-8 items-center gap-2 py-0.5">
                <span title={risk.title} className="min-w-0 flex-1 truncate text-auxiliary">{risk.title}</span>
                <button data-compact
                  type="button"
                  aria-label={`查看「${risk.title}」`}
                  onClick={() => showRisk(risk, 'uncertainty')}
                  className="h-7 shrink-0 rounded-control border border-border px-2 text-[12px] font-medium leading-none mobile:h-8 hover:bg-page hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  查看
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {dimensions.map(({ id, name, status, checkedKeywordCount, missingKeywords, error }) => {
        const hasFindings = dimensionsWithFindings.has(id);
        if (hasFindings && !error && !missingKeywords?.length) return null;
        return (
          <section key={id} data-dimension-status={status} className="mx-3 border-t border-border px-1 py-2">
            <h3 className="text-body font-medium text-primary-dark">{name}</h3>
            {error && <p className="break-words text-auxiliary text-risk-high">{error}</p>}
            {!!missingKeywords?.length && (
              <p className="break-words text-auxiliary text-risk-medium">可能漏检 · {missingKeywords.join('、')}</p>
            )}
            {status === 'pending' && <p className="text-auxiliary text-risk-info">待执行</p>}
            {status === 'running' && (
              <div className="flex items-center gap-2 text-auxiliary text-primary-dark">
                <span aria-hidden="true" className="size-2.5 animate-spin rounded-[50%] border-2 border-primary border-t-transparent motion-reduce:animate-none" />
                审查中
              </div>
            )}
            {status === 'done' && !hasFindings && !error && (
              <p className="text-auxiliary text-risk-info">
                {usesClassification && id !== selfCheckDimension.id ? '本维度无归类结论' : (
                  <>已检查，{checkedKeywordCount ? `命中 ${checkedKeywordCount} 个必查词，` : ''}未发现明显风险</>
                )}
              </p>
            )}
          </section>
        );
      })}
      {afterFindings}
    </div>
  );

  return (
    <>
      {(risks.length > 0 || complete) && (
        <div role="group" aria-label="筛选审查结论" className="flex shrink-0 gap-1.5 border-b border-brand-line px-3 py-0.5">
          {filters.map(([id, label, count]) => (
            <button data-compact
              key={id}
              type="button"
              aria-pressed={filter === id}
              aria-controls="review-findings"
              onClick={() => {
                setFilter(id);
                listRef.current?.scrollTo({ top: 0 });
              }}
              className="h-8 rounded-[999px] px-2.5 text-[12.5px] leading-none mobile:text-[13px] font-semibold tabular-nums text-risk-info hover:bg-page aria-pressed:bg-primary-light aria-pressed:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {label} {count}
            </button>
          ))}
        </div>
      )}
      <div id="review-findings" ref={listRef} aria-live="polite" className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 [&>:first-child]:mt-2 [scrollbar-gutter:stable] mobile:[scrollbar-gutter:auto]">
        {safety && <SafetyBanner report={safety} coverage={coverage} onLocateRange={onLocateSafetyRange} />}
        {(complete || onExport || onStartCoach) && (
          <DecisionCard
            features={features}
            decision={decision}
            onExport={onExport}
            onStartCoach={onStartCoach}
            onLocate={onLocate}
          />
        )}
        {(risks.length > 0 || complete) && (
          <div className="mx-3 border-t border-border pt-3">
            <ModuleHeader title="风险明细" tone="neutral" description="按等级和原文位置排列" />
          </div>
        )}
        {lastGroup && <PlanTree groups={displayGroups} activeId={activeGroupId} onNavigate={navigateToGroup} mobile={mobileLayout} />}
        {!lastGroup && (filter === 'high' || (filter === 'focus' && isPhoto && decision.pendingHigh > 0)) && (
          <p role="status" className="px-4 py-3 text-body text-risk-info">
            {decision.pendingHigh ? `有 ${decision.pendingHigh} 条高危线索待核验，请切换到「全部」核对原文。` : '本次审查没有高危结论。'}
          </p>
        )}
        {displayGroups.map((group, index) => {
          const isLast = group === lastGroup;
          // Leave enough room to align a short final group at the top.
          return (
            <div key={group.id} className={`flow-root ${isLast ? 'min-h-full' : ''}`}>
              {renderGroup(group, index)}
              {isLast && followup}
            </div>
          );
        })}
        {!lastGroup && followup}
      </div>
    </>
  );
});

export default RiskList;
