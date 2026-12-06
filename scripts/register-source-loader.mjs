import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

// Run Next route handlers in Node without starting an HTTP server.
export function registerSourceLoader() {
  const sourceRoot = new URL('../src/', import.meta.url);
  const requirePackage = createRequire(import.meta.url);
  const serverOnly = pathToFileURL(requirePackage.resolve('next/dist/compiled/server-only/empty.js'));

  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL?.startsWith(sourceRoot.href)) return nextResolve(specifier, context);
      if (specifier === 'server-only') return nextResolve(serverOnly.href, context);

      let target;
      if (specifier.startsWith('@/')) target = new URL(specifier.slice(2), sourceRoot);
      else if (specifier.startsWith('.')) target = new URL(specifier, context.parentURL);
      else return nextResolve(specifier, context);
      if (!extname(target.pathname)) target.pathname += '.ts';
      return nextResolve(target.href, context);
    },
    load(url, context, nextLoad) {
      if (!url.startsWith(sourceRoot.href)) return nextLoad(url, context);
      if (url.endsWith('.json')) {
        const data = JSON.parse(readFileSync(new URL(url), 'utf8'));
        return { format: 'module', source: `export default ${JSON.stringify(data)}`, shortCircuit: true };
      }
      if (!url.endsWith('.ts')) return nextLoad(url, context);

      const path = fileURLToPath(url);
      const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
        fileName: path,
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    },
  });
}
