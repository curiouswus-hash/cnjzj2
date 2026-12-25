'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { duplicateChallengeReasonMessage, hasDuplicateChallengeReason, normalizeChallengeText } from '@/lib/challenge';
import type { ChallengeHistoryEntry } from '@/lib/types';

type Props = {
  riskTitle: string;
  hasStatute?: boolean;
  initialReason: string;
  history: readonly ChallengeHistoryEntry[];
  onCancel: () => void;
  onSubmit: (reason: string) => void;
};

export default function RiskChallengeDialog({ riskTitle, hasStatute, initialReason, history, onCancel, onSubmit }: Props) {
  const quickReasons = hasStatute
    ? ['条款我理解不同', '这条法条不适用', '你漏看了上下文']
    : ['条款我理解不同', '你漏看了上下文', '原文依据不足'];
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState(initialReason);
  const [duplicateReason, setDuplicateReason] = useState(false);
  const canSubmit = normalizeChallengeText(reason).length > 0;
  const errorId = `${titleId}-reason-error`;

  function focusReason() {
    if (window.matchMedia('(min-width: 641px)').matches) reasonRef.current?.focus();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    focusReason();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); onCancel(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-surface border border-border bg-surface px-5 py-3.5 mobile:p-4 mobile:pb-[max(1rem,env(safe-area-inset-bottom))] text-body shadow-xl backdrop:bg-black/35"
    >
      <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">质疑结论</h2>
      <p className="mb-3 mt-1 break-words text-risk-info">{riskTitle}</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        if (hasDuplicateChallengeReason(reason, history)) {
          setDuplicateReason(true);
          focusReason();
          return;
        }
        onSubmit(reason.trim());
      }}>
        <div role="group" aria-label="快捷理由" className="mb-2 flex flex-wrap gap-2">
          {quickReasons.map((quickReason) => (
            <button data-compact
              key={quickReason}
              type="button"
              onClick={() => {
                setReason((current) => {
                  const text = current.trim();
                  if (text.includes(quickReason)) return current;
                  return text ? `${text}\n${quickReason}` : quickReason;
                });
                setDuplicateReason(false);
                focusReason();
              }}
              className="rounded-control border border-border h-9 px-3 text-[13px] leading-none font-medium text-primary-dark hover:border-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {quickReason}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor={`${titleId}-reason`}>复核理由</label>
        <textarea
          id={`${titleId}-reason`}
          ref={reasonRef}
          rows={3}
          value={reason}
          aria-invalid={duplicateReason || undefined}
          aria-describedby={duplicateReason ? errorId : undefined}
          onChange={(event) => {
            setReason(event.target.value);
            setDuplicateReason(false);
          }}
          placeholder="说说你觉得哪里不对"
          className="w-full resize-y rounded-control border border-border px-3 py-2 text-heading-sm placeholder:text-risk-info focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        />
        {duplicateReason && (
          <p id={errorId} role="alert" className="mt-1.5 text-auxiliary text-risk-high">
            {duplicateChallengeReasonMessage}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button data-compact type="button" onClick={onCancel} className="rounded-control border border-border h-9 px-3 text-[13px] leading-none font-semibold text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            取消
          </button>
          <button data-compact
            type="submit"
            disabled={!canSubmit}
            className="rounded-control bg-primary h-9 px-3 text-[13px] leading-none font-semibold text-surface enabled:hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark"
          >
            提交
          </button>
        </div>
      </form>
    </dialog>
  );
}
