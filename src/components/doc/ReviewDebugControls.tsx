import { useState } from 'react';
import { locateQuote } from '@/lib/pdf/locate';
import type { DocIndex, RiskItem } from '@/lib/types';

type Props = {
  doc: DocIndex | null;
  showBlocks: boolean;
  onShowBlocksChange: (enabled: boolean) => void;
  onRange: (range: RiskItem['quoteRange']) => void;
};

const buttonClass = 'rounded-control border border-border px-2 py-1 text-primary-dark enabled:hover:border-primary enabled:hover:bg-primary-light focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';

export default function ReviewDebugControls({ doc, showBlocks, onShowBlocksChange, onRange }: Props) {
  const [quote, setQuote] = useState('');
  const [quoteResult, setQuoteResult] = useState<RiskItem['quoteRange'] | undefined>();
  const blocks = doc?.blocks ?? [];
  const candidates = [
    { label: '高亮第 1 块', block: blocks[0] },
    { label: '高亮最后 1 块', block: blocks[blocks.length - 1] },
    { label: '高亮第 2 页首块', block: blocks.find(({ page }) => page === 2) ?? blocks[0] },
  ];

  return (
    <section aria-label="调试工具" className="mb-3 rounded-surface border border-border bg-surface p-3 text-auxiliary mobile:max-h-[25dvh] mobile:shrink-0 mobile:overflow-y-auto">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1.5 mobile:min-h-11">
          <input type="checkbox" checked={showBlocks} onChange={(event) => onShowBlocksChange(event.target.checked)} className="accent-primary" />
          显示全部文字块
        </label>
        <div className="flex flex-wrap gap-1.5">
          {candidates.map(({ label, block }) => (
            <button key={label} type="button" className={buttonClass} disabled={!block} onClick={() => {
              if (block) onRange({ start: block.charStart, end: block.charEnd });
              setQuoteResult(undefined);
            }}>
              {label}
            </button>
          ))}
          <button type="button" className={buttonClass} onClick={() => { onRange(null); setQuoteResult(undefined); }}>清除</button>
        </div>
        <p className="text-risk-info sm:ml-auto">{blocks.length} 块 / {blocks.filter(({ page }) => page === 1).length} 块在第 1 页</p>
      </div>
      <form className="mt-2 flex flex-wrap items-start gap-2" onSubmit={(event) => {
        event.preventDefault();
        if (!doc || !quote.trim()) return;
        const range = locateQuote(doc, quote);
        onRange(range);
        setQuoteResult(range);
      }}>
        <label htmlFor="quote-input" className="sr-only">合同原文</label>
        <textarea
          id="quote-input"
          rows={2}
          value={quote}
          onChange={(event) => setQuote(event.target.value)}
          placeholder="粘贴合同原文"
          className="min-w-0 flex-1 resize-y rounded-control border border-border px-2 py-1 placeholder:text-risk-info focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        />
        <button type="submit" className={buttonClass} disabled={!doc || !quote.trim()}>定位</button>
        <p role="status" className={`basis-full empty:hidden ${quoteResult === null ? 'text-risk-high' : 'text-primary-dark'}`}>
          {quoteResult === null ? '未定位到' : quoteResult ? `命中，位置 ${quoteResult.start}–${quoteResult.end}` : null}
        </p>
      </form>
    </section>
  );
}
