'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { baselinePrivacyNotice } from '@/lib/baseline/privacy';
import { redactionCounts, totalRedactions, type RedactionResult } from '@/lib/privacy/redact';

type Props = {
  enabled: boolean;
  redaction: RedactionResult | null;
  busy: boolean;
  onChange: (enabled: boolean) => void;
  onClose: () => void;
};

const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export default function PrivacyShieldDialog({ enabled, redaction, busy, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    const region = previewRef.current;
    const first = region?.querySelector('mark');
    if (region && first) {
      region.scrollTop = first.getBoundingClientRect().top - region.getBoundingClientRect().top - region.clientHeight / 3;
    }
  }, [redaction]);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function change(next: boolean) {
    setConfirming(false);
    onChange(next);
  }

  const preview = redaction?.masked.slice(0, 800) ?? '';
  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); close(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-surface border border-border bg-surface px-5 py-3.5 text-body shadow-xl backdrop:bg-black/35 open:flex open:flex-col mobile:m-0 mobile:h-dvh mobile:max-h-none mobile:w-full mobile:max-w-none mobile:rounded-[0px] mobile:p-4 mobile:pb-[max(1rem,env(safe-area-inset-bottom))] mobile:pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="shrink-0 mb-3 flex items-center justify-between border-b border-border bg-surface pb-2">
        <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">隐私护盾</h2>
        <button data-compact type="button" onClick={close} aria-label="关闭隐私护盾弹窗"
          className={`grid size-9 place-items-center rounded-control text-xl leading-none text-primary hover:bg-primary-light ${focus}`}><span aria-hidden="true">×</span><span className="sr-only">关闭</span></button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <p>开启后，识别到的姓名、身份证、手机号、住址等会先在本机替换为占位符，再发送给模型。模型返回后在本机还原。原始 PDF 不会上传。</p>
        <div className="my-3 rounded-control bg-page p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-semibold" role="status">{enabled ? (redaction ? `已在本机脱敏 ${totalRedactions(redaction)} 处` : '正在读取合同…') : '隐私护盾未开启'}</p>
              <p className="text-auxiliary text-risk-info">{busy ? '本次请求完成后可切换' : '更改仅对后续请求生效'}</p>
            </div>
            <button data-compact type="button" role="switch" aria-checked={enabled} aria-label="本机脱敏" disabled={busy}
              onClick={() => enabled ? setConfirming(true) : change(true)}
              className={`flex h-9 text-[13px] leading-none shrink-0 items-center gap-2 rounded-control px-3 font-semibold disabled:opacity-60 ${focus}`}>
              {enabled ? '已开启' : '开启'}
              <span className={`flex h-6 w-11 items-center rounded-[20px] p-1 ${enabled ? 'justify-end bg-success' : 'bg-risk-info'}`}>
                <span className="size-4 rounded-[50%] bg-surface" />
              </span>
            </button>
          </div>
          {redaction && (
            <ul className="mt-2 flex flex-wrap gap-1.5 text-auxiliary font-medium text-success">
              {redactionCounts(redaction).map((count) => <li key={count} className="rounded-[4px] bg-success-bg px-2 py-1">{count}</li>)}
            </ul>
          )}
          {(confirming || !enabled) && (
            <div className="mt-2 rounded-control bg-risk-high-bg p-3 text-risk-high">
              <p role="alert">关闭后，合同原文（含个人信息）会发送给模型服务。</p>
              {confirming && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button data-compact type="button" onClick={() => setConfirming(false)} className={`h-9 text-[13px] leading-none rounded-control bg-surface px-3 text-primary ${focus}`}>保持开启</button>
                  <button data-compact type="button" disabled={busy} onClick={() => change(false)} className={`h-9 text-[13px] leading-none rounded-control bg-risk-high px-3 text-white ${focus}`}>确认关闭</button>
                </div>
              )}
            </div>
          )}
        </div>
        {redaction && (
          <section>
            <h3 className="mb-2 font-semibold">以下是将发送给模型的文字（节选）</h3>
            <div ref={previewRef} tabIndex={0} role="region" aria-label="脱敏文字预览"
              className={`max-h-[28dvh] overflow-y-auto overscroll-contain whitespace-pre-wrap rounded-control border border-border bg-quote p-3 text-[13px] leading-6 [overflow-wrap:anywhere] ${focus}`}>
              {preview.split(/(【(?:姓名|身份证|手机|银行卡|邮箱|学号|住址)\d+】)/u).map((part, i) =>
                i % 2 ? <mark key={i} className="bg-primary-light font-semibold text-primary-dark">{part}</mark> : part)}
              {redaction.masked.length > preview.length && '…'}
            </div>
          </section>
        )}
        <ul className="mt-3 list-disc space-y-1.5 pl-4 text-auxiliary text-risk-info">
          <li>自动识别可能遗漏个人信息，发送前请核对合同。关闭护盾后，原文会发送给模型。</li>
          <li>{baselinePrivacyNotice}</li>
          <li>拍照或扫描件识别时，处理后的图片会发给视觉模型提取文字。隐私护盾仅处理识别后的文字。</li>
        </ul>
      </div>
    </dialog>
  );
}
