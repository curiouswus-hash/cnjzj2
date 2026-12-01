import { copyFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const publicDirectory = new URL('../public/', import.meta.url);
// PDF.js 3.11.174 ships a classic worker with a .js extension.
const workerSource = require.resolve('pdfjs-dist/build/pdf.worker.min.js');

await mkdir(publicDirectory, { recursive: true });
await copyFile(workerSource, new URL('pdf.worker.min.js', publicDirectory));
