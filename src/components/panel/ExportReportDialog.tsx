'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { buildEvidenceJson, buildReportHtml, buildReportMarkdown, reportFileName, type ReportInput } from '@/lib/report/export';

type Props = {
  getInput: () => ReportInput;
  onClose: () => void;
};

const formats = {
  html: { mime: 'text/html', build: buildReportHtml, label: '下载可打印 HTML' },
  md: { mime: 'text/markdown', build: buildReportMarkdown, label: '下载 Markdown' },
  json: { mime: 'application/json', build: buildEvidenceJson, label: '下载 JSON 证据包' },
};
type Extension = keyof typeof formats;

function download(fileName: string, ext: Extension, content: string) {
  const blob = new Blob([content], { type: `${formats[ext].mime};charset=utf-8` });
  const link = document.createElement('a');
  link.hidden = true;
  link.download = reportFileName(fileName, ext);
  const url = URL.createObjectURL(blob);
  try {
    link.href = url;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function printHtml(html: string, fallback: () => void) {
  const trigger = document.activeElement;
  const frame = document.createElement('iframe');
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0';
  let finished = false;
  let timer: number;
  function restoreFocus() {
    if (document.activeElement === frame && trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
  }
  function cleanup() {
    if (finished) return;
    finished = true;
    window.clearTimeout(timer);
    restoreFocus();
    frame.remove();
  }
  function blocked() {
    if (finished) return;
    cleanup();
    fallback();
  }
  frame.onerror = blocked;
  frame.onload = () => {
    if (finished) return;
    try {
      const target = frame.contentWindow;
      if (!target?.document.querySelector('h1') || typeof target.print !== 'function') return blocked();
      // A blocked print() may return silently without either print event.
      target.addEventListener('beforeprint', () => window.clearTimeout(timer), { once: true });
      target.addEventListener('afterprint', cleanup, { once: true });
      target.focus();
      target.print();
      // Some browsers return before firing afterprint. Keep Esc in the dialog.
      restoreFocus();
    } catch {
      blocked();
    }
  };
  timer = window.setTimeout(blocked, 4000);
  try {
    frame.srcdoc = html;
    document.body.append(frame);
  } catch {
    blocked();
  }
  return cleanup;
}

const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const button = `min-h-11 w-full rounded-control border px-4 py-2 font-semibold ${focus}`;

export default function ExportReportDialog({ getInput, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cleanupPrint = useRef<() => void>();
  const titleId = useId();
  const descriptionId = useId();
  const [message, setMessage] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      cleanupPrint.current?.();
      element?.close();
    };
  }, []);

  function close() {
    dialog.current?.close();
    onClose();
  }

  function exportReport(action: Extension | 'print') {
    setMessage('');
    cleanupPrint.current?.();
    try {
      const input = getInput();
      if (action !== 'print') {
        download(input.fileName, action, formats[action].build(input));
        return;
      }
      const html = buildReportHtml(input);
      const fallback = () => {
        try {
          download(input.fileName, 'html', html);
          setMessage('已下载可打印的 HTML，请用浏览器打开后打印为 PDF');
        } catch {
          setMessage('浏览器阻止了打印，请改用下载 HTML');
        }
      };
      cleanupPrint.current = printHtml(html, fallback);
    } catch {
      setMessage('导出失败，请检查浏览器的下载权限后重试。');
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-surface border border-border bg-surface px-5 pb-5 text-body shadow-xl backdrop:bg-black/35 mobile:px-4">
      <header className="mb-3 flex items-center justify-between border-b border-border py-2">
        <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">导出审查报告</h2>
        <button type="button" onClick={close} aria-label="关闭导出弹窗"
          className={`min-h-11 rounded-control px-2 font-semibold text-primary hover:bg-primary-light ${focus}`}>关闭</button>
      </header>
      <p id={descriptionId} className="leading-6 text-risk-info">报告包含审查结论和已有的安全体检结果，原文引句可能含个人信息。报告在本机生成和保存，不会发送给模型，请妥善保管。</p>
      <div className="mt-4 flex flex-col gap-2.5">
        <button type="button" className={`${button} border-primary bg-primary text-surface hover:bg-primary-dark`}
          onClick={() => exportReport('print')}>打印 / 另存为 PDF</button>
        {(['html', 'md', 'json'] as const).map((ext) => (
          <button type="button" key={ext}
            className={`${button} flex items-center justify-between gap-2 border-border bg-surface text-primary-dark hover:bg-primary-light`}
            onClick={() => exportReport(ext)}>
            {formats[ext].label}<span className="text-auxiliary font-medium text-risk-info">.{ext}</span>
          </button>
        ))}
      </div>
      {message && <p role="status" className="mt-3 text-auxiliary text-risk-medium">{message}</p>}
    </dialog>
  );
}
