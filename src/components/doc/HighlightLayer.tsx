'use client';

import type { RiskItem, TextBlock } from '@/lib/types';

const TOP_INSET = 0.10;    // 顶部让出 em 框的上方留白
const BOTTOM_PAD = 0.02;   // 下沿略微越过基线，保住笔画末端

type Props = {
  blocks: TextBlock[];
  page: number;
  activeRange: RiskItem['quoteRange'];
  previewRanges: NonNullable<RiskItem['quoteRange']>[];
  /** 当前渲染 scale / 提取时 scale。窗口缩放后靠它换算，不必重新提取 */
  scaleRatio?: number;
  mode?: 'pdf' | 'image';
  debug?: boolean;
};

export default function HighlightLayer({
  blocks,
  page,
  activeRange,
  previewRanges,
  scaleRatio = 1,
  mode = 'pdf',
  debug = false,
}: Props) {
  const pageBlocks = blocks.filter((b) => b.page === page);
  const ranges = activeRange ? [activeRange] : previewRanges;
  const isImage = mode === 'image';

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[5]">
      {pageBlocks.map((b) => {
        const matches = ranges.filter(({ start, end }) => b.charStart < end && b.charEnd > start);
        const blockLength = b.charEnd - b.charStart;
        return (
          <div
            key={b.id}
            data-text-block-id={b.id}
            className="pointer-events-none absolute rounded-[2px]"
            style={{
              left: b.rect.x * scaleRatio,
              top: (isImage ? b.rect.y : b.rect.y + b.rect.h * TOP_INSET) * scaleRatio,
              width: b.rect.w * scaleRatio,
              height: (isImage ? b.rect.h : b.rect.h * (1 - TOP_INSET + BOTTOM_PAD)) * scaleRatio,
              outline: debug ? '1px solid rgba(200,0,80,0.55)' : undefined,
              outlineOffset: debug ? '-0.5px' : undefined,
            }}
          >
            {isImage ? matches.length > 0 && (
              <span
                data-quote-highlight={activeRange ? 'manual' : 'preview'}
                className="pointer-events-none absolute -inset-[8px] rounded-[2px] bg-highlight/55 outline outline-[1.5px] outline-highlight-bd"
              />
            ) : matches.map(({ start, end }, index) => {
              const left = Math.max(0, start - b.charStart);
              const right = Math.min(blockLength, end - b.charStart);
              return (
                <span
                  key={index}
                  data-quote-highlight={activeRange ? 'manual' : 'preview'}
                  className="pointer-events-none absolute inset-y-0 rounded-[2px] bg-highlight/55 outline outline-[1.5px] outline-highlight-bd"
                  style={{ left: `${100 * left / blockLength}%`, width: `${100 * (right - left) / blockLength}%` }}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
