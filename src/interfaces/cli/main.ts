import { stableJson } from '../../domain/json.js';
import fs from 'node:fs';
import path from 'node:path';
import { Store, readInput, writeNew, hash, translateStorageError } from '../../adapters/store.js';
import { Service } from '../../application/service.js';
import { startServer } from '../http/server.js';
import { createBackup, verifyBackup, restoreBackup } from '../../adapters/backup.js';
import { AppError, invariant, type OutboxRecord } from '../../domain/types.js';
import { object } from '../../domain/validation.js';
const HELP = { name: 'electronic-recipes', version: '0.1.0', usage: 'node bin/electronic-recipes.mjs <group> <command> --profile ABSOLUTE_PATH [options]', stdout: 'One versioned JSON envelope. Diagnostics only on stderr.', commands: { 'serve': '--profile PATH [--port 4318] [--open] [--demo]', 'doctor': '--profile PATH', 'capabilities': 'No profile required', 'recipe validate': '--file recipe.json', 'recipe import': '--file recipe.json --key KEY', 'recipe search': '[--query TEXT] [--category TEXT]', 'recipe export': '--id ID [--revision N] [--out NEW_FILE]', 'recipe review': '--id ID --revision N --reviewer PERSON --note TEXT --key KEY', 'inventory import': '--file stock.json --key KEY', 'inventory show': '[--id SNAPSHOT_DIGEST]', 'availability evaluate': '--recipe ID [--batch N] [--snapshot ID]', 'availability set': '--input file.json containing recipeIds', 'project plan': '--recipe ID --performer SUBJECT [--title TEXT] [--batch N] --key KEY', 'project start|pause|resume|cancel': '--id ID --revision N --key KEY', 'project record': '--id ID --revision N --kind note|measurement|issue|step|parts [--text TEXT] [--step ID --state done|failed|skipped] [--input FILE] --key KEY', 'project complete': '--id ID --revision N --outcome success|failed|incomplete --reviewed [--progression-consent] --key KEY', 'project correct': '--id ID --revision N --text NOTE [--progression-consent] --key KEY', 'project layout|disassemble': '--input FILE --key KEY', 'project show|history': '--id ID', 'evidence attach': '--id PROJECT --revision N --file photo.png [--note TEXT] --key KEY', 'outbox list': '[--channel inventory|progression]', 'outbox export|deliver': '--id ID --out NEW_JSON --key KEY; file transfer only, not receiver acknowledgement', 'receipt import': '--file receipt.json --key KEY', 'progression import': '--file projection.json --performer SUBJECT --key KEY', 'progression show': '--performer SUBJECT', 'activity catalog': 'Export candidate activities and skill references', 'backup create': '--out NEW_FILE.erbackup.gz', 'backup verify': '--file backup.erbackup.gz; no profile required', 'backup restore': '--file backup.erbackup.gz --to NEW_ABSOLUTE_PROFILE [--dry-run]; never overwrites', 'demo load': '--confirm --key KEY; empty profile only', 'call': '--operation NAME --input JSON_FILE --key KEY; complete shared service surface' }, options: { '--dry-run': 'Validate and preview mutations without persisting domain changes.', '--key': '8..160 safe-character idempotency key. Retry identical operations with the SAME key.', '--profile': 'Explicit data directory; ER_PROFILE is an alternative. Never stores user data in source by default.' }, exitCodes: { 0: 'success (business availability is in result.status)', 2: 'invalid input or unsafe operation', 3: 'missing prerequisite / unsupported action / review needed', 4: 'revision, hash or idempotency conflict', 5: 'profile busy / environmental I/O failure' }, limitations: ['candidate inventory/progression contracts, not live integration', 'no stock reservation, award issuance, circuit simulation, USB or flashing', 'current-host browser/hardware qualification remains separate'] };
interface Args {
    positionals: string[];
    flags: Record<string, string | boolean>;
}
const BOOLEANS = new Set(['help', 'version', 'open', 'demo', 'dry-run', 'reviewed', 'progression-consent', 'confirm']);
const VALUES = new Set(['profile', 'port', 'file', 'input', 'out', 'to', 'id', 'revision', 'recipe', 'performer', 'title', 'batch', 'snapshot', 'query', 'category', 'key', 'reviewer', 'note', 'kind', 'text', 'step', 'state', 'outcome', 'operation', 'channel']);
function parse(args: string[]): Args { const positionals: string[] = [], flags: Record<string, string | boolean> = {}; for (let j = 0; j < args.length; j++) {
    const arg = args[j]!;
    if (arg === '-h') {
        flags['help'] = true;
        continue;
    }
    if (!arg.startsWith('--')) {
        positionals.push(arg);
        continue;
    }
    const key = arg.slice(2);
    invariant(!Object.hasOwn(flags, key), 'DUPLICATE_OPTION', `Repeated option: --${key}`);
    if (BOOLEANS.has(key))
        flags[key] = true;
    else {
        invariant(VALUES.has(key), 'UNKNOWN_OPTION', `Unknown option: --${key}`);
        const value = args[++j];
        invariant(value !== undefined && !value.startsWith('--'), 'OPTION_VALUE', `--${key} needs a value.`);
        flags[key] = value;
    }
} return { positionals, flags }; }
function envelope(command: string, result: unknown, ok = true) { return { schema: 'electronic-recipes.cli', version: 1, ok, command, ...(ok ? { result } : { error: result }) }; }
function output(command: string, result: unknown) { process.stdout.write(JSON.stringify(envelope(command, result)) + '\n'); }
function binary(file: string, max = 64 * 1024 * 1024): Buffer { const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); try {
    const st = fs.fstatSync(fd);
    invariant(st.isFile() && st.size <= max, 'FILE_LIMIT', 'Input must be a bounded regular file.');
    return fs.readFileSync(fd);
}
finally {
    fs.closeSync(fd);
} }
export async function main(argv: string[]): Promise<void> {
    let store: Store | undefined;
    let command = 'help';
    try {
        const { positionals, flags: f } = parse(argv);
        const str = (k: string) => typeof f[k] === 'string' ? f[k] as string : undefined;
        const num = (k: string) => { const s = str(k); if (s === undefined)
            return undefined; invariant(/^\d+$/.test(s), 'NUMBER_OPTION', `--${k} needs a nonnegative integer.`); return Number(s); };
        const file = str('file'), outfile = str('out');
        command = positionals.join(' ') || 'help';
        if (f['help'] || command === 'help') {
            output('help', HELP);
            return;
        }
        if (f['version']) {
            output('version', { version: '0.1.0' });
            return;
        }
        if (command === 'capabilities') {
            const { CAPABILITIES } = await import('../../application/service.js');
            output(command, { coverage: 'partial', capabilities: CAPABILITIES, executionAuthority: false });
            return;
        }
        if (command === 'backup verify' || command === 'backup restore') {
            invariant(file, 'FILE_REQUIRED', 'Use --file for the backup.');
            const bytes = binary(file);
            if (command === 'backup verify')
                output(command, verifyBackup(bytes).summary);
            else {
                const dest = str('to');
                invariant(dest && path.isAbsolute(dest), 'PROFILE_REQUIRED', 'Use --to with a new absolute profile path.');
                output(command, restoreBackup(bytes, dest, !!f['dry-run']));
            }
            return;
        }
        if (command === 'recipe validate') {
            invariant(file, 'FILE_REQUIRED', 'Use --file for a recipe.');
            const { validateRecipe } = await import('../../domain/validation.js');
            output(command, { valid: true, recipe: validateRecipe(readInput(file).value) });
            return;
        }
        const profile = str('profile') ?? process.env['ER_PROFILE'];
        invariant(profile && path.isAbsolute(profile), 'PROFILE_REQUIRED', 'Set --profile to an explicit absolute data directory.');
        store = new Store(profile);
        const service = new Service(store);
        if (command === 'serve') {
            if (f['demo'])
                service.execute('demo.load', { confirmed: true }, { key: 'explicit-demo-initialization-v1' });
            const host = await startServer(service, { port: num('port'), open: !!f['open'] });
            output(command, { url: host.url, profile: path.basename(profile), pid: process.pid, notice: 'URL fragment is a single-use access code. Keep it private; the browser removes it after authentication.', runtime: 'local-only' });
            const ownedStore = store;
            const close = async () => { await host.close(); ownedStore.close(); };
            process.once('SIGINT', () => { void close().then(() => { process.exitCode = 0; }); });
            process.once('SIGTERM', () => { void close().then(() => { process.exitCode = 0; }); });
            store = undefined;
            return;
        }
        if (command === 'backup create') {
            invariant(outfile, 'OUTPUT_REQUIRED', 'Use --out with a new backup filename.');
            if (f['dry-run']) {
                output(command, { preview: true, out: outfile });
                return;
            }
            const bytes = createBackup(store);
            writeNew(outfile, bytes);
            output(command, { path: path.resolve(outfile), sha256: hash(bytes), bytes: bytes.length, consistent: true });
            return;
        }
        let input: Record<string, unknown> = str('input') ? object(readInput(str('input')!).value) : {};
        const set = (k: string, v: unknown) => { if (v === undefined)
            return; invariant(input[k] === undefined || JSON.stringify(input[k]) === JSON.stringify(v), 'INPUT_CONFLICT', `Conflicting input for ${k}.`); input[k] = v; };
        let op = command.replace(' ', '.');
        if (command === 'call') {
            op = str('operation') ?? '';
            invariant(op, 'OPERATION_REQUIRED', 'Use --operation.');
        }
        else if (command === 'doctor') {
            op = 'doctor';
        }
        else if (command === 'recipe import') {
            invariant(file, 'FILE_REQUIRED', 'Use --file.');
            input = { raw: readInput(file).raw };
        }
        else if (command === 'inventory import') {
            invariant(file, 'FILE_REQUIRED', 'Use --file.');
            input = { raw: readInput(file).raw };
        }
        else if (command === 'recipe search') {
            set('query', str('query'));
            set('category', str('category'));
        }
        else if (command === 'recipe export' || command === 'recipe show') {
            op = command === 'recipe show' ? 'recipe.get' : 'recipe.export';
            set('id', str('id'));
            set('revision', num('revision'));
        }
        else if (command === 'recipe review') {
            set('id', str('id'));
            set('expectedRevision', num('revision'));
            set('reviewer', str('reviewer'));
            set('note', str('note'));
        }
        else if (command === 'inventory show') {
            op = 'inventory.get';
            set('id', str('id'));
        }
        else if (command === 'availability evaluate') {
            set('recipeId', str('recipe'));
            set('batch', num('batch'));
            set('snapshotId', str('snapshot'));
        }
        else if (command === 'project plan') {
            set('recipeId', str('recipe'));
            set('performer', str('performer'));
            set('title', str('title'));
            set('batch', num('batch'));
            set('snapshotId', str('snapshot'));
        }
        else if (command.startsWith('project ')) {
            if (command === 'project show')
                op = 'project.get';
            set('id', str('id'));
            if (!['project show', 'project history'].includes(command))
                set('expectedRevision', num('revision'));
            if (command === 'project record') {
                set('kind', str('kind'));
                set('text', str('text'));
                set('stepId', str('step'));
                set('state', str('state'));
            }
            if (command === 'project complete') {
                set('outcome', str('outcome'));
                set('reviewed', !!f['reviewed']);
                set('progressionConsent', !!f['progression-consent']);
            }
            if (command === 'project correct') {
                set('text', str('text'));
                set('progressionConsent', !!f['progression-consent']);
            }
        }
        else if (command === 'evidence attach') {
            invariant(file, 'FILE_REQUIRED', 'Use --file.');
            set('id', str('id'));
            set('expectedRevision', num('revision'));
            set('base64', binary(file, 8 * 1024 * 1024).toString('base64'));
            set('note', str('note') ?? '');
        }
        else if (command === 'outbox export' || command === 'outbox deliver') {
            op = 'outbox.export';
            set('id', str('id'));
            invariant(outfile, 'OUTPUT_REQUIRED', 'File delivery needs --out; no live receiver endpoint is configured.');
        }
        else if (command === 'outbox show') {
            op = 'outbox.get';
            set('id', str('id'));
        }
        else if (command === 'receipt import') {
            invariant(file, 'FILE_REQUIRED', 'Use --file.');
            input = { receipt: readInput(file).value };
        }
        else if (command === 'progression import') {
            invariant(file, 'FILE_REQUIRED', 'Use --file.');
            input = { projection: readInput(file).value, subject: str('performer') };
        }
        else if (command === 'progression show') {
            op = 'progression.get';
            set('subject', str('performer'));
        }
        else if (command === 'activity catalog') {
            op = 'activity.catalog';
        }
        else if (command === 'demo load') {
            set('confirmed', !!f['confirm']);
        }
        if (op === 'outbox.export' && !f['dry-run']) {
            invariant(typeof str('key') === 'string' && /^[A-Za-z0-9._:/-]{8,160}$/.test(str('key')!), 'IDEMPOTENCY_REQUIRED', 'File export requires --key before any output is written.');
            const previous = store.db.prepare('SELECT request_hash FROM idempotency WHERE key=?').get(str('key')!);
            invariant(!previous || previous['request_hash'] === hash(stableJson({ operation: op, input })), 'IDEMPOTENCY_CONFLICT', 'That key belongs to a different request; no output was written.', 4);
            const row = service.execute('outbox.get', { id: input['id'] }) as OutboxRecord;
            const bytes = JSON.stringify(service.exportEnvelope(row), null, 2) + '\n';
            if (fs.existsSync(outfile!))
                invariant(binary(outfile!, 2 * 1024 * 1024).equals(Buffer.from(bytes)), 'OUTPUT_EXISTS', 'Output exists with different bytes. No overwrite performed.', 4);
            else
                writeNew(outfile!, bytes);
        }
        const result = service.execute(op, input, { key: str('key'), dryRun: !!f['dry-run'] });
        if (outfile && op !== 'outbox.export' && !f['dry-run']) {
            const bytes = JSON.stringify(result, null, 2) + '\n';
            writeNew(outfile, bytes);
            output(command, { path: path.resolve(outfile), sha256: hash(bytes), bytes: Buffer.byteLength(bytes) });
        }
        else
            output(command, command === 'outbox list' && str('channel') ? (result as OutboxRecord[]).filter(o => o.channel === str('channel')) : result);
    }
    catch (error) {
        let e = error;
        try {
            translateStorageError(error);
        }
        catch (translated) {
            e = translated;
        }
        const app = e instanceof AppError ? e : new AppError('IO_ERROR', 'Local I/O failed. Check the selected file/profile, permissions and whether an output already exists.', 5);
        process.stderr.write(`${app.code}: ${app.message}\n`);
        process.stdout.write(JSON.stringify(envelope(command, { code: app.code, message: app.message, details: app.details ?? null }, false)) + '\n');
        process.exitCode = app.exitCode;
    }
    finally {
        store?.close();
    }
}
