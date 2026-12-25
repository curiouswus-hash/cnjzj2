'use client';

import Image from 'next/image';
import { Suspense, useEffect, useRef, useState } from 'react';
import SamplePreviewDialog from '@/components/sample/SamplePreviewDialog';
import { ReviewLinks, useReviewPrefill, useSourceReviewId } from '@/components/upload/ReviewSource';
import { maskText, restoreText, totalRedactions, type RedactionMapping } from '@/lib/privacy/redact';
import { comparePromiseTerms } from '@/lib/promise/compare';
import { promiseSamplePreview } from '@/lib/sample-previews';
import type { DocIndex } from '@/lib/types';
import { PROMISE_FIELDS, type PromiseComparison, type PromiseTerms } from '@/lib/promise/types';
import Results from './Results';

const documents = {
  tripartite: promiseSamplePreview.items[0],
  labor: promiseSamplePreview.items[1],
};
type Side = keyof typeof documents;
type Upload = {
  fileName: string;
  sampleLabel?: string;
  pages?: number;
  doc?: DocIndex;
  error?: string;
  reading?: boolean;
};
const sides: Side[] = ['tripartite', 'labor'];
const primary = 'min-h-11 rounded-control bg-primary px-6 py-2 font-semibold text-white hover:bg-primary-dark disabled:opacity-60';
const secondary = 'min-h-11 rounded-control border border-primary/30 bg-white px-5 py-2 font-semibold text-primary-dark hover:border-primary disabled:opacity-60';

async function readPdf(file: File): Promise<Upload> {
  const fileName = file.name;
  try {
    const { extractDocIndex } = await import('@/lib/pdf/extract');
    const doc = await extractDocIndex(await file.arrayBuffer(), { scale: 1, fileName });
    const pages = doc.totalPages;
    if (!doc.fullText.trim()) {
      return { fileName, pages, error: '这份 PDF 没有文字层，请先到审查页识别扫描件，或换一份文字版 PDF。' };
    }
    if (doc.truncated) return { fileName, pages, error: `这份 PDF 超过 ${doc.pageCount} 页，请换用页数较少的文件。` };
    return { fileName, pages, doc };
  } catch (error) {
    const encrypted = error instanceof Error && /password/i.test(error.name + error.message);
    return { fileName, error: encrypted ? '这份 PDF 已加密，请先解除密码保护。' : '无法读取这份 PDF，文件可能已损坏，请重新选择。' };
  }
}

function restoreTerms(terms: PromiseTerms, mapping: RedactionMapping) {
  const restored = {} as PromiseTerms;
  for (const { key } of PROMISE_FIELDS) {
    const { value, quote } = terms[key];
    restored[key] = {
      value: value ? restoreText(value, mapping) : null,
      quote: quote ? restoreText(quote, mapping) : null,
    };
  }
  return restored;
}

function UploadCard({ side, file, disabled, onFile }: {
  side: Side; file?: Upload; disabled: boolean; onFile: (file: File) => void;
}) {
  const { title } = documents[side];
  return (
    <section className="min-w-0 rounded-surface border border-border bg-white p-6 mobile:p-4">
      <h2 className="mb-4 flex items-center gap-2.5 text-heading-md font-bold mobile:mb-2">
        <span aria-hidden="true" className="text-body font-semibold text-primary">{side === 'tripartite' ? '01' : '02'}</span>
        {title}
      </h2>
      <label className="relative flex min-h-48 flex-col items-center justify-center gap-2 rounded-control border border-dashed border-primary/40 bg-[#F1F8F9] px-4 py-5 text-center hover:border-primary focus-within:ring-2 focus-within:ring-primary mobile:min-h-24 mobile:gap-1 mobile:py-3">
        <input type="file" accept="application/pdf,.pdf" aria-label={title} disabled={disabled || file?.reading}
          className="absolute inset-0 min-h-11 w-full cursor-pointer opacity-0 disabled:cursor-wait"
          onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            if (selected) onFile(selected);
          }} />
        <svg aria-hidden="true" className={file?.doc ? 'size-9 text-success mobile:hidden' : 'size-9 text-primary mobile:size-7'} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 3h12l7 7v19H6V3h1Zm12 0v8h7" />
          <path d={file?.doc ? 'm11 20 3 3 7-7' : 'M16 24V14m-4 4 4-4 4 4'} />
        </svg>
        <span className="max-w-full font-semibold [overflow-wrap:anywhere]">{file?.fileName || '选择 PDF 文件'}</span>
        <span role="status" className={file?.doc ? 'text-success' : 'text-risk-info'}>
          {file?.pages && `${file.pages} 页 · `}{file?.reading ? '正在解析…' : file?.doc ? '已解析' : file?.error ? '解析失败' : '支持带文字层的 PDF'}
        </span>
        {file?.sampleLabel && <span className="text-[13px] text-risk-info">{file.sampleLabel}</span>}
        {file && !file.reading && <span className="text-primary">重新选择</span>}
      </label>
      {file?.error && <p role="alert" className="mt-3 text-risk-high">{file.error}</p>}
    </section>
  );
}

