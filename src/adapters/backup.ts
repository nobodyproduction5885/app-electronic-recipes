import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { Store, TABLES, hash, type TableName } from './store.js';
import { parseJson, stableJson } from '../domain/json.js';
import { object, closed, text, id, integer, array, timestamp, choice, quantity, validateRecipe, validateSnapshot, validateDiagram, validateProgress, validateReceipt } from '../domain/validation.js';
import { invariant, type Project, type Evidence, type OutboxRecord, type Recipe, type Snapshot } from '../domain/types.js';
import { sanitizeImage } from './media.js';
const LIMIT = 64 * 1024 * 1024;
type Row = Record<string, string | number | null>;
interface Bundle {
    format: 'electronic-recipes.backup';
    version: 1;
    createdAt: string;
    schemaVersion: 1;
    tables: Record<TableName, Row[]>;
    media: Record<string, string>;
}
const COLUMNS: Record<TableName, string[]> = { meta: ['key', 'value'], recipes: ['id', 'revision', 'body', 'hash', 'created_at'], snapshots: ['id', 'producer', 'revision', 'body', 'raw', 'created_at'], projects: ['id', 'revision', 'body'], events: ['id', 'project_id', 'revision', 'kind', 'body', 'at'], evaluations: ['id', 'body', 'created_at'], evidence: ['id', 'project_id', 'body'], outbox: ['id', 'project_id', 'channel', 'body'], progress: ['subject', 'revision', 'body', 'imported_at'], receipts: ['id', 'body'], idempotency: ['key', 'request_hash', 'response', 'created_at'] };
function projectShape(value: unknown): Project {
    const p = object(value);
    closed(p, ['id', 'revision', 'title', 'performer', 'state', 'recipe', 'snapshot', 'snapshotId', 'evaluation', 'createdAt', 'updatedAt', 'stepResults', 'notes', 'actualParts', 'evidenceIds', 'outcome', 'diagram']);
    id(p.id);
    id(p.performer);
    integer(p.revision, 'revision', 1);
    text(p.title, 'title', 160);
    choice(p.state, ['planned', 'active', 'paused', 'completed', 'cancelled', 'disassembled'], 'state');
    choice(p.outcome, ['not-tested', 'success', 'failed', 'incomplete'], 'outcome');
    timestamp(p.createdAt, 'createdAt');
    timestamp(p.updatedAt, 'updatedAt');
    const recipe = validateRecipe(p.recipe);
    if (p.snapshot !== null)
        validateSnapshot(p.snapshot);
    if (p.snapshotId !== null)
        id(p.snapshotId);
    validateDiagram(p.diagram);
    const evaluation = object(p.evaluation);
    invariant(evaluation.format === 'electronic-recipes.evaluation' && evaluation.version === 1 && evaluation.recipeId === recipe.id && evaluation.recipeRevision === recipe.revision, 'BACKUP_INVALID', 'Project evaluation reference differs.');
    choice(evaluation.status, ['SUFFICIENT', 'MISSING', 'UNKNOWN', 'INCOMPATIBLE'], 'evaluation status');
    array(evaluation.allocations, 'allocations', 500);
    array(evaluation.requirements, 'requirements', 40);
    array(evaluation.warnings, 'warnings', 50);
    integer(evaluation.batch, 'batch', 1, 1000);
    const stepResults = object(p.stepResults);
    for (const [key, value] of Object.entries(stepResults)) {
        invariant(recipe.steps.some(s => s.id === key), 'BACKUP_INVALID', 'Unknown step result.');
        const s = object(value);
        closed(s, ['state', 'note', 'at']);
        choice(s.state, ['done', 'failed', 'skipped'], 'step state');
        text(s.note, 'step note', 4000, true);
        timestamp(s.at, 'step timestamp');
    }
    for (const v of array(p.notes, 'notes', 10000)) {
        const n = object(v);
        closed(n, ['id', 'text', 'at', 'kind']);
        id(n.id);
        text(n.text, 'note', 4000);
        timestamp(n.at, 'note timestamp');
        choice(n.kind, ['note', 'measurement', 'issue', 'correction'], 'note kind');
    }
    for (const v of array(p.actualParts, 'actualParts', 100)) {
        const a = object(v);
        closed(a, ['itemId', 'quantity', 'disposition']);
        id(a.itemId);
        quantity(a.quantity, 'actual quantity', true);
        choice(a.disposition, ['used', 'installed', 'returned', 'lost'], 'disposition');
    }
    array(p.evidenceIds, 'evidenceIds', 10000).forEach(v => id(v));
    return p as unknown as Project;
}
export function createBackup(store: Store): Buffer {
    const tables = store.transaction(() => Object.fromEntries(TABLES.map(t => [t, store.db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()])) as Record<TableName, Row[]>);
    const media: Record<string, string> = {};
    let total = 0;
    for (const row of tables.evidence) {
        const ev = JSON.parse(String(row.body)) as Evidence;
        if (media[ev.sha256])
            continue;
        const b = store.readMedia(ev.sha256);
        total += b.length;
        invariant(total <= 40 * 1024 * 1024, 'BACKUP_LIMIT', 'This portable backup is limited to 40 MiB of evidence. Export or split large evidence separately.');
        media[ev.sha256] = b.toString('base64');
    }
    const bundle: Bundle = { format: 'electronic-recipes.backup', version: 1, createdAt: new Date().toISOString(), schemaVersion: 1, tables, media };
    const data = JSON.stringify(bundle);
    invariant(Buffer.byteLength(data) <= LIMIT, 'BACKUP_LIMIT', 'Portable backup exceeds 64 MiB.');
    const envelope = JSON.stringify({ format: 'electronic-recipes.backup-envelope', version: 1, sha256: hash(data), payload: data });
    invariant(Buffer.byteLength(envelope) <= LIMIT, 'BACKUP_LIMIT', 'Backup envelope exceeds 64 MiB.');
    return gzipSync(envelope, { level: 6 });
}
export function verifyBackup(bytes: Buffer): {
    bundle: Bundle;
    summary: Record<string, unknown>;
} {
    invariant(bytes.length <= LIMIT, 'BACKUP_LIMIT', 'Backup input exceeds 64 MiB.');
    let raw: Buffer;
    try {
        raw = gunzipSync(bytes, { maxOutputLength: LIMIT });
    }
    catch {
        invariant(false, 'BACKUP_INVALID', 'Backup is corrupt or exceeds the decompression limit.');
    }
    const env = object(parseJson(raw!.toString('utf8'), LIMIT), 'backup envelope');
    closed(env, ['format', 'version', 'sha256', 'payload']);
    invariant(env.format === 'electronic-recipes.backup-envelope' && env.version === 1, 'UNSUPPORTED_VERSION', 'Expected electronic-recipes backup envelope v1.');
    const payload = text(env.payload, 'payload', LIMIT);
    invariant(hash(payload) === env.sha256, 'BACKUP_HASH', 'Backup digest mismatch.', 4);
    const b = object(parseJson(payload, LIMIT), 'backup');
    closed(b, ['format', 'version', 'createdAt', 'schemaVersion', 'tables', 'media']);
    invariant(b.format === 'electronic-recipes.backup' && b.version === 1 && b.schemaVersion === 1, 'UNSUPPORTED_VERSION', 'Unsupported backup or database version.');
    timestamp(b.createdAt, 'backup createdAt');
    const tables = object(b.tables, 'tables');
    closed(tables, [...TABLES]);
    const recipes = new Map<string, Recipe>();
    const snapshots = new Map<string, Snapshot>();
    const projects = new Map<string, Project>();
    const evidence = new Map<string, Evidence>();
    const events = new Map<string, Record<string, unknown>>();
    const outboxes = new Map<string, OutboxRecord>();
    for (const name of TABLES) {
        for (const rowValue of array(tables[name], `table ${name}`, 30000)) {
            const row = object(rowValue);
            closed(row, COLUMNS[name], name);
            invariant(Object.keys(row).length === COLUMNS[name].length, 'BACKUP_INVALID', 'Backup row fields differ from the supported schema.');
            for (const v of Object.values(row))
                invariant(v === null || typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v)), 'BACKUP_INVALID', 'Unexpected database cell type.');
            const value = row.body !== undefined ? parseJson(String(row.body)) : null;
            if (name === 'meta')
                invariant(['currentSnapshot', 'demo'].includes(String(row.key)), 'BACKUP_INVALID', 'Unsupported profile metadata.');
            if (name === 'recipes') {
                const r = validateRecipe(value);
                invariant(r.id === row.id && r.revision === row.revision && hash(stableJson(r)) === row.hash, 'BACKUP_INVALID', 'Recipe identity/hash mismatch.');
                recipes.set(`${r.id}:${r.revision}`, r);
            }
            if (name === 'snapshots') {
                const s = validateSnapshot(value);
                invariant(hash(String(row.raw)) === row.id && stableJson(validateSnapshot(parseJson(String(row.raw)))) === stableJson(s) && s.producer.id === row.producer && s.producer.revision === row.revision, 'BACKUP_INVALID', 'Snapshot identity mismatch.');
                snapshots.set(String(row.id), s);
            }
            if (name === 'projects') {
                const p = projectShape(value);
                invariant(p.id === row.id && p.revision === row.revision, 'BACKUP_INVALID', 'Project identity mismatch.');
                projects.set(p.id, p);
            }
            if (name === 'events') {
                const e = object(value);
                closed(e, ['id', 'projectId', 'revision', 'kind', 'at', 'details', 'after']);
                const p = projectShape(e.after);
                invariant(e.id === row.id && e.projectId === row.project_id && e.revision === row.revision && p.id === e.projectId && p.revision === e.revision, 'BACKUP_INVALID', 'Event identity mismatch.');
                events.set(String(e.id), e);
            }
            if (name === 'evidence') {
                const e = object(value);
                closed(e, ['id', 'projectId', 'sha256', 'mediaType', 'bytes', 'width', 'height', 'note', 'createdAt', 'metadataStripped']);
                invariant(e.id === row.id && e.projectId === row.project_id && typeof e.sha256 === 'string' && /^[a-f0-9]{64}$/.test(e.sha256), 'BACKUP_INVALID', 'Invalid evidence identity.');
                choice(e.mediaType, ['image/png', 'image/jpeg'], 'evidence type');
                integer(e.bytes, 'bytes', 1, 8 * 1024 * 1024);
                integer(e.width, 'width', 1, 24000000);
                integer(e.height, 'height', 1, 24000000);
                text(e.note, 'evidence note', 2000, true);
                timestamp(e.createdAt, 'evidence createdAt');
                evidence.set(String(e.id), e as unknown as Evidence);
            }
            if (name === 'outbox') {
                const o = object(value);
                closed(o, ['id', 'channel', 'projectId', 'subject', 'sourceEventId', 'sourceRevision', 'payload', 'payloadHash', 'status', 'exportedAt', 'receipt', 'createdAt']);
                invariant(o.id === row.id && o.projectId === row.project_id && o.channel === row.channel && hash(stableJson(o.payload)) === o.payloadHash, 'BACKUP_INVALID', 'Outbox identity or payload changed.');
                choice(o.channel, ['inventory', 'progression'], 'channel');
                choice(o.status, ['pending', 'exported', 'acknowledged', 'rejected'], 'status');
                id(o.subject);
                integer(o.sourceRevision, 'source revision', 1);
                timestamp(o.createdAt, 'createdAt');
                if (o.exportedAt !== null)
                    timestamp(o.exportedAt, 'exportedAt');
                if (o.receipt !== null)
                    validateReceipt(o.receipt);
                outboxes.set(String(o.id), o as unknown as OutboxRecord);
            }
            if (name === 'progress') {
                const p = validateProgress(value);
                invariant(p.subject === row.subject && p.revision === row.revision, 'BACKUP_INVALID', 'Progression identity mismatch.');
            }
            if (name === 'receipts') {
                const r = validateReceipt(value);
                invariant(r.id === row.id, 'BACKUP_INVALID', 'Receipt identity mismatch.');
            }
            if (name === 'evaluations') {
                const e = object(value);
                invariant(e.format === 'electronic-recipes.evaluation' && e.version === 1, 'BACKUP_INVALID', 'Invalid evaluation receipt.');
            }
            if (name === 'idempotency') {
                text(row.key, 'idempotency key', 160);
                invariant(typeof row.request_hash === 'string' && /^[a-f0-9]{64}$/.test(row.request_hash), 'BACKUP_INVALID', 'Invalid idempotency digest.');
                parseJson(String(row.response));
            }
        }
    }
    for (const p of projects.values()) {
        invariant(recipes.has(`${p.recipe.id}:${p.recipe.revision}`) && stableJson(recipes.get(`${p.recipe.id}:${p.recipe.revision}`)) === stableJson(p.recipe), 'BACKUP_INVALID', 'Project recipe was lost or changed.');
        if (p.snapshotId)
            invariant(snapshots.has(p.snapshotId) && stableJson(snapshots.get(p.snapshotId)) === stableJson(p.snapshot), 'BACKUP_INVALID', 'Project snapshot was lost or changed.');
        for (const eid of p.evidenceIds)
            invariant(evidence.get(eid)?.projectId === p.id, 'BACKUP_INVALID', 'Project evidence reference is broken.');
        const history = [...events.values()].filter(e => e.projectId === p.id).sort((a, b) => Number(a.revision) - Number(b.revision));
        invariant(history.length === p.revision && history.every((e, j) => e.revision === j + 1) && stableJson(history.at(-1)?.after) === stableJson(p), 'BACKUP_INVALID', 'Project history is incomplete or inconsistent.');
    }
    for (const o of outboxes.values()) {
        invariant(projects.get(o.projectId)?.performer === o.subject && events.get(o.sourceEventId)?.projectId === o.projectId && events.get(o.sourceEventId)?.revision === o.sourceRevision, 'BACKUP_INVALID', 'Outbox source/subject reference is broken.');
        if (o.receipt)
            invariant(o.receipt.eventId === o.id && o.receipt.payloadHash === o.payloadHash && o.receipt.subject === o.subject, 'BACKUP_INVALID', 'Outbox receipt differs.');
    }
    for (const e of evidence.values())
        invariant(projects.has(e.projectId), 'BACKUP_INVALID', 'Evidence project is missing.');
    const media = object(b.media);
    const referenced = new Set([...evidence.values()].map(e => e.sha256));
    invariant(Object.keys(media).length === referenced.size, 'BACKUP_INVALID', 'Evidence object inventory differs.');
    let total = 0;
    for (const [digest, data] of Object.entries(media)) {
        invariant(referenced.has(digest) && /^[a-f0-9]{64}$/.test(digest), 'BACKUP_INVALID', 'Unknown evidence object.');
        const encoded = text(data, 'evidence bytes', 12 * 1024 * 1024);
        invariant(/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) && encoded.length % 4 === 0, 'BACKUP_INVALID', 'Malformed evidence encoding.');
        const bytes = Buffer.from(encoded, 'base64');
        total += bytes.length;
        invariant(total <= 40 * 1024 * 1024 && hash(bytes) === digest, 'BACKUP_HASH', 'Evidence object hash or size differs.', 4);
        const image = sanitizeImage(bytes);
        invariant(hash(image.data) === digest, 'BACKUP_INVALID', 'Evidence was not stored in the supported sanitized form.');
        for (const e of [...evidence.values()].filter(e => e.sha256 === digest))
            invariant(e.bytes === bytes.length && e.mediaType === image.type && e.width === image.width && e.height === image.height, 'BACKUP_INVALID', 'Evidence metadata differs.');
    }
    for (const row of tables.meta as Row[])
        if (row.key === 'currentSnapshot')
            invariant(snapshots.has(String(row.value)), 'BACKUP_INVALID', 'Current snapshot is missing.');
    return { bundle: b as unknown as Bundle, summary: { verified: true, format: 'electronic-recipes.backup', version: 1, createdAt: b.createdAt, recipes: recipes.size, snapshots: snapshots.size, projects: projects.size, evidence: evidence.size, outbox: outboxes.size, bytes: bytes.length, authority: 'integrity-checked local backup; no producer authentication' } };
}
export function restoreBackup(bytes: Buffer, destination: string, dryRun = false): Record<string, unknown> { const { bundle, summary } = verifyBackup(bytes); invariant(path.isAbsolute(destination) && !fs.existsSync(destination), 'DESTINATION_EXISTS', 'Restore requires an explicit, new absolute profile path. Nothing was overwritten.', 4); if (dryRun)
    return { ...summary, preview: true, destination }; let store: Store | undefined; let created = false; try {
    store = new Store(destination);
    created = true;
    store.transaction(() => { for (const table of TABLES) {
        const cols = COLUMNS[table];
        const insert = store!.db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`);
        for (const row of bundle.tables[table])
            insert.run(...cols.map(k => row[k] ?? null));
    } });
    for (const [digest, data] of Object.entries(bundle.media))
        fs.writeFileSync(store.mediaPath(digest), Buffer.from(data, 'base64'), { flag: 'wx', mode: 0o600 });
    invariant(store.db.prepare('PRAGMA integrity_check').get()?.['integrity_check'] === 'ok', 'RESTORE_INTEGRITY', 'Restored SQLite integrity failed.');
    invariant(store.db.prepare('PRAGMA foreign_key_check').all().length === 0, 'RESTORE_INTEGRITY', 'Restored foreign-key integrity failed.');
    store.close();
    store = undefined;
    return { ...summary, restored: true, destination, originalProfile: 'unchanged' };
}
catch (e) {
    store?.close();
    if (created)
        fs.rmSync(destination, { recursive: true, force: true });
    throw e;
} }
