import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { promiseSamplePreview, compareSamplePreview } = await import('../src/lib/sample-previews.ts');

const samples = [
  ['tripartite-sichuan.pdf', 4, ['试用期为六个月', '连续服务满五年', '违约金伍万元整', '不承诺解决', '另行通知']],
  ['labor-contract-demo.pdf', 1, [
    '固定期限2年', '试用期为6个月', '月工资6000元', '4800元', '服务期', '8万元', '社会保险费', '未约定户口迁移或落户事项',
  ]],
  ['internship.pdf', 1, [
    '每月实习报酬为人民币3000元', '加班不另付报酬，也不安排补休', '为丙方办理覆盖实习期间人身意外的保险', '乙方可以随时终止本协议和丙方的实习',
  ]],
  ['internship-revised-demo.pdf', 1, [
    '每月实习报酬为人民币2000元', '不另行支付报酬，也不安排补休', '乙方在丙方上岗前组织安全培训', '违约金人民币五千元',
  ]],
];

const items = [...promiseSamplePreview.items, ...compareSamplePreview.items];
for (const [index, [fileName, pages, fragments]] of samples.entries()) {
  test(`示例预览链接、页数和要点对应原文：${fileName}`, async () => {
    const item = items[index];
    assert.equal(item.href, '/samples/' + fileName);
    assert.equal(item.points.length, 4);
    assert.ok(item.points.every(point => point.trim()));
    const bytes = await readFile(new URL('../public' + item.href, import.meta.url));
    const doc = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1, fileName });
    assert.equal(doc.totalPages, pages);
    assert.ok(item.meta.includes(`${pages} 页`));
    const text = doc.fullText.replace(/\s+/g, '');
    for (const fragment of fragments) assert.ok(text.includes(fragment), fragment);
  });
}
