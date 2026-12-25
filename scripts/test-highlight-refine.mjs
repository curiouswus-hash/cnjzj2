import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { refinePhotoRegion } = await import('../src/lib/ocr/highlight.ts');

function rows(...bands) {
  return Array.from({ length: 1001 }, (_, i) => ({
    y: i / 1000, ink: bands.some(([start, end]) => start <= i && i <= end) ? 0.02 : 0.019,
  }));
}

const region = { top: 0.41, bottom: 0.47 };
function check(actual, top, bottom) {
  assert.ok(Math.abs(actual.top - top) < 1e-9 && Math.abs(actual.bottom - bottom) < 1e-9, JSON.stringify(actual));
}

test('收紧到区域内文字，允许中间一行空白', () => {
  check(refinePhotoRegion(region, rows([420, 432], [434, 460])), 0.415, 0.465);
});

test('落在空白时取中心最近的文字，可向上纠偏 6% 页高', () => {
  check(refinePhotoRegion({ top: 0.4, bottom: 0.44 }, rows([340, 360], [500, 515])), 0.335, 0.365);
});

test('无文字或只有窗口外文字时保留原坐标', () => {
  assert.deepEqual(refinePhotoRegion(region, []), region);
  assert.deepEqual(refinePhotoRegion(region, rows([290, 319], [581, 595])), region);
});

test('边缘轻微重叠不计入，剩余文字不足原区域六成时回退', () => {
  const area = { top: 0.4, bottom: 0.5 };
  assert.deepEqual(refinePhotoRegion(area, rows([325, 405], [445, 452], [455, 492])), area);
});

test('保留所有有效重叠段', () => {
  check(refinePhotoRegion({ top: 0.43, bottom: 0.50 }, rows([325, 405], [445, 452], [455, 492])), 0.44, 0.497);
});

test('多行条款同时覆盖违约金和协议解除', () => {
  check(refinePhotoRegion({ top: 0.52, bottom: 0.66 }, rows([548, 598], [605, 635])), 0.543, 0.640);
});

test('存在文字时忽略区域内的细分隔线', () => {
  check(refinePhotoRegion({ top: 0.35, bottom: 0.37 }, rows([360, 362], [400, 425])), 0.395, 0.430);
});

test('文字段高于原区域的 1.6 倍时回退', () => {
  assert.deepEqual(refinePhotoRegion(region, rows([369, 531])), region);
});

test('文字段中心偏移超过页高 10% 时回退', () => {
  assert.deepEqual(refinePhotoRegion(region, rows([321, 340])), region);
});

test('首尾文字的留白不得越过页面边界', () => {
  check(refinePhotoRegion({ top: 0, bottom: 0.03 }, rows([0, 24])), 0, 0.029);
  check(refinePhotoRegion({ top: 0.97, bottom: 1 }, rows([976, 1000])), 0.971, 1);
});
