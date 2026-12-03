'use client';

import { useState, type PointerEvent } from 'react';
import { getReviewDecision, maxChallengeCount } from '@/lib/challenge';
import type { RiskItem, Statute } from '@/lib/types';
import RiskChallengeDialog from './RiskChallengeDialog';
import RiskNegotiationDialog from './RiskNegotiationDialog';

const levelStyles = {
  high: { label: '高危', badge: 'bg-risk-high-bg text-risk-high', border: 'border-l-risk-high' },
  medium: { label: '提示', badge: 'bg-risk-medium-bg text-risk-medium', border: 'border-l-risk-medium' },
  info: { label: '说明', badge: 'bg-risk-info-bg text-risk-info', border: 'border-l-risk-info' },
};

const confidenceLabels = { high: '高', medium: '中', low: '低' };

type Props = {
  risk: RiskItem;
  active: boolean;
  onLocate: () => void;
  onChallenge: (reason: string) => Promise<void>;
};

function formatStatute({ code, article, text }: Statute) {
  return `${code}${article}。${text}`;
}

export default function RiskCard({ risk, active, onLocate, onChallenge }: Props) {
  const [challengeOpen, setChallengeOpen] = useState(false);
  const [negotiationOpen, setNegotiationOpen] = useState(false);
  const [draftReason, setDraftReason] = useState('');
  const [challengeError, setChallengeError] = useState('');
  const [historyVisibility, setHistoryVisibility] = useState<'hover' | 'open' | null>(null);
  const { challengeHistory = [], challengeCount = challengeHistory.length } = risk;
  const historyId = `risk-${risk.id}-history`;
  const historyOpen = historyVisibility !== null;
  const style = levelStyles[risk.level];
  const checking = risk.status === 'challenged';
  const decision = getReviewDecision(risk);
  const retracted = decision === 'retract';
  const upheld = decision === 'uphold';
  const reviewed = upheld || retracted;
  const canLocate = !!risk.quoteRange && !checking;
  const atLimit = challengeCount >= maxChallengeCount;
  const canChallenge = !checking && !atLimit;
  const challengeLabel = atLimit
    ? `已复核 ${maxChallengeCount} 次`
    : challengeCount > 0 ? '仍不对？再说一次' : '这里判断不对？';
  const statusLabel = retracted
    ? '结论已撤回 · 仅保留建议'
    : upheld ? '结论维持' : `置信度 ${confidenceLabels[risk.confidence]}`;

  function previewHistory(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') setHistoryVisibility((current) => current ?? 'hover');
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
        data-risk-status={risk.status}
        onClick={canLocate ? () => { if (window.getSelection()?.type !== 'Range') onLocate(); } : undefined}
        className={`relative rounded-control border border-l-[3px] bg-surface px-3 py-2.5 text-auxiliary ${retracted ? 'border-l-border' : style.border} ${
          active ? 'border-primary' : 'border-border'
        } ${canLocate ? 'cursor-pointer hover:border-y-primary/50 hover:border-r-primary/50' : ''}`}
      >
        <div className={retracted ? 'opacity-[0.55]' : undefined}>
          <header className={`flex items-baseline gap-2 ${retracted ? 'pr-20' : ''}`}>
            <span className={`shrink-0 rounded px-1.5 py-0.5 font-semibold ${style.badge}`}>{style.label}</span>
            <h3 id={`risk-${risk.id}-title`} className={`min-w-0 break-words text-body font-semibold text-primary-dark ${retracted ? 'line-through' : ''}`}>
              {risk.title}
            </h3>
          </header>
          {!risk.quoteRange && <p className="mt-1 text-risk-info">该结论未能精确定位到原文，请人工核对</p>}
          <div className="my-2 flex items-start gap-2 rounded-r-control border-l-2 border-l-quote-line bg-quote px-2.5 py-2">
            <blockquote className="min-w-0 flex-1 whitespace-pre-line break-words font-serif text-body text-gray-800">
              {risk.quote}
            </blockquote>
            {risk.quoteRange && (
              <button
                type="button"
                disabled={checking}
                onClick={(event) => { event.stopPropagation(); onLocate(); }}
                className="shrink-0 rounded border border-border bg-surface px-2 py-0.5 font-sans font-semibold text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
              >
                定位
              </button>
            )}
          </div>
          <dl className="grid grid-cols-[26px_minmax(0,1fr)] gap-x-2 gap-y-1 break-words">
            {risk.statute && (
              <>
                <dt className="font-semibold text-primary-dark">依据</dt>
                <dd>{formatStatute(risk.statute)}</dd>
              </>
            )}
            {upheld && risk.review?.newStatute && (
              <>
                <dt className="font-semibold text-primary-dark">补充</dt>
                <dd>{formatStatute(risk.review.newStatute)}</dd>
              </>
            )}
            <dt className="font-semibold text-primary-dark">问题</dt>
            <dd>{risk.issue}</dd>
            <dt className="font-semibold text-primary-dark">建议</dt>
            <dd>{risk.advice}</dd>
          </dl>
        </div>
        {risk.review && (
          <p role="status" className="mt-2 whitespace-pre-line break-words border-t border-border pt-2 text-black">
            <span className="mr-1 font-semibold">复核理由</span>{risk.review.reason}
          </p>
        )}
        {challengeError && <p role="alert" className="mt-2 break-words text-risk-high">{challengeError}</p>}
        <footer
          className="mt-2 cursor-auto border-t border-border pt-2"
          onPointerLeave={() => setHistoryVisibility((current) => current === 'hover' ? null : current)}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className={reviewed ? 'font-medium text-black' : 'text-risk-info'}>
              {statusLabel}{upheld && risk.review?.newStatute && ' · 证据已补充'}
            </span>
            <div
              className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5"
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
                className="rounded-control border border-border px-2.5 py-1 font-medium text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:pointer-events-none disabled:border-transparent disabled:bg-page disabled:text-risk-info"
              >
                {challengeLabel}
              </button>
              {challengeCount === 0 && (
                <span id={`risk-${risk.id}-challenge-description`} className="text-[10px] text-risk-info">可推翻</span>
              )}
              {challengeHistory.length > 0 && (
                <button
                  type="button"
                  disabled={checking}
                  aria-label={atLimit ? '查看复核历史' : undefined}
                  aria-controls={historyId}
                  aria-expanded={historyOpen}
                  onPointerEnter={previewHistory}
                  onClick={() => setHistoryVisibility((current) => current === 'open' ? null : 'open')}
                  className="flex min-h-8 min-w-8 items-center justify-center gap-1 rounded px-1.5 py-1 text-risk-info hover:bg-primary-light hover:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {!atLimit && `已复核 ${challengeCount} 次`}
                  <svg aria-hidden="true" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className={`size-3 ${historyOpen ? 'rotate-180' : ''}`}>
                    <path d="m2.5 4.5 3.5 3.5 3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={checking}
                onClick={() => {
                  setHistoryVisibility(null);
                  setNegotiationOpen(true);
                }}
                className="whitespace-nowrap rounded-control border border-border px-2.5 py-1 font-medium text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:text-risk-info"
              >
                怎么跟对方说
              </button>
            </div>
          </div>
          {challengeHistory.length > 0 && (
            <ol
              id={historyId}
              hidden={!historyOpen}
              onClick={(event) => event.stopPropagation()}
              className="mt-2 space-y-1.5 rounded-control bg-page px-2.5 py-2"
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
      {retracted && (
        <span className="pointer-events-none absolute right-3 top-3 -rotate-[3.5deg] rounded-control border-2 border-risk-high bg-surface px-1.5 py-0.5 text-body font-bold text-risk-high">
          已修正
        </span>
      )}
    </div>
  );
}
