'use client';

import { useEffect, useId, useRef } from 'react';
import type { SamplePreview } from '@/lib/sample-previews';

type Props = {
  preview: SamplePreview;
  onClose: () => void;
  onConfirm: () => void;
};

const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export default function SamplePreviewDialog({ preview, onClose, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[90dvh] w-full max-w-lg rounded-surface border border-border bg-white p-0 text-body text-ink backdrop:bg-black/35 open:flex open:flex-col mobile:m-0 mobile:h-dvh mobile:max-h-none mobile:max-w-none mobile:rounded-[0px] mobile:pt-[env(safe-area-inset-top)]">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-6 py-2 mobile:px-5">
        <h2 id={titleId} className="text-heading-md font-semibold">{preview.title}</h2>
        <button type="button" aria-label="关闭示例说明" onClick={close}
          className={`size-11 rounded-control font-semibold text-primary hover:bg-primary-light ${focus}`}>关闭</button>
      </header>
      <div className="min-h-0 grow overflow-y-auto overscroll-contain px-6 py-5 leading-6 mobile:px-5">
        <p id={descriptionId} className="text-pretty text-ink-soft">{preview.description}</p>
        {preview.items.map(item => (
          <section key={item.href} className="mt-4 border-b border-border pb-2">
            <h3 className="text-heading-sm font-semibold">{item.title}</h3>
            <p className="text-[13px] text-risk-info">{item.meta}</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-pretty marker:text-ink3">
              {item.points.map(point => <li key={point}>{point}</li>)}
            </ul>
            <a href={item.href} target="_blank" rel="noreferrer" aria-label={`查看示例 PDF：${item.title}`}
              className={`inline-flex min-h-11 items-center font-semibold text-primary hover:underline ${focus}`}>查看示例 PDF ↗</a>
          </section>
        ))}
        <p className="mt-4 text-[13px] text-risk-info">{preview.note}</p>
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-3 border-t border-border px-6 py-4 mobile:px-5 mobile:pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button type="button" onClick={close}
          className={`min-h-11 rounded-control border border-border px-5 font-semibold text-primary-dark hover:border-primary ${focus}`}>取消</button>
        <button type="button" onClick={() => { close(); onConfirm(); }}
          className={`min-h-11 rounded-control bg-primary px-5 font-semibold text-white hover:bg-primary-dark ${focus}`}>{preview.confirmLabel}</button>
      </footer>
    </dialog>
  );
}
