import type { PDFWorker } from 'pdfjs-dist';
import type { DocIndex, TextBlock } from '@/lib/types';

const MAX_PAGES = 80;

/**
 * 修复 PDF 文字层把汉字映射成部首的问题。
 *
 * 分两段处理：
 * - U+2F00–U+2FDF（康熙部首）：NFKC 有完整映射，直接分解即可
 * - U+2E80–U+2EFF（部首补充）：NFKC 对其中的 136 个字符完全无效，
 *   尤其是 C-SIMPLIFIED 系列（⻔ / ⻅ / ⻢ …），必须查表
 *
 * 不能用全量 NFKC：它会顺带把全角标点改成半角（，→ , 、（）→ ()），
 * 中文合同会变成满屏半角标点，阅读体验很差。
 *
 * 输入输出长度恒等，索引安全。
 */
const RADICAL_MAP: Record<string, string> = {
  '\u2e85': '\u4ebb', // ⺅ 人 → 亻
  '\u2e96': '\u5fc4', // ⺖ 心 → 忄
  '\u2e98': '\u624c', // ⺘ 手 → 扌
  '\u2e9c': '\u65e5', // ⺜ 日 → 日
  '\u2e9d': '\u6708', // ⺝ 月 → 月
  '\u2e9f': '\u6bcd', // ⺟ 母 → 母
  '\u2ea0': '\u6c11', // ⺠ 民 → 民
  '\u2ea1': '\u6c35', // ⺡ 水 → 氵
  '\u2ea3': '\u707b', // ⺣ 火 → 灬
  '\u2ea8': '\u72ad', // ⺨ 犬 → 犭
  '\u2eae': '\u7af9', // ⺮ 竹 → 竹
  '\u2eaf': '\u7cf8', // ⺯ 糸 → 糸
  '\u2eb0': '\u7e9f', // ⺰ 纟 → 纟
  '\u2ec5': '\u89c1', // ⻅ 见 → 见
  '\u2ec8': '\u8ba0', // ⻈ 讠 → 讠
  '\u2ec9': '\u8d1d', // ⻉ 贝 → 贝
  '\u2ecb': '\u8f66', // ⻋ 车 → 车
  '\u2ed0': '\u9485', // ⻐ 钅 → 钅
  '\u2ed3': '\u957f', // ⻓ 长 → 长
  '\u2ed4': '\u95e8', // ⻔ 门 → 门
  '\u2ed9': '\u97e6', // ⻙ 韦 → 韦
  '\u2eda': '\u9875', // ⻚ 页 → 页
  '\u2edb': '\u98ce', // ⻛ 风 → 风
  '\u2edc': '\u98de', // ⻜ 飞 → 飞
  '\u2ee0': '\u9963', // ⻠ 饣 → 饣
  '\u2ee2': '\u9a6c', // ⻢ 马 → 马
  '\u2ee5': '\u9c7c', // ⻥ 鱼 → 鱼
  '\u2ee6': '\u9e1f', // ⻦ 鸟 → 鸟
  '\u2ee7': '\u5364', // ⻧ 卤 → 卤
  '\u2eea': '\u9efe', // ⻪ 黾 → 黾
  '\u2eec': '\u9f50', // ⻬ 齐 → 齐
  '\u2eee': '\u9f7f', // ⻮ 齿 → 齿
  '\u2ef0': '\u9f99', // ⻰ 龙 → 龙
  '\u2e87': '\u51e0', // ⺇ 几
  '\u2e8a': '\u535c', // ⺊ 卜
  '\u2e8c': '\u5c0f', // ⺌ 小
  '\u2e8e': '\u5c22', // ⺎ 尢
  '\u2e92': '\u5df3', // ⺒ 巳
  '\u2e93': '\u5e7a', // ⺓ 幺
  '\u2e95': '\u5f50', // ⺕ 彐
  '\u2e99': '\u6534', // ⺙ 攵
  '\u2e9e': '\u6b79', // ⺞ 歹
  '\u2ea6': '\u4e2c', // ⺦ 丬
  '\u2ea7': '\u725b', // ⺧ 牛
  '\u2ea9': '\u7389', // ⺩ 玉
  '\u2eab': '\u7f52', // ⺫ 罒
  '\u2eac': '\u793b', // ⺬ 礻
};

