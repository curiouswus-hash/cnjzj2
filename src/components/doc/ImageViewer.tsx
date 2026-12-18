'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PhotoLocation, PhotoReviewFile, TextBlock } from '@/lib/types';

type Props = {
  file: PhotoReviewFile;
  location?: PhotoLocation;
  visible: boolean;
  className?: string;
  debugBlocks?: TextBlock[];
};

export default function ImageViewer({ file, location, visible, className, debugBlocks }: Props) {
  const label = file.image.origin === 'pdf-scan' ? '合同扫描件' : '合同照片';
  const pages = useMemo(() => {
    const { fileBuffer, image: { width, height, additionalPages = [] } } = file;
    return [{ fileBuffer, width, height }, ...additionalPages];
  }, [file]);
  const [urls, setUrls] = useState<string[]>([]);
  const highlightRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sources = pages.map(({ fileBuffer }) => URL.createObjectURL(new Blob([fileBuffer], { type: 'image/jpeg' })));
    setUrls(sources);
    return () => sources.forEach((source) => URL.revokeObjectURL(source));
  }, [pages]);

  useLayoutEffect(() => {
    if (visible && location) highlightRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, [location, visible]);

  return (
    <section
      aria-label={`${label}预览`}
      tabIndex={visible ? 0 : undefined}
      className={`w-full min-w-0 space-y-3 overflow-auto px-2 pb-3 pt-2 mobile:overscroll-contain ${className ?? ''}`}
    >
      {pages.map(({ width, height }, index) => {
        const page = index + 1;
        const url = urls[index];
        return (
          <figure key={page} className="mx-auto w-full" style={{ maxWidth: width }}>
            {pages.length > 1 && (
              <figcaption className="mb-1 text-center text-auxiliary tabular-nums text-risk-info">第 {page} / {pages.length} 页</figcaption>
            )}
            <div
              data-page-number={page}
              className="relative isolate overflow-hidden bg-white shadow-sm"
              style={{ aspectRatio: `${width} / ${height}` }}
            >
              {url && <img src={url} width={width} height={height} alt={`${label}第 ${page} 页`} className="absolute inset-0 block h-full w-full" />}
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
              {location?.approxPage === page && (
                <div
                  ref={highlightRef}
                  aria-hidden="true"
                  data-photo-highlight
                  className="pointer-events-none absolute inset-x-0 h-[40px] bg-highlight/55"
                  style={{ top: `clamp(0px, calc(${location.approxPercent * 100}% - 20px), calc(100% - 40px))` }}
                />
              )}
            </div>
          </figure>
        );
      })}
    </section>
  );
}
