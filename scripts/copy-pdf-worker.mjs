import { copyFile, cp, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const pdfjsDirectory = dirname(require.resolve('pdfjs-dist/package.json'));
const publicDirectory = new URL('../public/', import.meta.url);
// PDF.js 3.11.174 ships a classic worker with a .js extension.
const workerSource = join(pdfjsDirectory, 'build', 'pdf.worker.min.js');

await mkdir(publicDirectory, { recursive: true });
await Promise.all([
  copyFile(workerSource, new URL('pdf.worker.min.js', publicDirectory)),
  cp(join(pdfjsDirectory, 'cmaps'), new URL('cmaps/', publicDirectory), { recursive: true }),
  cp(join(pdfjsDirectory, 'standard_fonts'), new URL('standard_fonts/', publicDirectory), { recursive: true }),
]);
