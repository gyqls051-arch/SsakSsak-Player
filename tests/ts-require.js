const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function resolveFile(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  throw new Error(`Cannot resolve ${spec} from ${fromFile}`);
}

function loadTs(entry, mocks = {}) {
  const cache = new Map();
  const load = (file) => {
    const resolved = path.normalize(file);
    if (cache.has(resolved)) return cache.get(resolved).exports;
    if (resolved.endsWith('.json')) {
      const module = { exports: JSON.parse(fs.readFileSync(resolved, 'utf8')) };
      cache.set(resolved, module);
      return module.exports;
    }
    const source = fs.readFileSync(resolved, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    const module = { exports: {} };
    cache.set(resolved, module);
    const localRequire = (spec) => {
      if (Object.prototype.hasOwnProperty.call(mocks, spec)) return mocks[spec];
      if (spec.startsWith('.')) return load(resolveFile(resolved, spec));
      return require(spec);
    };
    new Function('module', 'exports', 'require', outputText)(module, module.exports, localRequire);
    return module.exports;
  };
  return load(path.resolve(entry));
}

module.exports = { loadTs };
