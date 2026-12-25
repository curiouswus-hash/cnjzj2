'use client';

import { useRouter } from 'next/navigation';
import { Suspense, useState } from 'react';
import SamplePreviewDialog from '@/components/sample/SamplePreviewDialog';
import { ReviewLinks, useReviewPrefill, useSourceReviewId } from '@/components/upload/ReviewSource';
import { openPdf } from '@/components/upload/openPdf';
import type { BaselineDiff, BaselineResult } from '@/lib/baseline/types';
import { articleLabel, pageLabel } from '@/lib/pdf/source-location';
import { compareSamplePreview } from '@/lib/sample-previews';
import type { TextBlock } from '@/lib/types';
import { compareVersions, emptyComparisonMessage, keyChange } from '@/lib/version/compare';

const sides = ['上一版', '新版'] as const;
type Side = typeof sides[number];
type Upload = { file: File; sampleLabel?: string; text?: string; blocks?: TextBlock[]; pages?: number; truncated?: boolean; error?: string; reading?: boolean };
type Files = Partial<Record<Side, Upload>>;
const primary = 'min-h-11 rounded-control bg-primary px-6 py-2 font-semibold text-white enabled:hover:bg-primary-dark disabled:opacity-60';
const secondary = 'min-h-11 rounded-control border border-primary/30 bg-white px-5 py-2 font-semibold text-primary-dark enabled:hover:border-primary disabled:opacity-60';

async function readPdf(file: File): Promise<Upload> {
  try {
    const { extractDocIndex } = await import('@/lib/pdf/extract');
    const doc = await extractDocIndex(await file.arrayBuffer(), { scale: 1, fileName: file.name });
    return {
      file, pages: doc.totalPages, truncated: doc.truncated,
      ...(doc.fullText.trim() ? { text: doc.fullText, blocks: doc.blocks }
        : { error: '这份 PDF 没有文字层，请先用审查页识别扫描件，或换文字版 PDF。' }),
    };
  } catch (error) {
    const encrypted = error instanceof Error && /password/i.test(error.name + error.message);
    return { file, error: encrypted ? '这份 PDF 已加密，请先解除密码保护。' : '无法读取这份 PDF，文件可能已损坏，请重新选择。' };
  }
}

function UploadCard({ side, upload, disabled, onFile }: {
  side: Side; upload?: Upload; disabled: boolean; onFile: (file: File) => void;
}) {
  return (
    <section className="min-w-0 rounded-surface border border-border bg-white p-6 mobile:p-4">
      <h2 className="text-heading-md font-bold">{side}</h2>
      <p className="mb-3 text-[13px] text-risk-info mobile:mb-2">{side === '上一版' ? '原来的合同' : '对方发来的新合同'}</p>
      <label className="relative flex min-h-44 flex-col items-center justify-center gap-2 rounded-control border border-dashed border-primary/40 bg-[#F1F8F9] px-4 py-4 text-center hover:border-primary focus-within:ring-2 focus-within:ring-primary mobile:min-h-24 mobile:gap-1 mobile:py-3">
        <input type="file" accept="application/pdf,.pdf" aria-label={side} disabled={disabled || upload?.reading}
          className="absolute inset-0 min-h-11 w-full cursor-pointer opacity-0 disabled:cursor-wait"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onFile(file);
          }} />
        <svg aria-hidden="true" className={upload?.text ? 'size-9 text-success mobile:hidden' : 'size-9 text-primary mobile:size-7'}
          viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 3h12l7 7v19H6V3h1Zm12 0v8h7" />
          <path d={upload?.text ? 'm11 20 3 3 7-7' : 'M16 24V14m-4 4 4-4 4 4'} />
        </svg>
        <span className="max-w-full font-semibold">{upload?.file.name || '选择 PDF 文件'}</span>
        <span role="status" className={upload?.text ? 'text-success' : 'text-risk-info'}>
          {upload?.reading ? '正在解析…' : upload?.text ? `${upload.pages} 页 · 已解析` : upload?.error ? '解析失败' : '支持带文字层的 PDF'}
        </span>
        {upload?.sampleLabel && <span className="text-[13px] text-risk-info">{upload.sampleLabel}</span>}
        {upload && !upload.reading && <span className="text-primary">重新选择</span>}
      </label>
      {upload?.truncated && <p role="status" className="mt-3 text-risk-medium">超过 80 页，仅读取前 80 页</p>}
      {upload?.error && <p role="alert" className="mt-3 text-risk-high">{upload.error}</p>}
    </section>
  );
}

const labels = { added: '新增', modified: '改写', missing: '缺失' };
const directions = {
  more_burden: ['可能更不利', 'bg-risk-high-bg text-risk-high'],
  less_burden: ['可能更有利', 'bg-success-bg text-success'],
  neutral: ['中性', 'bg-risk-info-bg text-risk-info'],
} as const;
type Filter = 'all' | 'more_burden' | BaselineDiff['type'];

