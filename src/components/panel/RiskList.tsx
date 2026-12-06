'use client';

import { forwardRef, useImperativeHandle, useLayoutEffect, useState, type ReactNode } from 'react';
import { otherReviewDimension, selfCheckDimension } from '@/lib/agent/plan-rules';
import { useReviewStore } from '@/lib/store/review';
import type { ReviewDimension, RiskItem, RiskLevel } from '@/lib/types';
import RiskCard from './RiskCard';

const defaultMediumCount = 5;
const jumpHighlight = {
  audit: { duration: 2_000, ring: 'ring-2 ring-primary' },
  dimension: { duration: 1_500, ring: 'ring-2 ring-primary' },
  uncertainty: { duration: 1_500, ring: 'ring-2 ring-ink3' },
};

export type RiskListHandle = {
  locateRisk: (riskId: string) => void;
  focusDimension: (dimensionId: string, toggle: boolean) => void;
};

type JumpTarget = { elementId: string; source: keyof typeof jumpHighlight };

type Props = {
  dimensions: ReviewDimension[];
  risks: RiskItem[];
  activeId: string | null;
  auditExpanded: boolean;
  mobileLayout: boolean;
  afterFindings?: ReactNode;
  onLocate: (risk: RiskItem) => void;
  onChallenge: (risk: RiskItem, reason: string) => Promise<void>;
};

function compareQuotePosition({ quoteRange: first }: RiskItem, { quoteRange: second }: RiskItem): number {
  if (first === null) return second === null ? 0 : 1;
  if (second === null) return -1;
  return first.start - second.start;
}

function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`size-1.5 shrink-0 border-b border-r border-current ${expanded ? '-translate-y-px rotate-45' : '-rotate-45'}`}
    />
  );
}

