'use client';

import ModuleHeader from './ModuleHeader';
import { useRef, useState } from 'react';
import { describeBaselineDiffLocations } from '@/lib/baseline/location';
import { baselinePrivacyNotice } from '@/lib/baseline/privacy';
import { relatedBaselineRisks } from '@/lib/baseline/related';
import type { BaselineDiff, BaselineResult, ContractClause } from '@/lib/baseline/types';
import type { ContractType, RiskItem, TextBlock } from '@/lib/types';
import { keyChange } from '@/lib/version/compare';

type Range = ContractClause['quoteRange'];
export type BaselineSource = 'builtin' | 'custom' | 'none';
type Props = {
  source: BaselineSource;
  variant: 'official' | 'custom';
  canUseBuiltin: boolean;
  contractType?: ContractType;
  templateName?: string;
  contractBlocks?: readonly TextBlock[];
  templateBlocks?: readonly TextBlock[];
  customLoading?: boolean;
  customError?: string;
  templateTruncated?: boolean;
  approxHighlight?: boolean;
  onSelectSource: (source: BaselineSource) => void;
  onUploadTemplate: (file: File) => void;
  loading: boolean;
  error: string;
  data: BaselineResult | null;
  risks: RiskItem[];
  onRetry: () => void;
  onLocateRange: (range: Range) => void;
};

const labels = { added: '新增', modified: '改写', missing: '缺失' };
const directions = {
  more_burden: ['可能对毕业生不利', 'bg-risk-high-bg text-risk-high'],
  less_burden: ['可能对毕业生有利', 'bg-success-bg text-success'],
  neutral: ['中性', 'bg-risk-info-bg text-risk-info'],
} as const;
const customDirections = { more_burden: '可能更不利', less_burden: '可能更有利', neutral: '中性' };
const sources = { builtin: '四川版示范文本', custom: '上传我的模板', none: '暂不比对' };
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
type Filter = 'all' | 'more_burden' | BaselineDiff['type'];

function Comparison({ diff, original, label }: { diff: BaselineDiff; original: boolean; label: string }) {
  const present = original ? diff.baselineClause : diff.userClause;
  return (
    <div className="min-w-0">
      <p className="mb-1 text-auxiliary font-semibold text-risk-info">{label}</p>
      {!present ? <p className="text-risk-info">无此约定</p> : (
        <p className="whitespace-pre-wrap leading-6">
          {diff.segments.map(({ type, text }, i) => {
            if (type === 'same') return text;
            if (type === 'removed') return original && <del key={i} className="bg-risk-high-bg text-risk-high">{text}</del>;
            return !original && <ins key={i} className="bg-success-bg text-success no-underline">{text}</ins>;
          })}
        </p>
      )}
    </div>
  );
}

type CardProps = Pick<Props, 'risks' | 'onLocateRange' | 'variant' | 'contractBlocks' | 'templateBlocks'>;

function DiffCard({ diff, risks, onLocateRange, variant, contractBlocks, templateBlocks }: CardProps & { diff: BaselineDiff }) {
  const [direction, color] = directions[diff.direction];
  const { contract, baseline } = describeBaselineDiffLocations(diff, { contractBlocks, templateBlocks, custom: variant === 'custom' });
  const reference = variant === 'custom' ? '你的模板' : '示范文本';
  const range = diff.userClause?.quoteRange;
  const related = relatedBaselineRisks(risks, range);
  return (
    <article className="rounded-surface border border-border/80 bg-surface px-3 pb-3">
      <div className="flex min-h-10 items-center gap-1.5 text-auxiliary font-semibold">
        <span className="rounded-[4px] bg-primary-light px-2 py-1 text-primary-dark">{labels[diff.type]}</span>
        <span className={`rounded-[4px] px-2 py-1 ${color}`}>{variant === 'custom' ? customDirections[diff.direction] : direction}</span>
        {range && (
          <button data-compact type="button" onClick={() => onLocateRange(range)} aria-label={`看原文：${diff.title}`}
            className={`ml-auto inline-flex h-7 leading-none items-center gap-1 rounded-control px-2 text-[12px] text-primary-dark hover:bg-primary-light ${focus}`}>
            <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.5" /><path d="M12 1v5m0 12v5M1 12h5m12 0h5" />
            </svg>
            看原文
          </button>
        )}
      </div>
      <h3 className="text-heading-sm font-semibold">{diff.title}</h3>
      <p className="text-auxiliary tabular-nums leading-5 text-risk-info">
        你的合同：{contract}{baseline && `；${reference}：${baseline}`}
      </p>
      <p className="mt-2 leading-6"><strong className="text-primary-dark">关键改动：</strong>{keyChange(diff)}</p>
      <div className="my-2 grid grid-cols-2 gap-3 rounded-control bg-quote p-2.5 mobile:grid-cols-1">
        <Comparison diff={diff} original label={reference} />
        <Comparison diff={diff} original={false} label="你的合同" />
      </div>
      <p className="text-risk-info">{diff.reason}</p>
      {related.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-border pt-2 text-auxiliary text-primary-dark">
          {related.map(({ id, title }) => <li key={id}>你的审查结论也提到：{title}</li>)}
        </ul>
      )}
    </article>
  );
}

