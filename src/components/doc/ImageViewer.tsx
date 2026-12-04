'use client';

import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { PhotoReviewFile, RiskItem, TextBlock } from '@/lib/types';
import HighlightLayer from './HighlightLayer';
import type { PdfViewerHandle } from './PdfViewer';

type Props = {
  file: PhotoReviewFile;
  blocks: TextBlock[];
  activeRange: RiskItem['quoteRange'];
  previewRanges: NonNullable<RiskItem['quoteRange']>[];
  visible: boolean;
  className?: string;
  debug?: boolean;
};

function scrollToBlock(container: HTMLElement | null, blockId: string) {
  container?.querySelector(`[data-text-block-id="${CSS.escape(blockId)}"]`)
    ?.scrollIntoView({ block: 'center', inline: 'nearest' });
}

const ImageViewer = forwardRef<PdfViewerHandle, Props>(function ImageViewer(
  { file, blocks, activeRange, previewRanges, visible, className, debug },
  ref,
) {
  const { fileBuffer, image: { width, height } } = file;
  const containerRef = useRef<HTMLElement>(null);
  const imageRef = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState('');
  const [displayWidth, setDisplayWidth] = useState(0);
  const selectedBlock = activeRange && blocks.find(({ charStart, charEnd }) => charStart < activeRange.end && charEnd > activeRange.start);

  useEffect(() => {
    const source = URL.createObjectURL(new Blob([fileBuffer], { type: 'image/jpeg' }));
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [fileBuffer]);

  useLayoutEffect(() => {
    const image = imageRef.current;
    if (!image) return;
    setDisplayWidth(image.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setDisplayWidth(entry.contentRect.width);
    });
    observer.observe(image);
    return () => observer.disconnect();
  }, []);

  useImperativeHandle(ref, () => ({
    scrollToPage(page) {
      if (visible && page === 1) containerRef.current?.scrollTo({ top: 0 });
    },
    scrollToBlock(blockId) {
      if (visible) scrollToBlock(containerRef.current, blockId);
    },
  }), [visible]);

  useLayoutEffect(() => {
    if (visible && displayWidth > 0 && selectedBlock) scrollToBlock(containerRef.current, selectedBlock.id);
  }, [activeRange, displayWidth, selectedBlock, visible]);

  return (
    <section
      ref={containerRef}
      aria-label="合同照片预览"
      tabIndex={visible ? 0 : undefined}
      className={`w-full min-w-0 overflow-auto px-2 pb-3 pt-2 mobile:overscroll-contain ${className ?? ''}`}
    >
      <p role="status" className="sticky top-0 z-10 mb-2 rounded-control border border-border bg-surface px-2 py-1 text-center text-auxiliary text-risk-info empty:hidden">
        {selectedBlock && '定位到该段落'}
      </p>
      <div
        ref={imageRef}
        data-page-number={1}
        className="relative isolate mx-auto w-full overflow-hidden bg-white shadow-sm"
        style={{ maxWidth: width, aspectRatio: `${width} / ${height}` }}
      >
        {url && <img src={url} width={width} height={height} alt="合同照片" className="absolute inset-0 block h-full w-full" />}
        {displayWidth > 0 && (
          <HighlightLayer
            blocks={blocks}
            page={1}
            activeRange={activeRange}
            previewRanges={previewRanges}
            scaleRatio={displayWidth / width}
            mode="image"
            debug={debug}
          />
        )}
      </div>
    </section>
  );
});

export default ImageViewer;