export default function PromiseCheckPage() {
  return <Suspense fallback={null}><PromiseRoute /></Suspense>;
}

function PromiseRoute() {
  const id = useSourceReviewId();
  return <PromiseWorkspace key={id} id={id} />;
}

function PromiseWorkspace({ id }: { id: string | null }) {
  const source = useReviewPrefill(id, true, readPdf);
  const [selected, setFiles] = useState<Partial<Record<Side, Upload>>>({});
  const files = { tripartite: source.prefill, ...selected };
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<number[]>();
  const [result, setResult] = useState<PromiseComparison>();
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  const ready = files.tripartite?.doc && files.labor?.doc;
  const reading = sides.some(side => files[side]?.reading);

  function reset(clearFiles = false) {
    request.current?.abort();
    setChecking(false);
    setCounts(undefined);
    setError('');
    setResult(undefined);
    if (clearFiles) {
      source.dismiss();
      setFiles({});
    }
  }

  async function select(side: Side, file: File) {
    if (side === 'tripartite') source.dismiss();
    reset();
    setFiles(current => ({ ...current, [side]: { fileName: file.name, reading: true } }));
    const parsed = await readPdf(file);
    setFiles(current => ({ ...current, [side]: parsed }));
  }

  async function loadSamples() {
    reset(true);
    setSampling(true);
    const controller = new AbortController();
    request.current = controller;
    async function load(side: Side, sampleLabel: string): Promise<Upload> {
      const { href } = documents[side];
      const fileName = href.slice(href.lastIndexOf('/') + 1);
      try {
        const response = await fetch(href, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const file = new File([await response.blob()], fileName, { type: 'application/pdf' });
        const parsed = await readPdf(file);
        return parsed.doc ? { ...parsed, sampleLabel } : parsed;
      } catch {
        return { fileName, error: '示例加载失败，请点击“用示例体验”重试。' };
      }
    }
    const [tripartite, labor] = await Promise.all([
      load('tripartite', '示例 · 四川版三方协议（虚构数据）'),
      load('labor', '示例 · 入职劳动合同（虚构数据）'),
    ]);
    if (controller.signal.aborted) return;
    setFiles({ tripartite, labor });
    setSampling(false);
    if (tripartite.doc && labor.doc) await runCheck(tripartite, labor);
  }

  function check() {
    const { tripartite, labor } = files;
    if (tripartite?.doc && labor?.doc) return runCheck(tripartite, labor);
  }

  async function runCheck(tripartite: Upload, labor: Upload) {
    reset();
    if (!tripartite.doc || !labor.doc) return;
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    try {
      const a = maskText(tripartite.doc.fullText);
      const b = maskText(labor.doc.fullText);
      setCounts([totalRedactions(a), totalRedactions(b)]);
      const response = await fetch('/api/promise-check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ tripartiteText: a.masked, laborText: b.masked }),
      });
      if (response.status === 400) {
        setError('请确认两份合同均有文字内容，且每份不超过 20 万字。');
        return;
      }
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (!payload.ok) throw new Error();
      if (controller.signal.aborted) return;
      setResult(comparePromiseTerms(restoreTerms(payload.data.tripartite, a.mapping), restoreTerms(payload.data.labor, b.mapping)));
      window.scrollTo(0, 0);
    } catch {
      if (!controller.signal.aborted) setError('条款抽取失败，请稍后重试。');
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F2F6F8] text-ink [&_:focus-visible]:outline-primary">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-16 max-w-[1024px] items-center justify-between px-6 mobile:px-4">
          <ReviewLinks id={id} />
          <div className="flex items-center gap-2 font-bold"><Image className={id ? 'mobile:hidden' : ''} src="/icon.svg" width={27} height={27} alt="" />签约前 3 分钟</div>
        </div>
      </header>
      <main className="mx-auto max-w-[1024px] px-6 pb-14 pt-10 mobile:px-4 mobile:pt-6">
        <h1 className="text-[32px] font-bold leading-snug mobile:text-[24px]">入职前核对：<span className="inline-block">三方承诺兑现了吗？</span></h1>
        {!result && <p className="mt-3 text-heading-sm leading-7 text-ink-soft mobile:text-body">上传已签三方协议和入职劳动合同，逐项核对薪资、岗位、试用期、服务期、违约金、户口、报到等是否缩水或新增负担。</p>}
        {source.message && <p role="status" className="mt-3 text-risk-medium">三方协议：{source.message}</p>}
        {!result && (
          <div className="mt-7 grid gap-5 mobile:mt-5 mobile:gap-3 md:grid-cols-2">
            {sides.map(side => <UploadCard key={side} side={side} file={files[side]} disabled={sampling || checking} onFile={file => select(side, file)} />)}
          </div>
        )}
        {!result && (
          <>
            <aside className="my-5 flex items-start gap-2 text-[13px] leading-6 text-risk-info">
              <svg aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
                <path d="M12 3 3 6v5c0 5 4 8 9 10 5-2 9-5 9-10V6L12 3Zm-4 9 3 3 5-6" />
              </svg>
              <div>两份合同文字会先在本机脱敏（姓名、身份证、手机号、住址等），再把脱敏后的文字发送给模型提取条款；原始 PDF 不会上传。<span className="inline-block">结果仅作核对参考，不构成法律意见。</span></div>
            </aside>
            <p className="mb-5 text-[13px] leading-6 text-risk-info">仅劳动合同试用期上限核对引用《劳动合同法》第十九条；其余只对照两份合同文字，不引用或混用其他法条。</p>
          </>
        )}
        {counts && <p className="mb-4 mt-3 text-[13px] text-success">已在本机脱敏 三方 {counts[0]} 处 / 劳动合同 {counts[1]} 处，再发送给模型</p>}
        {result ? (
          <>
            <Results comparison={result} tripartite={files.tripartite?.doc} labor={files.labor?.doc} />
            <div className="mt-7 flex flex-wrap justify-center gap-3">
              <button className={primary} onClick={() => reset()}>重新核对</button>
              <button className={secondary} onClick={() => reset(true)}>换两份文件</button>
            </div>
          </>
        ) : (
          <>
            {error && <p className="mb-3 text-center text-risk-high" role="alert">{error}</p>}
            <div className="flex flex-wrap items-center justify-center gap-3">
              {checking ? <p role="status" className="font-semibold text-primary">正在对照两份合同…</p> : (
                <>
                  {ready && <button className={primary} onClick={check}>{error ? '重试' : '核对两份合同'}</button>}
                  <button className={secondary} onClick={() => setPreviewOpen(true)} disabled={sampling || reading}>{sampling ? '正在加载示例…' : '用示例体验'}</button>
                </>
              )}
            </div>
            <p className="mt-3 text-center text-[13px] leading-6 text-risk-info">示例为两份虚构合同：三方协议 4 页 + 劳动合同 1 页；点击后可先看要点，再核对。</p>
            {previewOpen && <SamplePreviewDialog preview={promiseSamplePreview} onClose={() => setPreviewOpen(false)} onConfirm={loadSamples} />}
          </>
        )}
      </main>
    </div>
  );
}
