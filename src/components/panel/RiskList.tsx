'use client';

import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { otherReviewDimension, selfCheckDimension } from '@/lib/agent/plan-rules';
import { compareRiskOrder } from '@/lib/agent/risk-summary';
import { getReviewDecision } from '@/lib/challenge';
import type { SafetyReport } from '@/lib/safety/scam-check';
import type { ReviewDimension, RiskItem } from '@/lib/types';
import DecisionCard from './DecisionCard';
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

type JumpTarget = { elementId: string; source: keyof typeof jumpHighlight };
type FindingGroup = { id: string; name: string; items: RiskItem[] };

type Props = {
  safety?: SafetyReport;
  onLocateSafetyRange?: (range: { start: number; end: number }) => void;
  dimensions: ReviewDimension[];
  risks: RiskItem[];
  activeId: string | null;
  auditExpanded: boolean;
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

function isCurrentHighRisk(risk: RiskItem) {
  return risk.level === 'high' && getReviewDecision(risk) !== 'retract';
}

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
  { dimensions, risks, activeId, auditExpanded, mobileLayout, afterFindings, onLocate, onChallenge,
    negotiationRequestId, onNegotiate, onNegotiationOpened, onExport, onStartCoach, safety, onLocateSafetyRange },
  ref,
) {
  const listRef = useRef<HTMLDivElement>(null);
  const [highOnly, setHighOnly] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState<string>();
  const [target, setTarget] = useState<JumpTarget | null>(null);
  const [highlighted, setHighlighted] = useState<JumpTarget | null>(null);
  const dimensionsById = new Map(dimensions.map((dimension) => [dimension.id, dimension]));
  const complete = dimensions.length > 0 && dimensions.every(({ status }) => status === 'done');
  const highRisks = useMemo(() => risks.filter(isCurrentHighRisk), [risks]);
  const displayGroups = useMemo(() => groupFindings(dimensions, highOnly ? highRisks : risks),
    [dimensions, highOnly, highRisks, risks]);
  const dimensionsWithFindings = new Set(risks.map(({ dimensionId }) => dimensionId));
  const uncertainRisks = risks
    .filter(({ level, confidence, quoteRange }) => level !== 'high' && confidence === 'low' && quoteRange === null)
    .sort(compareRiskOrder);
  const lastGroup = displayGroups.at(-1);
  const usesClassification = dimensionsById.has(otherReviewDimension.id);

  function showRisk(risk: RiskItem, source: JumpTarget['source']) {
    if (!isCurrentHighRisk(risk)) setHighOnly(false);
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
        <header id={headingId} className="group-header sticky top-0 z-10 flex h-10 scroll-mt-2 items-center gap-2 border-b border-border bg-surface px-3 text-[13px] font-medium">
          <span role="img" aria-label={hasRisk ? '有风险' : '无风险'} className={`size-2 shrink-0 rounded-[50%] ${hasRisk ? 'bg-primary' : 'bg-success'}`} />
          <h3 className="min-w-0 truncate text-primary-dark" title={name}>{name}</h3>
          <span className="ml-auto shrink-0 tabular-nums text-ink3">{items.length} 条</span>
        </header>
        <ul className="space-y-2 px-3 pt-2">
          {items.map((risk) => {
            const elementId = `risk-${risk.id}`;
            return (
              <li
                key={risk.id}
                id={elementId}
                tabIndex={-1}
                data-audit-highlight={(highlighted?.elementId === elementId && highlighted.source === 'audit') || undefined}
                data-uncertain-highlight={(highlighted?.elementId === elementId && highlighted.source === 'uncertainty') || undefined}
                className={`risk-enter scroll-mt-12 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink3 ${highlightClass(elementId)}`}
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
      {!highOnly && uncertainRisks.length > 0 && (
        <details className="mx-3 mb-3 rounded-control border border-border bg-quote px-3 text-risk-info">
          <summary className="min-h-11 cursor-pointer rounded-control py-3 text-auxiliary font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink3">
            {uncertaintyHeading} · {uncertainRisks.length} 条
          </summary>
          <p className="text-auxiliary">建议人工核对</p>
          <ul className="mt-1.5 divide-y divide-border pb-2">
            {uncertainRisks.map((risk) => (
              <li key={risk.id} className="flex min-h-8 items-center gap-2 py-0.5">
                <span title={risk.title} className="min-w-0 flex-1 truncate text-auxiliary">{risk.title}</span>
                <button
                  type="button"
                  aria-label={`查看「${risk.title}」`}
                  onClick={() => showRisk(risk, 'uncertainty')}
                  className="shrink-0 rounded-control border border-border px-2.5 py-0.5 text-auxiliary font-medium hover:bg-page hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink3"
                >
                  查看
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {afterFindings}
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
    </div>
  );

  return (
    <>
      {(risks.length > 0 || complete) && (
        <div role="group" aria-label="筛选审查结论" className="flex shrink-0 gap-1 px-3 pb-1 mobile:pt-1">
          {[false, true].map((onlyHigh) => (
            <button
              key={String(onlyHigh)}
              type="button"
              aria-pressed={highOnly === onlyHigh}
              aria-controls="review-findings"
              onClick={() => {
                setHighOnly(onlyHigh);
                listRef.current?.scrollTo({ top: 0 });
              }}
              className="rounded-control px-3 py-1.5 text-auxiliary font-semibold tabular-nums text-risk-info hover:bg-page aria-pressed:bg-primary-light aria-pressed:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary mobile:min-h-10"
            >
              {onlyHigh ? `只看高危 ${highRisks.length}` : `全部 ${risks.length}`}
            </button>
          ))}
        </div>
      )}
      {lastGroup && <PlanTree groups={displayGroups} activeId={activeGroupId} onNavigate={navigateToGroup} />}
      <div id="review-findings" ref={listRef} aria-live="polite" className={`min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] mobile:pb-3 ${auditExpanded ? 'pb-[200px]' : 'pb-[44px]'}`}>
        {safety && <SafetyBanner report={safety} onLocateRange={onLocateSafetyRange} />}
        {(complete || onExport || onStartCoach) && (
          <DecisionCard
            risks={risks}
            onExport={onExport}
            onStartCoach={onStartCoach}
            onLocate={onLocate}
            onNegotiate={onNegotiate ?? ((risk) => showRisk(risk, 'audit'))}
            onShowAll={() => {
              setHighOnly(false);
              requestAnimationFrame(() => {
                listRef.current?.querySelector('section[data-dim-id]')?.scrollIntoView({ block: 'start' });
              });
            }}
            onShowHigh={() => {
              setHighOnly(true);
              listRef.current?.scrollTo({ top: 0 });
            }}
          />
        )}
        {highOnly && !lastGroup && (
          <p role="status" className="px-4 py-3 text-body text-risk-info">本次审查没有高危结论。</p>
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