export default function BaselinePanel(props: Props) {
  const { source, canUseBuiltin, onSelectSource, onUploadTemplate, customLoading, customError,
    templateTruncated, data, loading, error, onRetry, approxHighlight } = props;
  const builtin = source === 'builtin';
  const custom = source === 'custom';
  const templateOwner = props.contractType === 'lease' ? '房东或中介' : '学校或单位';
  const scrollRef = useRef<HTMLDivElement>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 [overflow-wrap:anywhere]">
      <div role="group" aria-label="对照来源" className="flex h-8 shrink-0 items-center rounded-control border border-border/70 bg-page p-0.5">
        {(Object.keys(sources) as BaselineSource[]).map(id => (id !== 'builtin' || canUseBuiltin) && (
          <button data-compact key={id} type="button" aria-pressed={source === id}
            className={`h-7 rounded-control px-2.5 text-[12px] font-semibold leading-none text-risk-info hover:text-primary aria-pressed:bg-surface aria-pressed:text-primary-dark aria-pressed:shadow-[0_1px_2px_rgba(20,66,78,0.12)] ${focus}`}
            onClick={() => { onSelectSource(id); scrollRef.current?.scrollTo({ top: 0 }); }}>
            {sources[id]}
          </button>
        ))}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 pt-2" tabIndex={0} aria-label="示范文本比对明细" role="region">
        <ModuleHeader title="示范文本比对" tone="sky" description={builtin ? '和官方空白版比，多了、改了、少了什么' : `和${templateOwner}给的空白模板逐条对照`} />
        {builtin && <p className="mt-2 text-auxiliary text-risk-info">{baselinePrivacyNotice}</p>}
        {approxHighlight && (
          <p className="mt-2 text-auxiliary text-risk-info">扫描件/照片按段落近似高亮；文字不完整时可能识别不到条款结构。</p>
        )}
        {!builtin && (
          <div className="mt-2 space-y-2 text-[13px] leading-5 mobile:text-[14px]">
            {!custom && <p>还没有选择对照模板。可以上传{templateOwner}给的空白模板，也可以先只看审查结论。</p>}
            <label className="relative flex h-11 w-full items-center gap-2 rounded-control border border-dashed border-primary/50 bg-primary-light px-3 text-[12.5px] leading-4 text-primary-dark hover:border-primary focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary">
              <input type="file" accept="application/pdf,.pdf" className="absolute inset-0 w-full cursor-pointer opacity-0 disabled:cursor-wait" disabled={customLoading}
                onChange={event => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) onUploadTemplate(file);
                }} />
              <svg aria-hidden="true" className="size-4 shrink-0 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 3h9l5 5v13H5zM14 3v6h5M12 18v-7m-3 3 3-3 3 3" />
              </svg>
              <span className="min-w-0">
                <span className="block font-semibold">{data ? '更换模板' : customError && custom ? '重新选择模板 PDF' : '选择模板 PDF'}</span>
                <span className="block text-risk-info">仅支持文字版 PDF，本机解析，不上传</span>
              </span>
            </label>
            {custom && props.templateName && (
              <span role="status" className="block font-medium">
                {customLoading ? '正在比对' : data ? '对照模板' : '已选择'}：{props.templateName}
              </span>
            )}
            {custom && templateTruncated && <p role="status" className="text-risk-medium">模板超过 80 页，仅读取前 80 页</p>}
            {custom && customError && <p role="alert" className="text-risk-high">{customError}</p>}
          </div>
        )}
        {builtin && (error ? (
          <div className="py-3">
            <p role="alert" className="text-risk-high">{error}</p>
            <button data-compact type="button" onClick={onRetry} className={`mt-2 h-8 text-[13px] leading-none rounded-control bg-primary px-4 font-semibold text-surface ${focus}`}>重试</button>
          </div>
        ) : (loading || !data) && <p role="status" className="py-4 text-risk-info">正在与示范文本逐条比对…</p>)}
        {source !== 'none' && data && (
          <Results {...props} data={data} onFilter={() => scrollRef.current?.scrollTo({ top: 0 })} />
        )}
      </div>
    </div>
  );
}

