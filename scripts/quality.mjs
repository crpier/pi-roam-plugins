// Run from anywhere. No install, apply, network fetch or change to a Pi.
import { spawn } from 'node:child_process';
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { delimiter, dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const require = createRequire(import.meta.url);
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const ignored = ['**/node_modules/**', '**/.git/**', '**/build/**', '**/dist/**', '**/.venv/**'];
const files = pattern => globSync(pattern, {exclude: ignored}).sort();
const plugins = files('**/plugin.json').map(dirname);
if (!plugins.length) throw Error('No plugins found');

// Use the same TypeScript for AST inspection and tsc, including a global installation.
function compiler() {
  try { return require.resolve('typescript'); } catch {
    for (const dir of process.env.PATH.split(delimiter)) {
      const cmd = join(dir, 'tsc');
      if (!existsSync(cmd)) continue;
      const lib = resolve(dirname(realpathSync(cmd)), '../lib/typescript.js');
      if (existsSync(lib)) return lib;
    }
    throw Error('Install TypeScript 6 (including the compiler API)');
  }
}
const lib = compiler();
const ts = require(lib);
let failures = 0;
function fail(text) { failures++; console.error(`FAIL ${text}`); }
const claimed = new Map();
function claim(kind, id, where) {
  const key = `${kind} ${id}`;
  if (claimed.has(key)) fail(`${key}: ${where} conflicts with ${claimed.get(key)}`);
  else claimed.set(key, where);
}

// Roam requires *running* services, not type imports, schemas or passive contributions.
// Keep this list narrow and extend it when a plugin consumes another service.
const services = new Map(Object.entries({
  SessionHarness: 'pi.harness', HarnessSettings: 'pi.harness', SessionSettings: 'pi.harness',
  SessionControl: 'pi.sessions', AgentConversation: 'pi.sessions', RailRowView: 'pi.coding',
  WidgetView: 'pi.html-widgets', Secrets: 'pi.secrets',
}));
const shared = new Set(['react', 'react-dom', '@base-ui/react', '@earendil-works/elanor-react', '@earendil-works/pi-roam']);
function inspect(file, needed, pkg) {
  const src = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  const names = new Map();
  const loc = node => `${file}:${src.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  for (const item of src.statements) {
    if (!ts.isImportDeclaration(item) || item.importClause?.isTypeOnly) continue;
    const mod = item.moduleSpecifier.text;
    if (!mod.startsWith('@earendil-works/pi-roam/v1/')) {
      const dep = mod.split('/').slice(0, mod.startsWith('@') ? 2 : 1).join('/');
      if (!mod.startsWith('.') && !isBuiltin(mod) && !shared.has(dep) && dep !== pkg.name &&
          !pkg.dependencies?.[dep] && !pkg.peerDependencies?.[dep]) fail(`${loc(item)}: undeclared package ${dep}`);
      continue;
    }
    const bindings = item.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const spec of bindings.elements) {
      if (spec.isTypeOnly) continue;
      const symbol = (spec.propertyName ?? spec.name).text;
      names.set(spec.name.text, symbol);
      if (services.has(symbol)) needed.set(services.get(symbol), `${symbol} at ${loc(spec)}`);
    }
  }
  function visit(node) {
    if (ts.isCallExpression(node) && (names.get(node.expression.getText()) ?? node.expression.getText()) === 'componentOf') {
      const [slot, , options] = node.arguments;
      if (options && ts.isObjectLiteralExpression(options) && options.properties.some(p =>
        p.name?.getText() === 'replaces' && p.initializer?.kind === ts.SyntaxKind.TrueKeyword)) {
        claim('replacement', names.get(slot.getText()) ?? slot.getText(), loc(node));
      }
    }
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'keys' && ts.isArrayLiteralExpression(node.initializer)) {
      for (const key of node.initializer.elements) {
        const register = text => claim('shortcut', text.toLowerCase().split('+').map(s => s.trim()).sort().join('+'), loc(key));
        if (ts.isStringLiteralLike(key)) register(key.text);
        else if (ts.isTemplateExpression(key) && key.templateSpans.length === 1 && /^i\s*\+\s*1$/.test(key.templateSpans[0].expression.getText())) {
          // Threads creates its numbered commands with Array.from({length: N}, (_, i) => ...).
          const count = ts.findAncestor(key, n => ts.isCallExpression(n) && n.expression.getText() === 'Array.from')
            ?.arguments[0]?.getText().match(/length:\s*(\d+)/)?.[1];
          if (!count) fail(`Unresolved shortcut range at ${loc(key)}`);
          for (let i = 1; i <= Number(count); i++) register(key.head.text + i + key.templateSpans[0].literal.text);
        } else fail(`Unresolved shortcut at ${loc(key)}`);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(src);
}

const known = new Set();
const sdk = dirname(require.resolve('@earendil-works/pi-roam/tsconfig.plugin.json'));
for (const path of globSync('../plugins/*/plugin.json', {cwd: sdk})) known.add(json(resolve(sdk, path)).name);
const requires = new Map();
const jobs = [
  ['.', 'python3', '-B', 'youtube/test_video_index.py'],
  ['.', process.execPath, 'scripts/provider-sdk.mjs'],
  ['.', process.execPath, '--test', 'provider-sdk/provider.test.mjs', 'provider-sdk/review.test.mjs', 'provider-sdk/integrations.test.mjs'],
];
for (const dir of plugins) {
  jobs.push([dir, 'pi-roam', 'plugin', 'check', '.'], [dir, process.execPath, join(dirname(lib), 'tsc.js'), '--noEmit', '-p', '.']);
  try {
    const manifest = json(`${dir}/plugin.json`);
    claim('plugin', manifest.name, dir);
    known.add(manifest.name);
    const deps = new Set(manifest.requires ?? []);
    requires.set(dir, deps);
    const pkg = json(`${dir}/package.json`);
    if (!manifest.title?.trim() || !manifest.description?.trim()) fail(`${dir}: missing title or description`);
    if (!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(manifest.version) || pkg.version !== manifest.version) {
      fail(`${dir}: align plugin.json and package.json versions (major.minor.patch)`);
    }
    const needed = new Map();
    for (const file of files(`${dir}/**/*.{ts,tsx}`)) {
      if (!/\/(tests?|__tests__)\/|\.(test|spec|d)\.tsx?$/.test(file)) inspect(file, needed, pkg);
    }
    for (const [id, why] of needed) if (!deps.has(id)) fail(`${dir}: missing requires ${id} (${why})`);
    const scripts = pkg.scripts ?? {};
    const suites = Object.keys(scripts).filter(k => k === 'test' || k.startsWith('test:'));
    for (const key of suites) jobs.push([dir, 'npm', 'run', key]);
    if (!suites.length && files(`${dir}/**/*.test.{ts,tsx,js,mjs}`).length) fail(`${dir}: tests but no test script`);
  } catch (error) { fail(`${dir}: ${error.message}`); }
}
for (const [dir, deps] of requires) for (const dep of deps) {
  if (!known.has(dep)) fail(`${dir}: unknown requirement ${dep}`);
}
for (const doc of files('**/README.md')) {
  for (const [, ref] of read(doc).matchAll(/\[[^\]\n]*\]\(<?([^\s)>]+)/g)) {
    if (/^(?:[\w+.-]+:|#|\/\/)/.test(ref)) continue;
    try {
      const path = decodeURIComponent(ref.split(/[?#]/)[0]);
      if (!existsSync(resolve(dirname(doc), path))) fail(`${doc}: broken link ${ref}`);
    } catch { fail(`${doc}: invalid link ${ref}`); }
  }
}

async function run([cwd, cmd, ...args]) {
  const label = `${cwd}: ${cmd === process.execPath && args[0] === join(dirname(lib), 'tsc.js') ? 'tsc' : [cmd, ...args].join(' ')}`;
  const env = {...process.env};
  if (cmd === 'npm' && args[1] === 'test:page') {
    const hook = new URL('./page-deps.mjs', import.meta.url);
    env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --import=${hook.href}`.trim();
  }
  const child = spawn(cmd, args, {cwd, env, stdio: ['ignore', 'pipe', 'pipe']});
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
  child.on('error', error => { output += error.message; });
  const code = await new Promise(done => child.on('close', done));
  if (code !== 0) fail(`${label}\n${output.trim().slice(-4000)}`);
  else if (output.includes('warning ')) console.warn(label, output.trim());
}
console.log(`Checking ${plugins.length} plugins; ${jobs.length} manifest, compiler and test commands`);
await Promise.all(Array.from({length: 3}, async () => { while (jobs.length) await run(jobs.shift()); }));
console.log(`${failures} failure(s)`);
process.exitCode = failures ? 1 : 0;
