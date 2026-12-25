type Region = { top: number; bottom: number };

export function photoSearchWindow(region: Region) {
  return { top: Math.max(0, region.top - 0.08), bottom: Math.min(1, region.bottom + 0.08) };
}

// rows 按原图从上到下逐行采样，保留空白行以区分相邻文字段。
export function refinePhotoRegion(region: Region, rows: readonly { y: number; ink: number }[]): Region {
  const window = photoSearchWindow(region);
  const segments: Region[] = [];
  let lastInk = -3;
  for (const [i, { y, ink }] of rows.entries()) {
    if (y < window.top || y > window.bottom || ink < 0.02) continue;
    if (i - lastInk > 2) segments.push({ top: y, bottom: y });
    else segments[segments.length - 1]!.bottom = y;
    lastInk = i;
  }

  if (!segments.length) return region;
  const height = region.bottom - region.top;
  const center = (region.top + region.bottom) / 2;
  const distance = (s: Region) => Math.abs((s.top + s.bottom) / 2 - center);
  const text = segments.filter(s => s.bottom - s.top + Number.EPSILON >= 0.006);
  const candidates = text.length ? text : segments;
  const overlapping = candidates.filter(s => {
    const overlap = Math.min(region.bottom, s.bottom) - Math.max(region.top, s.top);
    return overlap > 0 && overlap + Number.EPSILON >= Math.min((s.bottom - s.top) * 0.3, 0.01);
  });
  let candidate: Region;
  if (overlapping.length) {
    // 采样顺序即纵坐标顺序，保留首尾之间的全部条款。
    candidate = { top: overlapping[0]!.top, bottom: overlapping[overlapping.length - 1]!.bottom };
    if (height > 0.035 + Number.EPSILON && candidate.bottom - candidate.top + Number.EPSILON < height * 0.6) return region;
  } else {
    candidate = candidates.reduce((a, b) => distance(a) <= distance(b) ? a : b);
  }
  if (candidate.bottom - candidate.top > height * 1.6 + Number.EPSILON
    || distance(candidate) > 0.1 + Number.EPSILON) return region;
  return { top: Math.max(0, candidate.top - 0.005), bottom: Math.min(1, candidate.bottom + 0.005) };
}
