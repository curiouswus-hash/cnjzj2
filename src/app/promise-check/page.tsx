'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { maskText, restoreText, totalRedactions, type RedactionMapping } from '@/lib/privacy/redact';
import { comparePromiseTerms } from '@/lib/promise/compare';
import { PROMISE_FIELDS, type PromiseComparison, type PromiseTerms } from '@/lib/promise/types';
import Results from './Results';

const documents = {
  tripartite: { title: '三方协议（已签）', sample: 'tripartite-sichuan.pdf' },
  labor: { title: '劳动合同（入职时）', sample: 'labor-contract-demo.pdf' },
};
type Side = keyof typeof documents;
type Upload = {
  fileName: string;
  pages?: number;
  fullText?: string;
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
    return { fileName, pages, fullText: doc.fullText };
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
      <label className="relative flex min-h-48 flex-col items-center justify-center gap-2 rounded-control border border-dashed border-primary/40 bg-[#f9f8ff] px-4 py-5 text-center hover:border-primary focus-within:ring-2 focus-within:ring-primary mobile:min-h-24 mobile:gap-1 mobile:py-3">
        <input type="file" accept="application/pdf,.pdf" aria-label={title} disabled={disabled || file?.reading}
          className="absolute inset-0 min-h-11 w-full cursor-pointer opacity-0 disabled:cursor-wait"
          onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = '';
            if (selected) onFile(selected);
          }} />
        <svg aria-hidden="true" className={file?.fullText ? 'size-9 text-success mobile:hidden' : 'size-9 text-primary mobile:size-7'} viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 3h12l7 7v19H6V3h1Zm12 0v8h7" />
          <path d={file?.fullText ? 'm11 20 3 3 7-7' : 'M16 24V14m-4 4 4-4 4 4'} />
        </svg>
        <span className="max-w-full font-semibold [overflow-wrap:anywhere]">{file?.fileName || '选择 PDF 文件'}</span>
        <span role="status" className={file?.fullText ? 'text-success' : 'text-risk-info'}>
          {file?.pages && `${file.pages} 页 · `}{file?.reading ? '正在解析…' : file?.fullText ? '已解析' : file?.error ? '解析失败' : '支持带文字层的 PDF'}
        </span>
        {file && !file.reading && <span className="text-primary">重新选择</span>}
      </label>
      {file?.error && <p role="alert" className="mt-3 text-risk-high">{file.error}</p>}
    </section>
  );
}

export default function PromiseCheckPage() {
  const [files, setFiles] = useState<Partial<Record<Side, Upload>>>({});
  const [sampling, setSampling] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<number[]>();
  const [result, setResult] = useState<PromiseComparison>();
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);
  const ready = files.tripartite?.fullText && files.labor?.fullText;
  const reading = sides.some(side => files[side]?.reading);

  function reset(clearFiles = false) {
    request.current?.abort();
    setChecking(false);
    setCounts(undefined);
    setError('');
    setResult(undefined);
    if (clearFiles) setFiles({});
  }

  async function select(side: Side, file: File) {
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
    const entries = await Promise.all(sides.map(async side => {
      const fileName = documents[side].sample;
      try {
        const response = await fetch('/samples/' + fileName, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const file = new File([await response.blob()], fileName, { type: 'application/pdf' });
        return [side, await readPdf(file)];
      } catch {
        return [side, { fileName, error: '示例加载失败，请点击“用示例体验”重试。' }];
      }
    }));
    if (controller.signal.aborted) return;
    setFiles(Object.fromEntries(entries));
    setSampling(false);
  }

  async function check() {
    const { tripartite, labor } = files;
    if (!tripartite?.fullText || !labor?.fullText) return;
    reset();
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    try {
      const a = maskText(tripartite.fullText);
      const b = maskText(labor.fullText);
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
    <div className="min-h-screen bg-[#f8f8fc] text-[#25223c] [&_:focus-visible]:outline-primary">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-16 max-w-[1024px] items-center justify-between px-6 mobile:px-4">
          <a href="/" className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary-dark hover:underline"><span aria-hidden="true">←</span> 返回首页</a>
          <div className="flex items-center gap-2 font-bold"><Image src="/icon.svg" width={27} height={27} alt="" />签约前 3 分钟</div>
        </div>
      </header>
      <main className="mx-auto max-w-[1024px] px-6 pb-14 pt-10 mobile:px-4 mobile:pt-6">
        <h1 className="text-[32px] font-bold leading-snug mobile:text-[24px]">入职前核对：<span className="inline-block">三方承诺兑现了吗？</span></h1>
        {!result && <p className="mt-3 text-heading-sm leading-7 text-[#54516a] mobile:text-body">上传已签三方协议和入职劳动合同，逐项核对薪资、岗位、试用期、服务期、违约金、户口、报到等是否缩水或新增负担。</p>}
        {!result && (
          <div className="mt-7 grid gap-5 mobile:mt-5 mobile:gap-3 md:grid-cols-2">
            {sides.map(side => <UploadCard key={side} side={side} file={files[side]} disabled={sampling || checking} onFile={file => select(side, file)} />)}
          </div>
        )}
        <aside className="my-5 flex items-start gap-2 text-[13px] leading-6 text-risk-info">
          <svg aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
            <path d="M12 3 3 6v5c0 5 4 8 9 10 5-2 9-5 9-10V6L12 3Zm-4 9 3 3 5-6" />
          </svg>
          <div>两份合同文字会先在本机脱敏（姓名、身份证、手机号、住址等），再把脱敏后的文字发送给模型提取条款；原始 PDF 不会上传。<span className="inline-block">结果仅作核对参考，不构成法律意见。</span>
            {counts && <p className="mt-1 font-medium text-success">已在本机脱敏 三方 {counts[0]} 处 / 劳动合同 {counts[1]} 处，再发送给模型</p>}
          </div>
        </aside>
        {result ? (
          <>
            <Results comparison={result} />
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
                  <button className={secondary} onClick={loadSamples} disabled={sampling || reading}>{sampling ? '正在加载示例…' : '用示例体验'}</button>
                </>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
