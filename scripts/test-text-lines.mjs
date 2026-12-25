import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { groupTextBlocksByLines, needsLineDivider, needsLineSpace } = await import('../src/lib/pdf/text-lines.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');

function block(id, str, page, x, y, w, h) {
  return { id, str, page, rect: { page, x, y, w, h }, charStart: 0, charEnd: 0 };
}

test('同一行的块合并为一行并按 x 排序，空块跳过', () => {
  const lines = groupTextBlocksByLines([
    block('c', '省', 1, 120, 100.4, 20, 20),
    block('b', '川', 1, 100, 100, 20, 20),
    block('a', '四', 1, 80, 99.6, 20, 20),
    block('gap', ' ', 1, 90, 100, 10, 20),
    block('next', '第二条', 1, 80, 130, 60, 20),
  ]);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].blocks.map(item => item.str), ['四', '川', '省']);
  assert.deepEqual(lines[1].blocks.map(item => item.str), ['第二条']);
});

test('不同字号同一行仍合并，跨页不合并', () => {
  const lines = groupTextBlocksByLines([
    block('big', '标题', 1, 80, 100, 40, 24),
    block('small', '（小字）', 1, 124, 105, 42, 14),
    block('p2', '第二页', 2, 80, 100, 60, 24),
  ]);
  assert.deepEqual(lines.map(line => [line.page, line.blocks.map(item => item.str).join('')]), [[1, '标题（小字）'], [2, '第二页']]);
});

test('明显水平间隙补空格，紧邻块不补', () => {
  const left = block('l', '甲方', 1, 80, 100, 40, 20);
  const near = block('n', '丙方', 1, 120, 100, 20, 20);
  const right = block('r', '乙方', 1, 140, 100, 40, 20);
  assert.equal(needsLineSpace(left, near), false);
  assert.equal(needsLineSpace(left, right), true);
});

test('四川版 PDF 文字版按行合并，不再一字一行', async () => {
  const bytes = Uint8Array.from(await readFile(new URL('../public/samples/tripartite-sichuan.pdf', import.meta.url)));
  const doc = await extractDocIndex(bytes.buffer, { scale: 1, fileName: 'tripartite-sichuan.pdf' });
  const lines = groupTextBlocksByLines(doc.blocks);
  const byPage = new Map();
  for (const line of lines) {
    if (!byPage.has(line.page)) byPage.set(line.page, []);
    byPage.get(line.page).push(line);
  }
  assert.deepEqual([1, 2, 3, 4].map(page => byPage.get(page).length), [8, 41, 24, 12]);
  const number = byPage.get(1).map(line => line.blocks.map(item => item.str).join('')).find(line => line.startsWith('No:毕业年份'));
  assert.ok(number && !number.includes('红红红') && number.endsWith('(红色字体)'), number);
  const page3 = byPage.get(3).map(line => line.blocks.map(item => item.str).join(''));
  assert.equal(page3[0], '甲乙双方按照国家关于高校毕业生就业的相关政策，本着诚实守信原');
  assert.ok(page3.every(text => text.length >= 3));
  const all = lines.map(line => line.blocks.map(item => item.str).join('')).join('\n');
  assert.ok(all.includes('本协议一式三份'));
  assert.ok(all.includes('四川省普通高等学校毕业生就业协议书'));
});

test('只合并同字重叠层，保留正常相邻的相同字', () => {
  const [line] = groupTextBlocksByLines([100, 101, 112].map(x => block(String(x), '红', 1, x, 100, 12, 12)));
  assert.deepEqual(line.blocks.map(b => b.id), ['100', '112']);
});

test('仅超过四倍行高的列间距加分隔符', () => {
  const divide = (gap, h) => needsLineDivider(block('a', '甲', 1, 0, 0, 20, h), block('b', '乙', 1, 20 + gap, 0, 20, h));
  assert.equal(divide(145, 11), true);
  assert.equal(divide(20, 20), false);
  assert.equal(divide(80, 20), false);
});
