'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { copyText } from '@/lib/clipboard';
import { loadPdfExporter } from '@/lib/report/pdf';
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

function saveBlob(fileName: string, ext: Extension | 'pdf', blob: Blob) {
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

function download(fileName: string, ext: Extension, content: string) {
  saveBlob(fileName, ext, new Blob([content], { type: `${formats[ext].mime};charset=utf-8` }));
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
const button = `h-9 px-3 text-[13px] leading-none w-full rounded-control border font-semibold disabled:opacity-60 ${focus}`;
const pdfError = 'PDF 生成失败，请改用打印或下载 HTML';

export default function ExportReportDialog({ getInput, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cleanupPrint = useRef<() => void>();
  const titleId = useId();
  const descriptionId = useId();
  const [message, setMessage] = useState('');
  const [exportPdf, setExportPdf] = useState<Awaited<ReturnType<typeof loadPdfExporter>>>();
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    let active = true;
    void loadPdfExporter().then(exporter => {
      if (active) setExportPdf(() => exporter);
    }).catch(() => { if (active) setMessage(pdfError); });
    return () => {
      active = false;
      cleanupPrint.current?.();
      element?.close();
    };
  }, []);

  function close() {
    if (generating) return;
    dialog.current?.close();
    onClose();
  }

  async function copyMarkdown() {
    setMessage('');
    try {
      const ok = await copyText(buildReportMarkdown(getInput()));
      setMessage(ok ? '已复制 Markdown 报告' : '复制失败，请改用下载 Markdown。');
    } catch {
      setMessage('复制失败，请改用下载 Markdown。');
    }
  }

  async function exportReport(action: Extension | 'print' | 'pdf') {
    setMessage('');
    cleanupPrint.current?.();
    try {
      const input = getInput();
      if (action === 'pdf') {
        if (!exportPdf) return;
        setGenerating(true);
        saveBlob(input.fileName, 'pdf', await exportPdf(input));
        return;
      }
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
      setMessage(action === 'pdf' ? pdfError : '导出失败，请检查浏览器的下载权限后重试。');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => { event.preventDefault(); close(); }}
      className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-surface border border-border bg-surface px-5 py-3.5 text-body shadow-xl backdrop:bg-black/35 open:flex open:flex-col mobile:m-0 mobile:h-dvh mobile:max-h-none mobile:w-full mobile:max-w-none mobile:rounded-[0px] mobile:p-4 mobile:pb-[max(1rem,env(safe-area-inset-bottom))] mobile:pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="mb-3 flex shrink-0 items-center justify-between border-b border-border pb-2">
        <h2 id={titleId} className="text-heading-md font-semibold text-primary-dark">导出审查报告</h2>
        <button data-compact type="button" onClick={close} disabled={generating} aria-label="关闭导出弹窗"
          className={`grid size-9 place-items-center rounded-control text-xl leading-none text-primary hover:bg-primary-light ${focus}`}><span aria-hidden="true">×</span><span className="sr-only">关闭</span></button>
      </header>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        <p id={descriptionId} className="leading-6 text-risk-info">PDF 在本机生成，不上传模型；PDF 为版式快照，需要复制文字可用「复制 Markdown 报告」或下载 HTML/Markdown。报告含审查结论和已有的安全提醒，原文引句可能含个人信息，请妥善保管。</p>
        <fieldset disabled={generating} className="mt-4 grid min-w-0 grid-cols-2 gap-2">
          <button data-compact type="button" disabled={!exportPdf || generating} className={`${button} col-span-2 border-primary bg-primary text-surface hover:bg-primary-dark`}
            onClick={() => exportReport('pdf')}>{generating ? '正在生成 PDF…' : '下载 PDF'}</button>
          <button data-compact type="button" className={`${button} col-span-2 border-border text-primary-dark hover:bg-primary-light`}
            onClick={copyMarkdown}>复制 Markdown 报告</button>
          <button data-compact type="button" className={`${button} border-border text-primary-dark hover:bg-primary-light`}
            onClick={() => exportReport('print')}>打印</button>
          {(['html', 'md', 'json'] as const).map((ext) => (
            <button data-compact type="button" key={ext}
              className={`${button} flex items-center justify-between gap-1 border-border bg-surface text-primary-dark hover:bg-primary-light`}
              onClick={() => exportReport(ext)}>
              {formats[ext].label}<span aria-hidden="true" className="text-[11px] leading-none font-medium text-risk-info">.{ext}</span>
            </button>
          ))}
        </fieldset>
        {message && <p role="status" className="mt-3 text-auxiliary text-risk-medium">{message}</p>}
      </div>
    </dialog>
  );
}
