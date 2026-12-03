'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { duplicateChallengeReasonMessage, hasDuplicateChallengeReason, normalizeChallengeText } from '@/lib/challenge';
import type { ChallengeHistoryEntry } from '@/lib/types';

const quickReasons = ['条款我理解不同', '这条法条不适用', '你漏看了上下文'];

type Props = {
  riskTitle: string;
  initialReason: string;
  history: readonly ChallengeHistoryEntry[];
  onCancel: () => void;
  onSubmit: (reason: string) => void;
};

export default function RiskChallengeDialog({ riskTitle, initialReason, history, onCancel, onSubmit }: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState(initialReason);
  const [duplicateReason, setDuplicateReason] = useState(false);
  const canSubmit = normalizeChallengeText(reason).length > 0;
  const errorId = `${titleId}-reason-error`;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    reasonRef.current?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); onCancel(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-surface border border-border bg-surface p-4 text-body shadow-xl backdrop:bg-black/35 sm:p-5"
    >
      <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">质疑结论</h2>
      <p className="mb-3 mt-1 break-words text-risk-info">{riskTitle}</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!canSubmit) return;
        if (hasDuplicateChallengeReason(reason, history)) {
          setDuplicateReason(true);
          reasonRef.current?.focus();
          return;
        }
        onSubmit(reason.trim());
      }}>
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
        <div role="group" aria-label="快捷理由" className="mt-2 flex flex-wrap gap-2">
          {quickReasons.map((quickReason) => (
            <button
              key={quickReason}
              type="button"
              onClick={() => {
                setReason((current) => {
                  const text = current.trim();
                  if (text.includes(quickReason)) return current;
                  return text ? `${text}\n${quickReason}` : quickReason;
                });
                setDuplicateReason(false);
                reasonRef.current?.focus();
              }}
              className="rounded-control border border-border px-2.5 py-1 text-auxiliary font-medium text-primary-dark hover:border-primary hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {quickReason}
            </button>
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-control border border-border px-3 py-1.5 font-semibold text-primary-dark hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
            取消
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="rounded-control bg-primary px-3 py-1.5 font-semibold text-surface enabled:hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark"
          >
            提交
          </button>
        </div>
      </form>
    </dialog>
  );
}