export function fixRadicals(s: string): string {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) {
      out += ch;
      continue;
    }
    if (cp >= 0x2f00 && cp <= 0x2fdf) {
      out += ch.normalize('NFKC');
    } else if (cp >= 0x2e80 && cp <= 0x2eff) {
      out += RADICAL_MAP[ch] ?? ch;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * 手写 2D 仿射矩阵乘法，不依赖 pdfjsLib.Util。
 * 原因：pdfjs-dist 3.x 的 .d.ts 并未导出 Util，直接调用会 TS 报错，
 * 而用 @ts-ignore 绕过等于让这段最关键的坐标计算脱离类型保护。
 * 矩阵约定与 pdfjs 一致：[a, b, c, d, e, f]
 */
function applyTransform(vp: number[], item: number[]): number[] {
  const [a1, b1, c1, d1, e1, f1] = vp;
  const [a2, b2, c2, d2, e2, f2] = item;
  return [
    a1! * a2! + c1! * b2!,
    b1! * a2! + d1! * b2!,
    a1! * c2! + c1! * d2!,
    b1! * c2! + d1! * d2!,
    a1! * e2! + c1! * f2! + e1!,
    b1! * e2! + d1! * f2! + f1!,
  ];
}

export type ExtractOptions = {
  scale: number;
  fileName?: string;
  maxPages?: number;
  worker?: PDFWorker;
  offline?: boolean;
};

export async function extractDocIndex(
  buffer: ArrayBuffer,
  opts: ExtractOptions
): Promise<DocIndex> {
  const { scale, fileName = '', maxPages = MAX_PAGES } = opts;

  const { getPdfPageTextContent, loadPdfDocument } = await import('./load');
  const pdf = await loadPdfDocument(buffer, opts).promise;

  const blocks: TextBlock[] = [];
  let fullText = '';
  const totalPages = pdf.numPages;
  const pageCount = Math.min(totalPages, maxPages);
  const truncated = totalPages > pageCount;

  try {
    for (let n = 1; n <= pageCount; n++) {
      const page = await pdf.getPage(n);
      const vp = page.getViewport({ scale });
      const tc = await getPdfPageTextContent(buffer, page);

      let idx = 0;

      for (const item of tc.items) {
        if (!('str' in item)) continue;

        const raw: string = item.str;
        const hasEOL = 'hasEOL' in item && Boolean(item.hasEOL);

        if (!raw || raw.trim() === '') {
          if (hasEOL) fullText += '\n';
          continue;
        }

        // 只修部首，保留中文全角标点
        const str = fixRadicals(raw);
        if (!str) continue;

        const m = applyTransform(vp.transform as number[], item.transform as number[]);
        const fontH = Math.hypot(m[2]!, m[3]!);
        const x = m[4]!;
        const y = m[5]! - fontH;

        const measured = Number(item.width ?? 0) * scale;
        // width 缺失时按字符数与字号估算，避免出现宽 0 的不可见框
        const w = measured > 0.5 ? measured : str.length * fontH * 0.95;

        const charStart = fullText.length;
        fullText += str;
        if (hasEOL) fullText += '\n';

        blocks.push({
          id: `${n}-${idx++}`,
          str,
          page: n,
          rect: { page: n, x, y, w, h: fontH },
          charStart,
          charEnd: charStart + str.length,
        });
      }

      fullText += '\n';
    }
  } finally {
    await pdf.destroy();
  }

  return { fileName, pageCount, totalPages, truncated, fullText, blocks };
}
