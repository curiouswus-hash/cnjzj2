'use client';

import type { TextBlock } from '@/lib/types';

const TOP_INSET = 0.10;    // 顶部让出 em 框的上方留白
const BOTTOM_PAD = 0.02;   // 下沿略微越过基线，保住笔画末端

type Props = {
  blocks: TextBlock[];
  page: number;
  activeRange: { start: number; end: number } | null;
  /** 当前渲染 scale / 提取时 scale。窗口缩放后靠它换算，不必重新提取 */
  scaleRatio?: number;
  debug?: boolean;
  onBlockClick?: (block: TextBlock) => void;
};

export default function HighlightLayer({
  blocks,
  page,
  activeRange,
  scaleRatio = 1,
  debug = false,
  onBlockClick,
}: Props) {
  const isActive = (b: TextBlock) =>
    !!activeRange && b.charStart < activeRange.end && b.charEnd > activeRange.start;

  const pageBlocks = blocks.filter((b) => b.page === page);

  return (
    <div className="pointer-events-none absolute inset-0 z-10">
      {pageBlocks.map((b) => {
        const active = isActive(b);
        return (
          <div
            key={b.id}
            data-text-block-id={b.id}
            onClick={() => onBlockClick?.(b)}
            className={[
              'pointer-events-auto absolute cursor-pointer rounded-[2px]',
              'transition-colors duration-150',
              active ? 'bg-[rgba(250,199,117,0.55)]' : 'hover:bg-[rgba(83,74,183,0.14)]',
            ].join(' ')}
            style={{
              left: b.rect.x * scaleRatio,
              top: (b.rect.y + b.rect.h * TOP_INSET) * scaleRatio,
              width: b.rect.w * scaleRatio,
              height: b.rect.h * (1 - TOP_INSET + BOTTOM_PAD) * scaleRatio,
              outline: active ? '1.5px solid #BA7517' : debug ? '1px solid rgba(200,0,80,0.55)' : undefined,
              outlineOffset: active ? 0 : debug ? '-0.5px' : undefined,
            }}
          />
        );
      })}
    </div>
  );
}
