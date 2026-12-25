'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { groupOcrPages } from '@/lib/completeness';
import { photoSearchWindow, refinePhotoRegion } from '@/lib/ocr/highlight';
import { photoRegions } from '@/lib/ocr/locate';
import type { PhotoLocation, PhotoRegion, PhotoReviewFile, TextBlock } from '@/lib/types';

type Props = {
  file: PhotoReviewFile;
  location?: PhotoLocation;
  blocks?: readonly TextBlock[];
  highlightRange?: { start: number; end: number } | null;
  focusRange?: { start: number; end: number } | null;
  focusPage?: { page: number; nonce: number } | null;
  visible: boolean;
  className?: string;
  debugBlocks?: TextBlock[];
};

type Highlight = PhotoRegion & { key: string };
type Bounds = Pick<PhotoRegion, 'top' | 'bottom'>;

function sampleHighlights(image: HTMLImageElement, regions: Highlight[]) {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = Math.max(1, Math.round(canvas.width * image.naturalHeight / image.naturalWidth));
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return regions;
  ctx.drawImage(image, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const light = new Float32Array(width);
  const inkByRow = new Map<number, number>();
  return regions.map(region => {
    const { top, bottom } = photoSearchWindow(region);
    const rows = [];
    for (let row = Math.floor(top * height); row < Math.ceil(bottom * height); row++) {
      let ink = inkByRow.get(row);
      if (ink === undefined) {
        for (let x = 0; x < width; x++) {
          const i = (row * width + x) * 4;
          light[x] = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
        }
        light.sort();
        const median = (light[width / 2 - 1]! + light[width / 2]!) / 2;
        let count = 0;
        for (const value of light) if (Math.abs(value - median) > 40) count++;
        ink = count / width;
        inkByRow.set(row, ink);
      }
      rows.push({ y: (row + 0.5) / height, ink });
    }
    return refinePhotoRegion(region, rows);
  });
}

export default function ImageViewer({ file, location, blocks, highlightRange, focusRange, focusPage, visible, className, debugBlocks }: Props) {
  const label = file.image.origin === 'pdf-scan' ? '合同扫描件' : '合同照片';
  const { sourcePages, filteredBlocks } = file.image;
  const unit = file.image.origin === 'pdf-scan' ? '页' : '张';
  const pages = useMemo(() => {
    const { fileBuffer, image: { width, height, additionalPages = [] } } = file;
    return [{ fileBuffer, width, height }, ...additionalPages];
  }, [file]);
  const [sources, setSources] = useState<{ pages: typeof pages; urls: string[] }>();
  const urls = sources?.pages === pages ? sources.urls : undefined;
  const [refined, setRefined] = useState<Record<string, Bounds>>({});
  const [showText, setShowText] = useState(false);
  const textPages = useMemo(() => groupOcrPages(blocks ?? []), [blocks]);
  const viewerRef = useRef<HTMLElement>(null);
  const regions = useMemo(() => photoRegions(location).map((region, i) => ({
    ...region, key: [file.image.id, region.approxPage, i, region.top, region.bottom].join(':'),
  })), [file.image.id, location]);
  const highlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const urls = pages.map(({ fileBuffer }) => URL.createObjectURL(new Blob([fileBuffer], { type: 'image/jpeg' })));
    setSources({ pages, urls });
    setRefined({});
    return () => urls.forEach((source) => URL.revokeObjectURL(source));
  }, [pages]);

  useEffect(() => {
    if (!urls || !regions.length) return;
    let alive = true;
    // 跨页高亮可能在视口外，独立加载命中的原图，不等待懒加载预览。
    const pending = urls.flatMap((url, index) => {
      const targets = regions.filter(r => r.approxPage === index + 1 && !refined[r.key]);
      if (!targets.length) return [];
      return new Promise<Record<string, Bounds>>(resolve => {
        const image = new Image();
        const finish = (bounds: Bounds[]) => resolve(Object.fromEntries(targets.map((r, i) => [r.key, bounds[i]!])));
        image.onerror = () => finish(targets);
        image.onload = () => {
          try {
            finish(alive ? sampleHighlights(image, targets) : targets);
          } catch {
            finish(targets);
          }
        };
        image.src = url;
      });
    });
    if (pending.length) void Promise.all(pending).then(results => {
      if (alive) setRefined(current => Object.assign({}, current, ...results));
    });
    return () => { alive = false; };
  }, [urls, regions, refined]);

  // 每次点「看原文」都先展示原图，包括没有风险引文的体检和比对定位。
  useLayoutEffect(() => {
    if (location) setShowText(false);
  }, [location]);

  useLayoutEffect(() => {
    if (!visible) return;
    const target = showText
      ? ([...viewerRef.current?.querySelectorAll('[data-ocr-highlight]') ?? []].find(node =>
          focusRange && blocks?.some(b => b.id === node.getAttribute('data-ocr-block-id') && b.charStart < focusRange.end && b.charEnd > focusRange.start))
        ?? viewerRef.current?.querySelector('[data-ocr-highlight]'))
      : highlightRef.current;
    if (target) target.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [location, visible, showText, highlightRange, textPages, focusRange, blocks]);

  // 同步切换到原图，避免下一帧仍滚动到即将卸载的识别文字卡片。
  useLayoutEffect(() => {
    if (!focusPage || !visible) return;
    setShowText(false);
    const frame = requestAnimationFrame(() => {
      viewerRef.current?.querySelector(`figure [data-page-number="${focusPage.page}"]`)?.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusPage, visible]);

  return (
    <section
      ref={viewerRef}
      aria-label={`${label}预览`}
      tabIndex={visible ? 0 : undefined}
      className={`w-full min-w-0 space-y-3 overflow-auto px-2 pb-3 mobile:overscroll-contain ${className ?? ''}`}
    >
      <div role="group" aria-label="原文显示方式" className="sticky top-0 z-10 flex gap-1 border-b border-border bg-surface p-1">
        {[false, true].map(textMode => (
          <button data-compact key={String(textMode)} type="button" aria-pressed={showText === textMode}
            onClick={() => setShowText(textMode)}
            className="h-9 leading-none flex-1 rounded-control text-[13px] font-semibold text-risk-info aria-pressed:text-primary-dark aria-pressed:bg-primary-light focus-visible:outline-primary">
            {textMode ? '识别文字' : '原图'}
          </button>
        ))}
      </div>
      {!showText && location && (
        <p className="text-auxiliary leading-5 text-risk-info">原图高亮按识别位置近似标注，如未完整覆盖引文，请切换到「识别文字」核对。</p>
      )}
      {file.image.origin !== 'pdf-scan' && typeof filteredBlocks === 'number' && (
        <p className="text-[14px] leading-5 text-risk-info">
          {filteredBlocks > 0
            ? `已过滤 ${filteredBlocks} 处屏幕或软件界面杂字，仅保留合同相关文字。`
            : '本次未过滤屏幕或软件界面杂字。'}
        </p>
      )}
      {showText ? (
        <div className="space-y-3">
          <p className="text-[14px] leading-5 text-risk-info">识别文字用于核对；如与照片不一致，以原图为准。</p>
          {!textPages.length && <p>没有可核对的识别文字，请查看原图。</p>}
          {textPages.map(([page, items]) => (
            <div key={page} data-page-number={page} className="rounded-surface border border-border bg-surface p-3">
              <h3 className="mb-2 text-[14px] font-semibold text-risk-info">
                原图第 {sourcePages?.[page - 1] ?? page} {unit} 的识别文字
              </h3>
              {items.map(block => {
                const highlighted = highlightRange && block.charStart < highlightRange.end && block.charEnd > highlightRange.start;
                return (
                  <p key={block.id} data-ocr-block-id={block.id} data-ocr-highlight={highlighted || undefined}
                    className={`scroll-mt-14 whitespace-pre-wrap break-words text-[16px] leading-7 ${highlighted ? 'bg-highlight/60' : ''}`}>
                    {block.str}
                  </p>
                );
              })}
            </div>
          ))}
        </div>
      ) : pages.map(({ width, height }, index) => {
        const page = index + 1;
        const url = urls?.[index];
        const sourcePage = sourcePages?.[index] ?? page;
        const caption = sourcePages
          ? `原图第 ${sourcePage} ${unit}（已识别 ${page}/${pages.length}）`
          : `第 ${page} / ${pages.length} 页`;
        return (
          <figure key={page} className="mx-auto w-full" style={{ maxWidth: width }}>
            {(pages.length > 1 || sourcePage !== page) && (
              <figcaption className="mb-1 text-center text-auxiliary tabular-nums text-risk-info">{caption}</figcaption>
            )}
            <div
              data-page-number={page}
              className="relative isolate overflow-hidden bg-surface"
              style={{ aspectRatio: `${width} / ${height}` }}
            >
              {url && <img loading="lazy" decoding="async" src={url} width={width} height={height} alt={sourcePages ? caption : `${label}第 ${page} 页`} className="absolute inset-0 block h-full w-full" />}
              {debugBlocks?.filter((block) => block.page === page).map(({ id, rect }) => (
                <div
                  key={id}
                  aria-hidden="true"
                  className="pointer-events-none absolute outline outline-1 outline-risk-high/60"
                  style={{
                    left: `${100 * rect.x / width}%`,
                    top: `${100 * rect.y / height}%`,
                    width: `${100 * rect.w / width}%`,
                    height: `${100 * rect.h / height}%`,
                  }}
                />
              ))}
              {regions.map((region, i) => {
                if (region.approxPage !== page) return null;
                const { top, bottom } = refined[region.key] ?? region;
                return (
                  <div
                    key={region.key}
                    ref={i === 0 ? highlightRef : undefined}
                    aria-hidden="true"
                    data-photo-highlight
                    className="pointer-events-none absolute inset-x-0 rounded-[2px] bg-highlight/40 outline outline-2 outline-primary/50"
                    style={{ top: `${top * 100}%`, height: `${(bottom - top) * 100}%` }}
                  />
                );
              })}
            </div>
          </figure>
        );
      })}
    </section>
  );
}