const RiskList = forwardRef<RiskListHandle, Props>(function RiskList(
  { dimensions, risks, activeId, auditExpanded, mobileLayout, afterFindings, onLocate, onChallenge },
  ref,
) {
  const [mediumExpanded, setMediumExpanded] = useState(false);
  const [infoExpanded, setInfoExpanded] = useState(false);
  const [target, setTarget] = useState<JumpTarget | null>(null);
  const [highlighted, setHighlighted] = useState<JumpTarget | null>(null);
  const dimensionsById = new Map(dimensions.map((dimension) => [dimension.id, dimension]));
  const byLevel: Record<RiskLevel, RiskItem[]> = { high: [], medium: [], info: [] };
  for (const risk of [...risks].sort(compareQuotePosition)) {
    if (dimensionsById.get(risk.dimensionId)?.status === 'done') byLevel[risk.level].push(risk);
  }
  const { high, medium, info } = byLevel;
  const extraMedium = medium.slice(defaultMediumCount);
  const orderedRisks = [...high, ...medium, ...info];
  const firstRiskByDimension = new Map<string, RiskItem>();
  for (const risk of orderedRisks) {
    if (!firstRiskByDimension.has(risk.dimensionId)) firstRiskByDimension.set(risk.dimensionId, risk);
  }
  const uncertainRisks = [...medium, ...info].filter(({ confidence, quoteRange }) => confidence === 'low' && quoteRange === null);
  const usesClassification = dimensionsById.has(otherReviewDimension.id);

  function jumpTo(elementId: string, source: JumpTarget['source']) {
    setHighlighted(null);
    setTarget({ elementId, source });
  }

  function showRisk(risk: RiskItem, source: JumpTarget['source']) {
    if (risk.level === 'info') setInfoExpanded(true);
    if (extraMedium.some(({ id }) => id === risk.id)) setMediumExpanded(true);
    jumpTo(`risk-${risk.id}`, source);
  }

  useImperativeHandle(ref, () => ({
    locateRisk(riskId) {
      const risk = orderedRisks.find(({ id }) => id === riskId);
      if (risk) showRisk(risk, 'audit');
    },
    focusDimension(dimensionId, toggle) {
      const { focusedDimensionId, setFocusedDimensionId } = useReviewStore.getState();
      if (toggle && focusedDimensionId === dimensionId) {
        setTarget(null);
        setHighlighted(null);
        setFocusedDimensionId(null);
        return;
      }
      setFocusedDimensionId(dimensionId);
      const risk = firstRiskByDimension.get(dimensionId);
      if (risk) showRisk(risk, 'dimension');
      else jumpTo(`risk-dimension-${dimensionId}`, 'dimension');
    },
  }));

  useLayoutEffect(() => {
    if (!target) return;
    let timer: number | undefined;
    const frame = window.requestAnimationFrame(() => {
      const element = document.getElementById(target.elementId);
      if (!element) return;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (target.source !== 'dimension' || mobileLayout) element.focus({ preventScroll: true });
      element.scrollIntoView({ block: 'start', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      setHighlighted(target);
      timer = window.setTimeout(() => setHighlighted(null), jumpHighlight[target.source].duration);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [target, mobileLayout]);

  function highlightClass(elementId: string) {
    return highlighted?.elementId === elementId ? jumpHighlight[highlighted.source].ring : '';
  }

  function renderCards(items: RiskItem[], contentId?: string, expanded = true) {
    return (
      <ul id={contentId} hidden={!expanded} className={items[0]?.level === 'high' ? 'space-y-1.5' : 'space-y-2.5'}>
        {expanded && items.map((risk) => {
          const elementId = `risk-${risk.id}`;
          return (
            <li
              key={risk.id}
              id={elementId}
              tabIndex={-1}
              data-audit-highlight={(highlighted?.elementId === elementId && highlighted.source === 'audit') || undefined}
              data-uncertain-highlight={(highlighted?.elementId === elementId && highlighted.source === 'uncertainty') || undefined}
              className={`risk-enter scroll-mt-3 rounded-control focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink3 ${highlightClass(elementId)}`}
            >
              <RiskCard
                risk={risk}
                dimensionName={dimensionsById.get(risk.dimensionId)?.name}
                mobileLayout={mobileLayout}
                active={activeId === risk.id}
                onLocate={() => onLocate(risk)}
                onChallenge={(reason) => onChallenge(risk, reason)}
              />
            </li>
          );
        })}
      </ul>
    );
  }

  const uncertaintyHeading = uncertainRisks.some(({ statute, review }) => statute || review?.newStatute)
    ? '未能定位原文的结论'
    : '缺少法条依据的结论';

  return (
    <div id="review-findings" aria-live="polite" className={`min-h-24 flex-1 overflow-y-auto [scrollbar-gutter:stable] mobile:min-h-0 mobile:flex-none mobile:overflow-visible mobile:pb-3 ${auditExpanded ? 'pb-[200px]' : 'pb-[44px]'}`}>
      {high.length > 0 && (
        <section aria-labelledby="high-risk-heading" className="px-3 pb-3 pt-1">
          <h3 id="high-risk-heading" className="mb-2 flex items-baseline gap-2 text-body font-semibold text-risk-high">
            高危 <span className="text-auxiliary font-medium tabular-nums">{high.length} 条</span>
          </h3>
          {renderCards(high)}
        </section>
      )}
      {medium.length > 0 && (
        <section aria-labelledby="medium-risk-heading" className="px-3 pb-3 pt-1">
          <h3 id="medium-risk-heading" className="mb-2 flex items-baseline gap-2 text-body font-semibold text-risk-medium">
            提示 <span className="text-auxiliary font-medium tabular-nums">{medium.length} 条</span>
          </h3>
          {renderCards(medium.slice(0, defaultMediumCount))}
          {extraMedium.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={mediumExpanded}
                aria-controls="extra-medium-risks"
                onClick={() => setMediumExpanded((current) => !current)}
                className="mt-2 flex min-h-11 w-full items-center justify-between gap-2 rounded-control border border-border px-3 text-left text-body font-medium text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                {mediumExpanded ? '收起' : '展开'}其余 {extraMedium.length} 条
                <Chevron expanded={mediumExpanded} />
              </button>
              <div className={mediumExpanded ? 'mt-2' : undefined}>
                {renderCards(extraMedium, 'extra-medium-risks', mediumExpanded)}
              </div>
            </>
          )}
        </section>
      )}
      {info.length > 0 && (
        <section aria-labelledby="info-risk-heading" className="px-3 pb-3 pt-1">
          <h3 id="info-risk-heading">
            <button
              type="button"
              aria-expanded={infoExpanded}
              aria-controls="info-risks"
              onClick={() => setInfoExpanded((current) => !current)}
              className="flex min-h-11 w-full items-center gap-2 rounded-control border border-border bg-quote px-3 text-left text-body font-semibold text-risk-info hover:bg-page focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <span className="mr-auto tabular-nums">另有 {info.length} 条说明</span>
              <Chevron expanded={infoExpanded} />
            </button>
          </h3>
          <div className={infoExpanded ? 'mt-2' : undefined}>
            {renderCards(info, 'info-risks', infoExpanded)}
          </div>
        </section>
      )}
      {uncertainRisks.length > 0 && (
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
        const hasRisks = firstRiskByDimension.has(id);
        if (hasRisks && !error && !missingKeywords?.length) return null;
        const elementId = `risk-dimension-${id}`;
        return (
          <section key={id} id={elementId} tabIndex={-1} data-dimension-status={status}
            className={`mx-3 scroll-mt-3 border-t border-border px-1 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${highlightClass(elementId)}`}>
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
            {status === 'done' && !hasRisks && !error && (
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
});

export default RiskList;
