/** App-owned offline qualification; never installs tools, launches devices or claims browser acceptance. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let out;
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--out' || !path.isAbsolute(args[1]))) {
  console.error('Usage: node scripts/checkpoint.mjs [--out ABSOLUTE_NEW_DIRECTORY]'); process.exit(2);
}
try {
  if (args.length) {
    out = path.resolve(args[1]);
    const rel = path.relative(root, out);
    if (rel === '' || (!rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))) throw new Error('Evidence must be outside the source checkout.');
    if (fs.existsSync(out)) throw new Error('Evidence destination already exists; choose a new directory.');
    let parent = path.dirname(out);
    if (!fs.existsSync(parent)) throw new Error('Evidence parent must already exist.');
    while (true) { if (fs.lstatSync(parent).isSymbolicLink()) throw new Error('Evidence path contains a symlink.'); const next = path.dirname(parent); if (next === parent) break; parent = next; }
    fs.mkdirSync(out, { mode: 0o700 });
  } else out = fs.mkdtempSync(path.join(os.tmpdir(), 'electronic-recipes-checkpoint-'));
  const report = { format: 'electronic-recipes.qualification', version: 1, startedAt: new Date().toISOString(),
    status: 'FAIL', environment: { node: process.version, platform: process.platform, arch: process.arch }, checks: [],
    productionBrowser: 'NOT_RUN', windowsEdge: 'NOT_RUN', hardware: 'NOT_RUN', liveIntegration: 'NOT_RUN', builder: 'NOT_USED' };
  const run = (scriptArgs, log) => {
    const r = spawnSync(process.execPath, scriptArgs, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 120_000 });
    fs.writeFileSync(path.join(out, log), (r.stdout ?? '') + (r.stderr ?? ''));
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`${log}: process exited ${r.status}. Original evidence retained.`);
    return r.stdout ?? '';
  };
  try {
    run(['scripts/build.mjs'], 'build.log');
    report.checks.push({ id: 'source-compile', status: 'PASS', evidence: 'build.log' });
    const source = JSON.parse(run(['scripts/check-source.mjs'], 'source-consistency.json'));
    report.checks.push({ id: 'compiled-source-and-import-boundaries', status: source.status, evidence: 'source-consistency.json', sourceFiles: source.sourceFiles, compiledFiles: source.compiledFiles });
    report.inputSha256 = source.identity.sha256;
    fs.writeFileSync(path.join(out, 'qualification-inputs.json'), JSON.stringify(source.identity, null, 2) + '\n');
    const tests = fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.test.mjs')).sort().map(f => 'tests/' + f);
    const tap = run(['--test', ...tests], 'tests.tap');
    const count = name => Number(tap.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? NaN);
    report.tests = { total: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped'), cancelled: count('cancelled'), todo: count('todo') };
    if (!(report.tests.total > 0) || report.tests.passed !== report.tests.total || report.tests.failed !== 0 || report.tests.skipped !== 0 || report.tests.cancelled !== 0 || report.tests.todo !== 0) throw new Error('A complete, nonempty passing test run is required.');
    report.checks.push({ id: 'domain-storage-cli-http', status: 'PASS', evidence: 'tests.tap', ...report.tests });
    // Recalculate after execution; tests must not rewrite qualification inputs.
    const after = JSON.parse(run(['scripts/check-source.mjs'], 'source-after-tests.json'));
    if (after.identity.sha256 !== source.identity.sha256) throw new Error('Source inputs changed during qualification.');
    report.checks.push({ id: 'source-preserved', status: 'PASS' });
    report.status = 'PASS';
  } catch (error) { report.reason = String(error); process.exitCode = 1; }
  report.finishedAt = new Date().toISOString();
  report.logSha256 = Object.fromEntries(fs.readdirSync(out).filter(f => fs.statSync(path.join(out, f)).isFile()).map(f => [f, createHash('sha256').update(fs.readFileSync(path.join(out, f))).digest('hex')]));
  fs.writeFileSync(path.join(out, 'qualification.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, tests: report.tests, inputSha256: report.inputSha256, evidenceDirectory: out, reason: report.reason }));
} catch (error) { console.error(String(error)); process.exitCode = 2; }
