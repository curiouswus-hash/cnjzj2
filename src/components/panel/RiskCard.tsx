'use client';

import { useEffect, useState, type PointerEvent } from 'react';
import { selfCheckDimension } from '@/lib/agent/plan-rules';
import { getReviewDecision, maxChallengeCount } from '@/lib/challenge';
import { useReviewStore } from '@/lib/store/review';
import type { RiskItem, Statute } from '@/lib/types';
import EvidenceChain from './EvidenceChain';
import RiskChallengeDialog from './RiskChallengeDialog';
import RiskNegotiationDialog from './RiskNegotiationDialog';

const levelStyles = {
  high: { label: '高危', badge: 'rounded-[3px] bg-risk-high text-[11px] text-white', border: 'border-l-risk-high' },
  medium: { label: '提示', badge: 'rounded bg-risk-medium-bg text-risk-medium', border: 'border-l-risk-medium' },
  info: { label: '说明', badge: 'rounded bg-risk-info-bg text-risk-info', border: 'border-l-risk-info' },
};

type Props = {
  risk: RiskItem;
  dimensionName?: string;
  mobileLayout: boolean;
  active: boolean;
  onLocate: () => void;
  autoOpenNegotiation?: boolean;
  onNegotiationOpened?: () => void;
  onChallenge: (reason: string) => Promise<void>;
};

function formatStatute({ code, article, text }: Statute) {
  return `${code}${article}。${text}`;
}