function Results({ data, variant, risks, templateName, approxHighlight, onLocateRange, onFilter, contractBlocks, templateBlocks }:
  CardProps & Pick<Props, 'templateName' | 'approxHighlight'> & { data: BaselineResult; onFilter: () => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const custom = variant === 'custom';
  const reference = custom ? '模板' : '示范文本';
  const burden = custom ? customDirections.more_burden : directions.more_burden[0];
  const { summary, diffs } = data;
  const { added, modified, missing, moreBurden } = summary;
  const filters: [Filter, string, number][] = [
    ['all', '全部', diffs.length], ['more_burden', burden, moreBurden],
    ['added', labels.added, added], ['modified', labels.modified, modified], ['missing', labels.missing, missing],
  ];
  const visible = diffs.filter((diff) => filter === 'all' || diff.type === filter || diff.direction === filter);

  return (
    <>
      <div className="pt-2">
        {!custom && (
          <details>
            <summary className="h-8 cursor-pointer py-1.5 text-[12px] font-semibold leading-5">这是什么？</summary>
            <p className="my-1 text-[13px] leading-5">
              示范文本就是官方空白模板。这里逐条对照四川版三方协议，提示哪些变化可能对毕业生不利。
            </p>
          </details>
        )}
        <ul className="flex flex-wrap gap-1 text-auxiliary leading-5 text-risk-info">
          {[`新增：${reference}没有，你的合同多写的`, `改写：${reference}有，但措辞被改了`,
            `缺失：${reference}有，你的合同没写`, `${burden}：按规则判断可能加重你的义务，仅供参考`].map(label => (
            <li key={label} className="rounded-control bg-page text-ink-soft px-2 py-0.5">{label}</li>
          ))}
        </ul>
      </div>
      <div className="mt-2 rounded-control bg-primary-light tabular-nums px-3 py-2.5">
        <p className="mb-1 text-auxiliary text-primary-dark">
          {custom ? `对照模板：${templateName}（本机比对，未上传）` : '对照基准：四川省教育厅制《四川省普通高等学校毕业生就业协议书》空白示范文本（固定文本）'}
        </p>
        <p className="font-semibold leading-6 text-primary-dark mobile:text-[13px]">
          相对{custom ? '你的模板' : '空白示范文本'}：新增 {added} · 改写 {modified} · <span className="whitespace-nowrap">缺失 {missing}{custom && '；'}</span>
          <span className="block">其中 {moreBurden} 条{burden}</span>
        </p>
        <div className="mt-1.5 space-y-0.5 text-auxiliary text-risk-info">
          {!custom && <p>{summary.baselineVersion} · 来源：{summary.baselineSource}</p>}
          <p>仅供参考</p>
        </div>
      </div>
      {diffs.length === 0 ? (
        <p role="status" className="py-5 text-center text-risk-info">
          未发现相对{reference}的新增/改写/缺失
          {approxHighlight && <span className="block">若为扫描件，可能因文字不完整未识别到条款</span>}
        </p>
      ) : (
        <>
          <div role="group" aria-label="筛选差异" className="sticky top-0 flex flex-wrap gap-1.5 bg-surface py-1 text-auxiliary">
            {filters.map(([id, label, count]) => count > 0 && (
              <button data-compact key={id} type="button" aria-pressed={filter === id} onClick={() => {
                setFilter(id);
                onFilter();
              }}
                className={`h-7 rounded-[999px] px-2.5 text-[12px] font-semibold leading-none tabular-nums text-risk-info hover:bg-page aria-pressed:bg-primary-light aria-pressed:text-primary-dark ${focus}`}>
                {label} {count}
              </button>
            ))}
          </div>
          <div className="space-y-3">
            {visible.map((diff) => (
              <DiffCard key={diff.id} variant={variant} diff={diff} risks={risks} onLocateRange={onLocateRange}
                contractBlocks={contractBlocks} templateBlocks={templateBlocks} />
            ))}
          </div>
        </>
      )}
    </>
  );
}
