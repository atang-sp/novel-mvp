const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
module.exports = function loadTS(relative, mocks = {}, modules = new Map()) {
  const filename = path.resolve(root, relative);
  if (modules.has(filename)) return modules.get(filename).exports;
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const requireFromFile = createRequire(filename);
  const module = { exports: {} };
  modules.set(filename, module);
  new Function('module', 'exports', 'require', source)(module, module.exports, name => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith('@/')) return loadTS('src/' + name.slice(2) + '.ts', mocks, modules);
    if (name.startsWith('.') && fs.existsSync(path.resolve(path.dirname(filename), name + '.ts'))) {
      return loadTS(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')), mocks, modules);
    }
    return requireFromFile(name);
  });
  return module.exports;
};
