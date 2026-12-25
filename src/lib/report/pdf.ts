import { buildReportHtml, type ReportInput } from './export';

const width = 800;
const margin = 8;
const printableWidth = 210 - 2 * margin;
const pageHeight = Math.floor(width * (297 - 2 * margin) / printableWidth);

// Canvas 和 DOM 字体基线可能相差几像素。按实际像素寻找行间空隙，跳过卡片左侧的色条。
function findBreak(canvas: HTMLCanvasElement, limit: number, scale: number) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法读取报告图像');
  const start = Math.max(0, limit - 64 * scale);
  const { data, width: stride } = context.getImageData(5 * scale, start, canvas.width - 5 * scale, limit - start);
  let gap = 0;
  for (let row = limit - start - 1; row >= 0; row--) {
    let clear = true;
    for (let x = 0; x < stride; x++) {
      const i = (row * stride + x) * 4;
      if (data[i]! < 180 && data[i + 1]! < 180) { clear = false; break; }
    }
    gap = clear ? gap + 1 : 0;
    if (gap >= 3 * scale) return start + row + Math.floor(gap / 2);
  }
  throw new Error('无法确定分页位置');
}

// 弹窗打开时加载代码，点击下载后只处理本机数据。
export async function loadPdfExporter() {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  return async (input: ReportInput) => {
    const frame = document.createElement('iframe');
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${pageHeight}px;border:0`;
    document.body.append(frame);
    try {
      const doc = frame.contentDocument;
      if (!doc) throw new Error('无法载入报告');
      doc.open();
      doc.write(buildReportHtml(input));
      doc.close();
      doc.documentElement.style.overflow = 'hidden';
      doc.body.style.padding = '8px 0';
      await doc.fonts.ready;
      const height = Math.ceil(doc.body.getBoundingClientRect().height);
      if (!height) throw new Error('报告为空');
      const scale = height > 20 * pageHeight ? 1.5 : 2;
      const blocks = Array.from(doc.querySelectorAll('article,li,.decision,.meta,h2,h3,h4,footer'), el => el.getBoundingClientRect());
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const page = document.createElement('canvas');
      const context = page.getContext('2d');
      if (!context) throw new Error('无法生成报告图像');
      page.width = width * scale;
      // 每批最多渲染四页，下一批从上一批最后一个完整分页点继续。
      let y = 0;
      while (y < height) {
        const batchHeight = Math.min(height - y, 4 * pageHeight);
        const lastBatch = height - y <= 4 * pageHeight;
        const canvas = await html2canvas(doc.body, {
          width, height: batchHeight, y, windowWidth: width, windowHeight: pageHeight,
          scale, backgroundColor: '#fff', logging: false,
        });
        let offset = 0;
        while (lastBatch ? offset < canvas.height : offset + pageHeight * scale <= canvas.height) {
          const top = y + offset / scale;
          let end = canvas.height;
          if (!lastBatch || canvas.height - offset > pageHeight * scale) {
            // 优先保持一张卡片或一个列表项完整，超长段落再按行切分。
            const boundary = top + pageHeight;
            const block = blocks.find(b => b.top > top + 60 && b.top < boundary && b.bottom > boundary && b.height < pageHeight - 8);
            const limit = Math.floor(((block?.top ?? boundary) - y) * scale);
            end = findBreak(canvas, limit, scale);
          }
          if (end <= offset) throw new Error('无法确定分页位置');
          page.height = end - offset;
          context.drawImage(canvas, 0, -offset);
          if (top) pdf.addPage();
          pdf.addImage(page.toDataURL('image/jpeg', 0.94), 'JPEG', margin, margin, printableWidth, page.height * printableWidth / page.width);
          offset = end;
        }
        canvas.width = canvas.height = 0;
        if (lastBatch) break;
        y += offset / scale;
      }
      return pdf.output('blob');
    } finally {
      frame.remove();
    }
  };
}
