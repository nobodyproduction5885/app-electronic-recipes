/** Offline source/compiled-byte and architectural-boundary checks. Never installs tools. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = value => createHash('sha256').update(value).digest('hex');
export function filesUnder(root) {
  if (!fs.existsSync(root)) return [];
  const entries = [];
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    const name = path.join(root, item.name);
    if (item.isSymbolicLink()) throw new Error(`Unexpected symlink: ${path.relative(ROOT, name)}`);
    if (item.isDirectory()) entries.push(...filesUnder(name));
    else if (item.isFile()) entries.push(name);
  }
  return entries.sort();
}
export function runtimeIdentity() {
  const folders = ['src', 'dist', 'web', 'bin', 'fixtures', 'schemas', 'scripts', 'tests'];
  const extras = ['package.json', 'package-lock.json', 'tsconfig.json', 'REPO-CAPABILITIES.json', '.nobodyworld/RESOURCE-DECISIONS.json'];
  const files = [...folders.flatMap(dir => filesUnder(path.join(ROOT, dir))), ...extras.map(file => path.join(ROOT, file))]
    .sort().map(file => ({ path: path.relative(ROOT, file).replaceAll('\\', '/'), bytes: fs.statSync(file).size, sha256: hash(fs.readFileSync(file)) }));
  return { format: 'electronic-recipes.qualification-inputs', version: 1,
    scope: 'Executable source, compiled files, web assets, CLI, fixtures, schemas, checks and dependency/resource manifests. Documentation, reports and archive inventory are outside this nonrecursive input digest.',
    algorithm: 'sha256(JSON.stringify(sorted files array))', sha256: hash(JSON.stringify(files)), files };
}
export function checkSource() {
  const configPath = path.join(ROOT, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, ROOT);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const problems = ts.getPreEmitDiagnostics(program);
  if (problems.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(problems, {
    getCanonicalFileName: f => f, getCurrentDirectory: () => ROOT, getNewLine: () => '\n'
  }));
  const emitted = new Map();
  const result = program.emit(undefined, (file, text) => emitted.set(path.resolve(file), Buffer.from(text)));
  if (result.emitSkipped) throw new Error('Compiler skipped emit.');
  const actual = filesUnder(path.join(ROOT, 'dist'));
  if (actual.length !== emitted.size) throw new Error('Compiled file inventory differs from a fresh in-memory source compilation.');
  for (const [file, bytes] of emitted) {
    if (!fs.existsSync(file) || !fs.readFileSync(file).equals(bytes)) throw new Error(`Stale compiled bytes: ${path.relative(ROOT, file)}`);
  }
  const violations = [];
  for (const file of parsed.fileNames) {
    const source = program.getSourceFile(file);
    const relative = path.relative(ROOT, file).replaceAll('\\', '/');
    const visit = node => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        if (!specifier.startsWith('.') && !specifier.startsWith('node:')) violations.push(`${relative}: unadmitted runtime package ${specifier}`);
        const resolved = path.resolve(path.dirname(file), specifier).replaceAll('\\', '/');
        const domainRoot = path.join(ROOT, 'src/domain').replaceAll('\\', '/') + '/';
        if (relative.startsWith('src/domain/') && !resolved.startsWith(domainRoot)) violations.push(`${relative}: domain depends on non-domain ${specifier}`);
        if (relative.startsWith('src/policies/') && !resolved.startsWith(domainRoot)) violations.push(`${relative}: policy depends on infrastructure ${specifier}`);
        if (relative.startsWith('src/interfaces/web/') && specifier.startsWith('node:')) violations.push(`${relative}: browser imports Node ${specifier}`);
      }
      if ((ts.isCallExpression(node) || ts.isNewExpression(node)) && ts.isIdentifier(node.expression) && ['eval', 'Function'].includes(node.expression.text)) violations.push(`${relative}: dynamic code evaluation`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  if (violations.length) throw new Error(violations.join('\n'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (Object.keys(manifest.dependencies ?? {}).length) throw new Error('Offline runtime unexpectedly has third-party dependencies.');
  const caps = JSON.parse(fs.readFileSync(path.join(ROOT, 'REPO-CAPABILITIES.json'), 'utf8'));
  if (caps.format !== 'nobodyworld-repo-capabilities-v1' || caps.coverage !== 'partial' || new Set(caps.capabilities.map(c => c.id)).size !== caps.capabilities.length) throw new Error('Invalid local capability declaration.');
  if (caps.capabilities.some(c => !c.evidence?.length || c.maturity === 'planned')) throw new Error('Unevidenced or planned capability in current declaration.');
  return { status: 'PASS', compiler: ts.version, sourceFiles: parsed.fileNames.length, compiledFiles: emitted.size,
    checks: ['Fresh in-memory compilation matches every delivered compiled byte', 'Neutral domain imports stay domain-only', 'Electronics policies import neutral domain only', 'Browser code does not import Node built-ins', 'No eval/Function source calls', 'No third-party runtime imports', 'Bounded local capability declaration consistency'],
    limits: 'Import/AST inspection is not a security audit or independent org-schema adoption.', identity: runtimeIdentity() };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const report = checkSource(); console.log(JSON.stringify(report)); }
  catch (error) { console.error(String(error)); process.exitCode = 1; }
}
