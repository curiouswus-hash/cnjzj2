import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import pdfjs from 'pdfjs-dist';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { createPdfWorker } = await import('../src/lib/pdf/load.ts');

test('审查页在 PDF 模块加载前卸载时跳过创建', async () => {
  assert.equal(await createPdfWorker(AbortSignal.abort()), null);
});

test('初始化中卸载时先等 PDF.js 就绪再销毁，重新挂载的线程可独立使用', async t => {
  const destroyed = [];
  const original = pdfjs.PDFWorker.prototype.destroy;
  t.mock.method(pdfjs.PDFWorker.prototype, 'destroy', function () {
    destroyed.push({ worker: this, ready: !!this.port });
    original.call(this);
  });

  const first = new AbortController();
  const pending = createPdfWorker(first.signal);
  first.abort();
  const second = new AbortController();
  t.after(() => second.abort());
  const current = await createPdfWorker(second.signal);
  assert.equal(await pending, null);
  assert.equal(destroyed.length, 1);
  assert.equal(destroyed[0].ready, true);
  assert.equal(destroyed[0].worker.destroyed, true);
  assert.equal(current.destroyed, false);
  second.abort();
  assert.equal(current.destroyed, true);
  assert.equal(destroyed.length, 2);
});
