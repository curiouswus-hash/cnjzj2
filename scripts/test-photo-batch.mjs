import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { PhotoOcrError, recognizePhotoBatch } = await import('../src/lib/ocr/photo.ts');

const files = [{ page: 1 }, { page: 2 }, { page: 3 }];
const photo = page => ({ fileBuffer: new ArrayBuffer(1), width: 100, height: 100, blocks: [{ text: String(page) }] });

test('照片乱序完成时即时通知，结果仍按原页排序，默认并发两页', async () => {
  let active = 0;
  let peak = 0;
  const completed = [];
  const results = await recognizePhotoBatch(files, async ({ page }) => {
    peak = Math.max(peak, ++active);
    await delay(page === 1 ? 30 : 2);
    active--;
    return photo(page);
  }, result => completed.push(result.index), new AbortController().signal);
  assert.equal(peak, 2);
  assert.equal(completed[0], 1);
  assert.deepEqual(completed.sort(), [0, 1, 2]);
  assert.deepEqual(results.map(r => [r.index, r.photo.blocks[0].text]), [[0, '1'], [1, '2'], [2, '3']]);
});

test('单页失败只记录对应页，后续页面继续识别', async () => {
  const statuses = [];
  const results = await recognizePhotoBatch(files, async ({ page }) => {
    if (page === 2) throw new PhotoOcrError('OCR 识别超时');
    return photo(page);
  }, status => statuses.push(status), new AbortController().signal, 1);
  assert.deepEqual(results, [
    { index: 0, photo: photo(1) },
    { index: 1, error: 'OCR 识别超时' },
    { index: 2, photo: photo(3) },
  ]);
  assert.deepEqual(statuses, results);
});

test('取消中止在途任务，不记录失败，不启动后续页，调大 limit 也不超过两页', async () => {
  const controller = new AbortController();
  const started = [];
  const statuses = [];
  const task = recognizePhotoBatch(files, async ({ page }, signal) => {
    started.push(page);
    await delay(50, undefined, { signal });
    return photo(page);
  }, status => statuses.push(status), controller.signal, 8);
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.deepEqual(started, [1, 2]);
  assert.deepEqual(statuses, []);
});

test('取消后即使在途识别返回成功也不更新状态', async () => {
  const controller = new AbortController();
  const completed = [];
  const task = recognizePhotoBatch(files, async ({ page }) => {
    await delay(5);
    return photo(page);
  }, status => completed.push(status), controller.signal);
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.deepEqual(completed, []);
});
