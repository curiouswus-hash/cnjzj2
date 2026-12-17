import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const fileName = '深圳保障性租赁住房合同.pdf';
const bytes = Uint8Array.from(await readFile(new URL(`../fixtures/eval/${fileName}`, import.meta.url)));

test('默认读取深圳合同全部 19 页及附件正文', async () => {
  const doc = await extractDocIndex(bytes.buffer, { scale: 1, fileName });
  assert.equal(doc.pageCount, 19);
  assert.equal(doc.totalPages, 19);
  assert.equal(doc.truncated, false);
  assert.match(doc.fullText, /附件一/);
  assert.match(doc.fullText, /维修责任划分表/);
  assert.match(doc.fullText, /附件二/);

  // 前 12 页也引用了附件标题，确认附件所在页有可定位的文字块。
  assert.ok(doc.blocks.some((b) => b.page === 16 && b.str.includes('维修责任划分表')));
  assert.ok(doc.blocks.some((b) => b.page === 17 && b.str.includes('安全管理责任书')));
  assert.equal(doc.blocks.at(-1).page, 19);
});

test('显式限制 12 页时报告截断并保留总页数', async () => {
  const doc = await extractDocIndex(bytes.buffer, { scale: 1, fileName, maxPages: 12 });
  assert.equal(doc.pageCount, 12);
  assert.equal(doc.totalPages, 19);
  assert.equal(doc.truncated, true);
  assert.equal(doc.blocks.at(-1).page, 12);
});

test('maxPages 为 Infinity 时读取全部页面', async () => {
  const doc = await extractDocIndex(bytes.buffer, { scale: 1, fileName, maxPages: Infinity });
  assert.equal(doc.pageCount, 19);
  assert.equal(doc.totalPages, 19);
  assert.equal(doc.truncated, false);
});
