import type { OcrBlock } from './blocks';

const strongSignal = /clash|workbuddy|workbud|chatgpt|openai|chrome|safari|firefox|powerpoint|剪映|抖音|小红书|哔哩哔哩|bilibili|steam|discord|telegram|zoom|网易云音乐|qq音乐|百度网盘|阿里云盘|launchpad|finder|访达|回收站|任务栏|开始菜单|文件资源管理器|此电脑|我的电脑|控制面板|备忘录|计算器|dock/i;
const weakSignal = /微信|wechat|企业微信|qq|钉钉|飞书|lark|wps|word|excel|设置|日历|浏览器|文件夹|桌面/i;
const contract = /合同|协议|甲方|乙方|丙方|出租|承租|用人|劳动|实习|报酬|工资|租金|押金|违约|条款|第[一二三四五六七八九十0-9]+条|元|年|月|日|权利|义务|保险|解除|终止|争议|签字|盖章|期限|岗位|学校|学生|通知|联系|附件|页/;
const pageNumber = /^(?:第[0-9一二三四五六七八九十]+页|[-—–]\d+[-—–]|\d{1,3})$/;

export function filterScreenNoise<T extends OcrBlock>(blocks: readonly T[]): { blocks: T[]; filtered: number } {
  let strong = 0;
  let signals = 0;
  const kept = blocks.filter(block => {
    const text = block.text.replace(/\s+/g, '');
    if (block.w > 0.35 || text.length > 20) return true;
    if (/[。；;，,、：:！!？?]/.test(text)) {
      // OCR 有时在中英交错的图标乱码后附加问号。它本身不作为清理信号。
      const garbledLabel = /^\p{Script=Han}+[A-Z]{2,}\p{Script=Han}+[A-Z]{2,}\p{Script=Han}+\?$/u.test(text);
      return !garbledLabel || contract.test(text);
    }
    if (strongSignal.test(text)) {
      strong++;
      signals++;
    } else if (weakSignal.test(text)) {
      signals++;
    }
    return contract.test(text) || pageNumber.test(text);
  });
  if (!strong || signals < 2) return { blocks: [...blocks], filtered: 0 };
  return { blocks: kept, filtered: blocks.length - kept.length };
}