export default function RiskCard({
  risk, dimensionName, mobileLayout, active, onLocate, onChallenge, autoOpenNegotiation, onNegotiationOpened,
}: Props) {
  const imageLabel = useReviewStore((state) => state.sourceMode === 'image'
    ? state.file?.image?.origin === 'pdf-scan' ? '扫描件识别' : '拍照识别'
    : undefined);
  const isPhoto = !!imageLabel;
  const [detailsExpanded, setDetailsExpanded] = useState(risk.level === 'high');
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [negotiationOpen, setNegotiationOpen] = useState(false);
  const [draftReason, setDraftReason] = useState('');
  const [challengeError, setChallengeError] = useState('');
  const [historyVisibility, setHistoryVisibility] = useState<'hover' | 'open' | null>(null);
  const { challengeHistory = [], challengeCount = challengeHistory.length } = risk;
  const historyId = `risk-${risk.id}-history`;
  const detailsId = `risk-${risk.id}-details`;
  const historyOpen = historyVisibility !== null;
  const style = levelStyles[risk.level];
  const compact = risk.level === 'high' && mobileLayout;
  const collapsible = compact || mobileLayout;
  const expanded = !collapsible || detailsExpanded;
  const checking = risk.status === 'challenged';
  const decision = getReviewDecision(risk);
  const retracted = decision === 'retract';
  const upheld = decision === 'uphold';
  const reviewed = upheld || retracted;
  const exactLocation = !isPhoto && risk.quoteRange !== null;
  const canLocate = exactLocation && !checking;
  const { approxPage, approxPercent } = risk;
  const photoLocation = approxPage !== undefined && approxPercent !== undefined
    ? `${imageLabel} · 第 ${approxPage} 页 · 约 ${Math.round(approxPercent * 100)}% 位置`
    : null;
  const hasQuickLocation = exactLocation || (compact && isPhoto && photoLocation !== null);
  const atLimit = challengeCount >= maxChallengeCount;
  const canChallenge = !checking && !atLimit;
  const challengeLabel = atLimit
    ? `已复核 ${maxChallengeCount} 次`
    : challengeCount > 0 ? '仍不对？再说一次' : '这里判断不对？';
  const supplementalStatute = upheld ? risk.review?.newStatute : undefined;
  const basisStatute = risk.statute ?? supplementalStatute;
  const isSelfCheck = risk.dimensionId === selfCheckDimension.id;
  const evidenceLabel = isPhoto
    ? basisStatute ? '有法条依据' : ''
    : exactLocation ? basisStatute ? '原文已定位 · 有法条依据' : '原文已定位' : '未能定位原文';
  const statusLabel = retracted
    ? '结论已撤回 · 仅保留建议'
    : upheld ? ['结论维持', evidenceLabel].filter(Boolean).join(' · ') : evidenceLabel;

  useEffect(() => {
    if (!autoOpenNegotiation) return;
    setDetailsExpanded(true);
    setNegotiationOpen(true);
    onNegotiationOpened?.();
  }, [autoOpenNegotiation, onNegotiationOpened]);

  function previewHistory(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') setHistoryVisibility((current) => current ?? 'hover');
  }

  function toggleDetails() {
    setDetailsExpanded((current) => !current);
  }

  function handleCardClick() {
    if (checking || window.getSelection()?.type === 'Range') return;
    if (collapsible) toggleDetails();
    else if (canLocate) onLocate();
  }

  async function handleChallenge(reason: string) {
    setDraftReason(reason);
    setChallengeOpen(false);
    setChallengeError('');
    try {
      await onChallenge(reason);
      setDraftReason('');
    } catch (error) {
      setChallengeError(error instanceof Error ? error.message : '复核这条结论失败，请重试。');
    }
  }

  return (
    <div className="relative">
      <article
        aria-labelledby={`risk-${risk.id}-title`}
        data-risk-level={risk.level}
        data-risk-status={risk.status}
        onClick={handleCardClick}
        className={`relative rounded-control border border-l-[3px] bg-surface px-3 text-auxiliary ${compact ? 'py-1' : 'py-2.5 mobile:py-1.5'} ${retracted ? 'border-l-border' : style.border} ${
          active ? 'border-primary' : 'border-border'
        } ${canLocate || collapsible ? 'cursor-pointer hover:border-y-primary/50 hover:border-r-primary/50' : ''}`}
      >
        <div className={retracted ? 'opacity-[0.55]' : undefined}>
          <header className={`flex gap-2 ${collapsible ? 'items-center' : 'items-baseline'} ${retracted && !collapsible ? 'pr-20' : ''}`}>
            {compact && retracted && <span className="shrink-0 text-risk-info">已撤回</span>}
            <span className={`shrink-0 px-1.5 py-0.5 font-semibold ${style.badge}`}>{style.label}</span>
            <h4 id={`risk-${risk.id}-title`} className={`min-w-0 break-words text-body font-semibold text-primary-dark ${retracted ? 'line-through' : ''} ${!compact && !expanded ? 'line-clamp-2' : ''}`}>
              {risk.title}
            </h4>
            {collapsible && (
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {hasQuickLocation && (
                  <button
                    type="button"
                    title={photoLocation ?? undefined}
                    disabled={checking}
                    onClick={(event) => { event.stopPropagation(); onLocate(); }}
                    className={`rounded-control border border-border px-2 font-semibold text-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${compact ? 'min-h-9' : ''}`}
                  >
                    定位
                  </button>
                )}
                <button
                  type="button"
                  aria-label={expanded ? '收起结论详情' : '展开结论详情'}
                  aria-controls={detailsId}
                  aria-expanded={expanded}
                  disabled={checking}
                  onClick={(event) => { event.stopPropagation(); toggleDetails(); }}
                  className={`rounded-control px-2 text-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${compact ? 'min-h-9' : ''}`}
                >
                  {expanded ? '收起' : '展开'}
                </button>
              </div>
            )}
          </header>
          {risk.exaggerated && (
            <p className={`mt-1 break-words font-medium ${retracted ? 'text-black' : 'text-risk-medium'}`}>
              结论可能超出引文范围，请核对原文中的条件和限定
            </p>
          )}
          {isPhoto && (!compact || expanded) && (photoLocation ? (
            <button
              type="button"
              disabled={checking}
              onClick={(event) => { event.stopPropagation(); onLocate(); }}
              className="mt-1 min-h-8 rounded-control py-1 text-left text-risk-info underline underline-offset-2 enabled:hover:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary mobile:min-h-9"
            >
              {photoLocation}
            </button>
          ) : (
            <p className="mt-1 text-risk-info">{imageLabel} · 位置未能确认</p>
          ))}
          {!compact && !expanded && (
            <p className="my-0.5 line-clamp-2 break-words text-risk-info">{risk.issue}</p>
          )}
          <div id={detailsId} hidden={!expanded}>
            {!isPhoto && !exactLocation && <p className="mt-1 text-risk-info">该结论未能精确定位到原文，请人工核对</p>}
            <div className="my-2 flex items-start gap-2 rounded-r-control border-l-2 border-l-quote-line bg-quote px-2.5 py-2">
              <blockquote className="min-w-0 flex-1 whitespace-pre-line break-words font-serif text-body text-gray-800">
                {risk.quote}
              </blockquote>
              {exactLocation && !collapsible && (
                <button
                  type="button"
                  disabled={checking}
                  onClick={(event) => { event.stopPropagation(); onLocate(); }}
                  className="shrink-0 rounded border border-border bg-surface px-2 py-0.5 font-sans font-semibold text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary mobile:hidden"
                >
                  定位
                </button>
              )}
            </div>
            <dl className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-2 gap-y-1 break-words mobile:grid-cols-1 mobile:gap-y-0 mobile:[&>dd+dt]:mt-1.5">
              <dt className="font-semibold text-primary-dark">依据</dt>
              <dd data-basis={basisStatute ? 'statute' : isSelfCheck ? 'contract' : 'general'}>
                {basisStatute ? formatStatute(basisStatute) : isSelfCheck ? '合同原文对照' : '一般法律原理 · 未引用法条'}
              </dd>
              {risk.statute && supplementalStatute && (
                <>
                  <dt className="font-semibold text-primary-dark">补充</dt>
                  <dd>{formatStatute(supplementalStatute)}</dd>
                </>
              )}
              <dt className="font-semibold text-primary-dark">问题</dt>
              <dd>{risk.issue}</dd>
              <dt className="font-semibold text-primary-dark">建议</dt>
              <dd>{risk.advice}</dd>
            </dl>
            <EvidenceChain risk={risk} imageLabel={imageLabel} />
            {risk.review && (
              <p role="status" className="mt-2 whitespace-pre-line break-words border-t border-border pt-2 text-black">
                <span className="mr-1 font-semibold">复核理由</span>{risk.review.reason}
              </p>
            )}
          </div>
        </div>
        {challengeError && <p role="alert" className="mt-2 break-words text-risk-high">{challengeError}</p>}
        <footer
          hidden={compact && !expanded}
          className="mt-2 cursor-auto border-t border-border pt-2 mobile:mt-1.5 mobile:pt-1"
          onPointerLeave={() => setHistoryVisibility((current) => current === 'hover' ? null : current)}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mobile:gap-y-2">
            {statusLabel && <span className={reviewed ? 'font-medium text-black' : 'text-risk-info'}>{statusLabel}</span>}
            {risk.level === 'high' && (
              <span className="text-risk-info">
                {risk.verification?.status === 'supported' ? '逐句核验通过'
                  : !risk.verification || risk.verification.status === 'pending' ? '核验未完成' : '待核对'}
              </span>
            )}
            <div
              className={`ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5 mobile:w-full mobile:grid-cols-2 mobile:items-stretch mobile:gap-2 ${expanded ? 'mobile:grid' : 'mobile:hidden'}`}
              onPointerEnter={atLimit ? previewHistory : undefined}
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                disabled={!canChallenge}
                title={atLimit ? undefined : '指出这条哪里判断错了，AI 会重新核查，可能撤回结论'}
                aria-describedby={challengeCount === 0 ? `risk-${risk.id}-challenge-description` : undefined}
                onClick={() => {
                  setHistoryVisibility(null);
                  setChallengeOpen(true);
                }}
                className="rounded-control border border-border px-2.5 py-1 font-medium text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:border-transparent disabled:bg-page disabled:text-risk-info mobile:px-3 mobile:py-2.5"
              >
                {challengeLabel}
              </button>
              {challengeCount === 0 && (
                <span id={`risk-${risk.id}-challenge-description`} className="text-[10px] text-risk-info mobile:sr-only">可推翻</span>
              )}
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={checking}
                onClick={() => {
                  setHistoryVisibility(null);
                  setNegotiationOpen(true);
                }}
                className="order-1 whitespace-nowrap rounded-control border border-border px-2.5 py-1 font-medium text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:text-risk-info mobile:order-none mobile:whitespace-normal mobile:px-3 mobile:py-2.5"
              >
                怎么跟对方说
              </button>
              {challengeHistory.length > 0 && (
                <button
                  type="button"
                  disabled={checking}
                  aria-label={atLimit ? '查看复核历史' : undefined}
                  aria-controls={historyId}
                  aria-expanded={historyOpen}
                  onPointerEnter={previewHistory}
                  onClick={() => setHistoryVisibility((current) => current === 'open' ? null : 'open')}
                  className="flex min-h-8 min-w-8 items-center justify-center gap-1 rounded px-1.5 py-1 text-risk-info hover:bg-primary-light hover:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary mobile:col-span-2 mobile:justify-self-end"
                >
                  {!atLimit && `已复核 ${challengeCount} 次`}
                  <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className={`size-3 ${historyOpen ? 'rotate-180' : ''}`}>
                    <path d="m2.5 4.5 3.5 3.5 3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>
          </div>
          {challengeHistory.length > 0 && (
            <ol
              id={historyId}
              hidden={!historyOpen}
              onClick={(event) => event.stopPropagation()}
              className={`mt-2 space-y-1.5 rounded-control bg-page px-2.5 py-2 ${expanded ? '' : 'mobile:hidden'}`}
            >
              {challengeHistory.map(({ order, reason, decision }) => (
                <li key={order} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-2">
                  <span className="font-medium text-primary-dark">第 {order} 次</span>
                  <span className="line-clamp-2 break-words text-risk-info">{reason}</span>
                  <span className="font-medium">{decision === 'uphold' ? '维持' : '撤回'}</span>
                </li>
              ))}
            </ol>
          )}
          {negotiationOpen && !checking && (
            <RiskNegotiationDialog risk={risk} onClose={() => setNegotiationOpen(false)} />
          )}
          {dimensionName && <p className="mt-1 text-[11px] leading-4 text-ink3">{dimensionName}</p>}
        </footer>
        {checking && (
          <div role="status" className="absolute inset-0 z-10 grid place-items-center rounded-control bg-surface/80 px-3 text-center text-body font-semibold text-primary-dark">
            正在复核这条结论…
          </div>
        )}
        {challengeOpen && canChallenge && (
          <RiskChallengeDialog
            riskTitle={risk.title}
            initialReason={draftReason}
            history={challengeHistory}
            onCancel={() => setChallengeOpen(false)}
            onSubmit={(reason) => { void handleChallenge(reason); }}
          />
        )}
      </article>
      {retracted && !compact && (
        <span className="pointer-events-none absolute right-3 top-3 -rotate-[3.5deg] rounded-control border-2 border-risk-high bg-surface px-1.5 py-0.5 text-body font-bold text-risk-high mobile:hidden">
          已修正
        </span>
      )}
    </div>
  );
}
