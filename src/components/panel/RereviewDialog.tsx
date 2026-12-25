'use client';

import { useEffect, useId, useRef } from 'react';

type Props = { onCancel: () => void; onConfirm: () => void };

export default function RereviewDialog({ onCancel, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close(callback: () => void) {
    dialog.current?.close();
    callback();
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); close(onCancel); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-surface border border-border bg-surface px-5 py-3.5 mobile:p-4 text-body shadow-xl backdrop:bg-black/35">
      <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">重新审查？</h2>
      <p id={descriptionId} className="mt-2 leading-6 text-ink-soft">将重新调用模型，当前结论、复核记录和核对进度会被替换。</p>
      <div className="mt-4 flex justify-end gap-2">
        <button data-compact type="button" onClick={() => close(onCancel)}
          className="h-9 text-[13px] leading-none rounded-control border border-border px-3 font-semibold text-primary-dark hover:border-primary focus-visible:outline-primary">取消</button>
        <button data-compact type="button" onClick={() => close(onConfirm)}
          className="h-9 text-[13px] leading-none rounded-control bg-primary px-3 font-semibold text-surface hover:bg-primary-dark focus-visible:outline-primary">重新审查</button>
      </div>
    </dialog>
  );
}
