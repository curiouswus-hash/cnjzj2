'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { PhotoAmountConflict } from '@/lib/types';
import type { DuplicateInspection } from '@/lib/ocr/order';

type Item = DuplicateInspection & { firstFile: File; secondFile: File; signaturePages: number[] };
type Props = {
  items: readonly Item[];
  amountConflicts?: readonly PhotoAmountConflict[];
  total: number;
  onCancel(): void;
  onContinueAll(): void;
  onRemoveAndContinue(): void;
};

function Thumb({ file, label }: { file: File; label: string }) {
  const [url, setUrl] = useState('');

  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);

  return (
    <figure>
      <div className="aspect-[3/4] w-full overflow-hidden rounded-control border border-border bg-risk-info-bg">
        {url && <img src={url} alt={label} className="h-full w-full object-contain" />}
      </div>
      <figcaption className="mt-1 text-center text-auxiliary text-ink-soft">{label}</figcaption>
    </figure>
  );
}

export default function PhotoOverlapDialog({ items, amountConflicts, total, onCancel, onContinueAll, onRemoveAndContinue }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const removableCount = items.filter(item => item.removable).length;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // 多组照片时，默认聚焦底部按钮会把第一组和说明滚出视口。
    title.current?.focus({ preventScroll: true });
    element?.scrollTo({ top: 0 });
    return () => element?.close();
  }, []);

  function close(callback: () => void) {
    dialog.current?.close();
    callback();
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); close(onCancel); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-surface border border-border bg-surface p-4 text-body shadow-xl backdrop:bg-black/35 sm:p-5">
      <h2 ref={title} tabIndex={-1} id={titleId} className="text-heading-md font-semibold text-primary-dark outline-none">发现疑似重复照片</h2>
      <p id={descriptionId} className="mt-2 leading-6 text-ink-soft">请对照两张原图确认是否拍重。签字盖章页和仅部分重复的照片不会自动移除。</p>
      {!!amountConflicts?.length && (
        <div role="alert" className="mt-3 rounded-control border border-risk-medium/30 bg-risk-medium-bg px-3 py-2 leading-6 text-risk-medium">
          <ul className="space-y-1">{amountConflicts.map(item => <li key={`${item.first}-${item.second}-${item.kind}`}>{item.message}</li>)}</ul>
          <p className="mt-1 text-auxiliary">已按清晰原文审查；半页、遮挡或字迹不清的金额请把整页拍全重拍，不要只拍一半或截掉文字。</p>
          <button type="button" data-compact onClick={() => close(onCancel)}
            className="mt-1 h-8 rounded-control px-2 text-[12.5px] font-semibold underline underline-offset-2 focus-visible:outline-primary">返回核对照片</button>
        </div>
      )}
      <ul className="mt-3 space-y-3">
        {items.map(item => {
          const { first, second } = item;
          const sig = item.signaturePages[0] ?? second;
          return (
            <li key={`${first}-${second}`} className="rounded-control border border-border p-2">
              <div className="grid grid-cols-2 gap-2">
                <Thumb file={item.firstFile} label={`第 ${first} 张`} />
                <Thumb file={item.secondFile} label={`第 ${second} 张`} />
              </div>
              <p className="mt-1.5 leading-6">
                {item.removable ? `条款高度重复，将移除第 ${second} 张`
                  : item.reason === 'signature' ? `第 ${sig} 张是签字盖章页，不自动移除`
                  : '仅部分条款重复，不自动移除'}
              </p>
            </li>
          );
        })}
      </ul>
      {removableCount > 0 && (
        <p className="mt-2 text-auxiliary text-risk-info">移除后会按剩余 {total - removableCount} 张照片重新编号保存。</p>
      )}
      {!!amountConflicts?.length && <p className="mt-2 text-auxiliary text-risk-info">金额冲突会带入审查页持续提示。</p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={() => close(onCancel)}
          className="min-h-11 rounded-control px-3 font-semibold text-primary-dark hover:bg-primary-light focus-visible:outline-primary">取消</button>
        <button type="button" onClick={() => close(onContinueAll)}
          className={`min-h-11 rounded-control px-3 font-semibold focus-visible:outline-primary ${removableCount === 0
            ? 'bg-primary text-surface hover:bg-primary-dark'
            : 'border border-border text-primary-dark hover:border-primary'}`}>保留全部并继续</button>
        {removableCount > 0 && (
          <button type="button" onClick={() => close(onRemoveAndContinue)}
            className="min-h-11 rounded-control bg-primary px-3 font-semibold text-surface hover:bg-primary-dark focus-visible:outline-primary">
            移除 {removableCount} 张重复页并继续
          </button>
        )}
      </div>
    </dialog>
  );
}