function DiffCard({ diff, files }: { diff: BaselineDiff; files: Files }) {
  const [direction, color] = directions[diff.direction];
  return (
    <article className="rounded-surface border border-border bg-white p-5 mobile:p-4">
      <div className="flex flex-wrap items-center gap-2 text-auxiliary font-semibold">
        <span className="rounded-[5px] bg-primary-light px-2 py-1 text-primary-dark">{labels[diff.type]}</span>
        <span className={`rounded-[5px] px-2 py-1 ${color}`}>{direction}</span>
        <h3 className="min-w-0 text-heading-sm">{diff.title.replace(/^(新增|改写|缺失)：?/, '')}</h3>
      </div>
      <p className="mt-3 leading-6"><strong className="text-primary-dark">关键改动：</strong>{keyChange(diff)}</p>
      <div className="my-3 grid gap-4 rounded-control bg-quote p-4 mobile:p-3 md:grid-cols-2">
        {sides.map(side => {
          const original = side === '上一版';
          const present = original ? diff.baselineClause : diff.userClause;
          const location = present && [pageLabel(files[side]?.blocks ?? [], present.quoteRange), articleLabel(present.article)].filter(Boolean).join(' · ');
          return (
            <div key={side} className="min-w-0">
              <h4 className="mb-1 font-semibold text-risk-info">{side}{location && `位置：${location}`}</h4>
              {!present ? <p className="text-risk-info">无此约定</p> : (
                <p className="whitespace-pre-wrap leading-6">
                  {diff.segments.map(({ type, text }, i) => {
                    if (type === 'same') return text;
                    if (type === 'removed') return original && <del key={i} className="bg-risk-high-bg font-semibold text-risk-high">{text}</del>;
                    return !original && <ins key={i} className="bg-success-bg font-semibold text-success">{text}</ins>;
                  })}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-risk-info">{diff.reason}</p>
    </article>
  );
}

function Results({ result, files }: { result: BaselineResult; files: Files }) {
  const [filter, setFilter] = useState<Filter>('all');
  const { diffs, summary: { moreBurden, added, modified, missing } } = result;
  const filters: [Filter, string, number][] = [
    ['all', '全部', diffs.length], ['more_burden', '可能更不利', moreBurden],
    ['added', labels.added, added], ['modified', labels.modified, modified], ['missing', labels.missing, missing],
  ];
  const visible = diffs.filter(d => filter === 'all' || d.type === filter || d.direction === filter);
  return (
    <>
      <section role="status" className="rounded-surface border border-border bg-white p-6 mobile:p-4">
        <h2 className="text-heading-lg font-bold mobile:text-heading-md">
          {moreBurden ? `有 ${moreBurden} 处改动可能让新版更不利，建议确认后再签`
            : !diffs.length ? emptyComparisonMessage(files.上一版?.text ?? '', files.新版?.text ?? '')
              : `有 ${diffs.length} 处改动，未发现明显更不利`}
        </h2>
        {!!diffs.length && (
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 font-semibold">
            <p>新增 {added} · 改写 {modified} · 缺失 {missing}</p>
            <p className={moreBurden ? 'text-risk-high' : 'text-risk-info'}>其中 {moreBurden} 处可能更不利</p>
          </div>
        )}
        <p className="mt-3 text-risk-info">
          上一版：{files.上一版?.sampleLabel ?? files.上一版?.file.name} → <span className="inline-block">新版：{files.新版?.sampleLabel ?? files.新版?.file.name}</span>
        </p>
        {sides.map(side => files[side]?.truncated && <p key={side} className="text-risk-medium">{side}超过 80 页，仅读取前 80 页</p>)}
        <p className="mt-1 text-risk-info">仅对比识别出的条款，可能遗漏表格、附件或超长条文。请核对原文。</p>
      </section>
      {!!diffs.length && (
        <div role="group" aria-label="筛选改动" className="my-4 flex flex-wrap gap-2">
          {filters.filter(([, , count]) => count > 0).map(([key, label, count]) => (
            <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}
              className="min-h-11 rounded-[24px] border border-border bg-white px-4 font-medium hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white mobile:px-3">
              {label} {count}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-4">
        {visible.map(diff => <DiffCard key={diff.id} diff={diff} files={files} />)}
        {!visible.length && !!diffs.length && <p role="status" className="py-5 text-center text-risk-info">没有符合筛选条件的改动。</p>}
      </div>
    </>
  );
}

export default function ComparePage() {
  return <Suspense fallback={null}><CompareRoute /></Suspense>;
}

function CompareRoute() {
  const id = useSourceReviewId();
  return <CompareWorkspace key={id} id={id} />;
}

function CompareWorkspace({ id }: { id: string | null }) {
  const router = useRouter();
  const source = useReviewPrefill(id, false, readPdf);
  const [selected, setFiles] = useState<Files>({});
  const files = { 新版: source.prefill, ...selected };
  const [previewOpen, setPreviewOpen] = useState(false);
  const [sampling, setSampling] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<BaselineResult>();
  const { 上一版: previous, 新版: current } = files;

  function reset() {
    source.dismiss();
    setFiles({});
    setResult(undefined);
    setError('');
    window.scrollTo(0, 0);
  }

  async function select(side: Side, file: File) {
    if (side === '新版') source.dismiss();
    setError('');
    setFiles(state => ({ ...state, [side]: { file, reading: true } }));
    const parsed = await readPdf(file);
    setFiles(state => ({ ...state, [side]: parsed }));
  }

  async function loadSamples() {
    source.dismiss();
    setSampling(true);
    setError('');
    async function load(href: string, sampleLabel: string): Promise<Upload> {
      const response = await fetch(href);
      if (!response.ok) throw new Error();
      const name = href.slice(href.lastIndexOf('/') + 1);
      const parsed = await readPdf(new File([await response.blob()], name, { type: 'application/pdf' }));
      return parsed.text ? { ...parsed, sampleLabel } : parsed;
    }
    try {
      const [oldPdf, newPdf] = await Promise.all([
        load(compareSamplePreview.items[0].href, '示例 · 岗位实习协议（原版）'),
        load(compareSamplePreview.items[1].href, '示例 · 岗位实习协议（改版示例）'),
      ]);
      setFiles({ 上一版: oldPdf, 新版: newPdf });
      if (oldPdf.text && newPdf.text) compare(oldPdf, newPdf);
    } catch {
      setError('示例加载失败，请点击“用示例体验”重试。');
    } finally {
      setSampling(false);
    }
  }

  function compare(oldPdf?: Upload, newPdf?: Upload) {
    if (!oldPdf?.text || !newPdf?.text) return;
    setError('');
    try {
      setResult(compareVersions(oldPdf.text, newPdf.text, oldPdf.file.name, newPdf.file.name));
      window.scrollTo(0, 0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '对比失败，请重新选择文件。');
    }
  }

  async function review() {
    if (!current) return;
    setOpening(true);
    setError('');
    try {
      const url = await openPdf(current.file);
      router.push(url + '&autostart=1&mode=deep');
    } catch {
      setError('无法打开新版合同，请重新选择文件。');
      setOpening(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F2F6F8] text-ink [overflow-wrap:anywhere] [&_:focus-visible]:outline-primary">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-16 max-w-[1024px] items-center justify-between px-6 mobile:px-4">
          <ReviewLinks id={id} />
          <span className="font-bold">签约前 3 分钟</span>
        </div>
      </header>
      <main className="mx-auto max-w-[1024px] px-6 pb-14 pt-9 mobile:px-4 mobile:pt-6">
        <h1 className="text-[32px] font-bold leading-snug mobile:text-[24px]">改版对比</h1>
        {!result && <p className="mt-2 text-heading-sm text-ink-soft mobile:text-body">对方发来新版合同？看看改了哪里、有没有改差。</p>}
        {source.message && <p role="status" className="mt-3 text-risk-medium">新版：{source.message}</p>}
        {!result && (
          <div className="mt-6 grid gap-5 mobile:mt-4 mobile:gap-3 md:grid-cols-2">
            {sides.map(side => <UploadCard key={side} side={side} upload={files[side]} disabled={sampling} onFile={file => select(side, file)} />)}
          </div>
        )}
        <p className="my-4 leading-6 text-risk-info">两份文件只在本机解析和对比，不上传、不调用模型。仅展示文字差异与关键词提示，不引用法条、不判断合法性。</p>
        {result && <Results result={result} files={files} />}
        {error && <p role="alert" className="my-3 text-center text-risk-high">{error}</p>}
        {result && <p className="mt-6 text-center text-risk-info">选择“审查新版”后，将按审查页流程把脱敏文字发送给模型。</p>}
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          {result ? (
            <>
              <button className={primary} disabled={opening} onClick={review}>{opening ? '正在打开…' : '审查新版'}</button>
              <button className={secondary} disabled={opening} onClick={reset}>重新选择</button>
            </>
          ) : (
            <>
              <button className={primary} disabled={sampling || !previous?.text || !current?.text} onClick={() => compare(previous, current)}>对比两版</button>
              <button className={secondary} disabled={sampling || previous?.reading || current?.reading} onClick={() => setPreviewOpen(true)}>
                {sampling ? '正在加载示例…' : '用示例体验'}
              </button>
            </>
          )}
        </div>
        {!result && <p className="mt-3 text-center text-[13px] leading-6 text-risk-info">示例为同一份岗位实习协议的原版与改版（各 1 页）；点击后可先看两份示例写了什么，再对比。</p>}
        {previewOpen && <SamplePreviewDialog preview={compareSamplePreview} onClose={() => setPreviewOpen(false)} onConfirm={loadSamples} />}
      </main>
    </div>
  );
}
