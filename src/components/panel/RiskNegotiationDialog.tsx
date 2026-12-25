'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '@/lib/clipboard';
import { readNegotiation, requestNegotiation } from '@/lib/store/negotiation';
import { useReviewStore } from '@/lib/store/review';
import type { NegotiationTone, RiskItem } from '@/lib/types';

const tones = [
  { value: 'soft', label: '客气一点' },
  { value: 'firm', label: '直接一点' },
] as const;

type Props = { risk: RiskItem; onClose: () => void };
type CopyFeedback = { tone: NegotiationTone; script: string; success: boolean };

export default function RiskNegotiationDialog({ risk, onClose }: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scriptRef = useRef<HTMLDivElement>(null);
  const [tone, setTone] = useState<NegotiationTone>('soft');
  const [regeneration, setRegeneration] = useState(0);
  const [regenerating, setRegenerating] = useState(false);
  const [error, setError] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback>();
  const result = useReviewStore((state) => readNegotiation(state.negotiationCache, risk, tone));
  const script = result?.script.trim() ? result.script : undefined;
  const loading = regenerating || (!result && !error);
  const currentCopy = copyFeedback?.tone === tone && copyFeedback.script === script ? copyFeedback : undefined;
  const title = Array.from(risk.title.trim().replace(/\s+/gu, ' '));

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let active = true;
    void requestNegotiation(risk, tone, regeneration > 0).then(() => {
      if (active) setRegenerating(false);
    }, (cause: unknown) => {
      if (!active) return;
      setError(cause instanceof Error ? cause.message : '生成话术失败，请重试。');
      setRegenerating(false);
    });
    return () => { active = false; };
  }, [risk, tone, regeneration]);

  useEffect(() => {
    if (!copyFeedback?.success) return;
    const timer = window.setTimeout(() => setCopyFeedback(undefined), 1_500);
    return () => window.clearTimeout(timer);
  }, [copyFeedback]);

  function close() {
    dialogRef.current?.close();
    onClose();
  }

  function chooseTone(nextTone: NegotiationTone) {
    if (nextTone === tone) return;
    setTone(nextTone);
    setRegeneration(0);
    setRegenerating(false);
    setError('');
    setCopyFeedback(undefined);
  }

  function regenerate() {
    setError('');
    setCopyFeedback(undefined);
    setRegenerating(true);
    setRegeneration((current) => current + 1);
  }

  async function copy() {
    if (!script || loading) return;
    const success = await copyText(script, scriptRef.current);
    setCopyFeedback({ tone, script, success });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClick={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-surface border border-border bg-surface p-4 text-body shadow-xl backdrop:bg-black/35 sm:p-5"
    >
      <header className="flex items-center gap-2">
        <h2 id={titleId} title={risk.title} aria-label={risk.title} className="min-w-0 flex-1 truncate text-heading-md font-semibold text-primary-dark">
          {title.length > 20 ? `${title.slice(0, 19).join('')}…` : title.join('')}
        </h2>
        <button
          type="button"
          aria-label="关闭话术"
          onClick={close}
          className="grid size-9 shrink-0 place-items-center rounded-control text-risk-info hover:bg-primary-light hover:text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4">
            <path d="m4 4 8 8m0-8-8 8" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div role="group" aria-label="话术语气" className="mt-2 flex flex-wrap gap-2">
        {tones.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={tone === value}
            onClick={() => chooseTone(value)}
            className={`rounded-[999px] border px-3 py-1 font-medium text-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${tone === value ? 'border-primary/50 bg-primary-light' : 'border-border hover:bg-page'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-3 space-y-2 rounded-control bg-page px-3.5 py-3 sm:px-4">
        {loading ? (
          <div role="status">
            <p className="text-risk-info">正在组织措辞…</p>
            <div aria-hidden="true" className="mt-3 space-y-3 motion-safe:animate-pulse">
              <div className="h-2.5 w-full rounded-control bg-border" />
              <div className="h-2.5 w-11/12 rounded-control bg-border" />
              <div className="h-2.5 w-3/4 rounded-control bg-border" />
            </div>
          </div>
        ) : (
          <>
            {result?.incomplete && (
              <p role="status" className="text-auxiliary text-risk-medium">表述可能不完整，可重新生成再试一次。</p>
            )}
            {script && (
              <div ref={scriptRef} className="select-text space-y-2.5 whitespace-pre-wrap break-words text-body leading-[1.9] selection:bg-primary-light selection:text-primary-dark">
                {script.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              </div>
            )}
            {error && <p role="alert" className="text-risk-high">{error}</p>}
          </>
        )}
      </div>
      {currentCopy?.success === false && <p role="alert" className="mt-2 text-auxiliary text-risk-high">复制失败，请选中话术手动复制。</p>}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={regenerate}
          className="rounded-control border border-border px-3 py-1.5 font-semibold text-primary-dark enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:text-risk-info"
        >
          重新生成
        </button>
        <button
          type="button"
          disabled={loading || !script}
          onClick={() => { void copy(); }}
          className="min-w-[4.75rem] rounded-control bg-primary px-3 py-1.5 font-semibold text-surface enabled:hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:bg-primary-light disabled:text-primary-dark"
        >
          <span aria-live="polite">{currentCopy?.success ? '已复制' : '复制'}</span>
        </button>
      </div>
    </dialog>
  );
}
