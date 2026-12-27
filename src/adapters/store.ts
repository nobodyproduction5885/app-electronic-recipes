import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { AppError, invariant } from '../domain/types.js';
import { stableJson, parseJson } from '../domain/json.js';
export function hash(value: string | Buffer): string { return createHash('sha256').update(value).digest('hex'); }
export const TABLES = ['meta', 'recipes', 'snapshots', 'projects', 'events', 'evaluations', 'evidence', 'outbox', 'progress', 'receipts', 'idempotency'] as const;
export type TableName = typeof TABLES[number];
const SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recipes (id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), body TEXT NOT NULL, hash TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(id,revision));
CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, producer TEXT NOT NULL, revision TEXT NOT NULL, body TEXT NOT NULL, raw TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(producer,revision));
CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL, UNIQUE(project_id,revision));
CREATE TABLE IF NOT EXISTS evaluations (id TEXT PRIMARY KEY, body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), channel TEXT NOT NULL CHECK(channel IN ('inventory','progression')), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS progress (subject TEXT NOT NULL, revision TEXT NOT NULL, body TEXT NOT NULL, imported_at TEXT NOT NULL, PRIMARY KEY(subject,revision));
CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency (key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, response TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS immutable_recipes BEFORE UPDATE ON recipes BEGIN SELECT RAISE(ABORT,'Immutable recipe revision'); END;
CREATE TRIGGER IF NOT EXISTS immutable_snapshots BEFORE UPDATE ON snapshots BEGIN SELECT RAISE(ABORT,'Immutable snapshot'); END;
CREATE TRIGGER IF NOT EXISTS immutable_events BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Immutable history'); END;
PRAGMA application_id=1163022915;
PRAGMA user_version=1;
`;
export class Store {
    readonly root: string;
    readonly db: DatabaseSync;
    constructor(root: string) {
        invariant(path.isAbsolute(root), 'PROFILE_REQUIRED', 'Use an explicit absolute data-profile path.');
        this.root = path.resolve(root);
        invariant(this.root !== path.parse(this.root).root, 'UNSAFE_PROFILE', 'A filesystem root is not a data profile.');
        let current = this.root;
        while (current !== path.dirname(current)) {
            if (fs.existsSync(current))
                invariant(!fs.lstatSync(current).isSymbolicLink(), 'PROFILE_SYMLINK', 'Profile paths must not traverse symbolic links.');
            current = path.dirname(current);
        }
        fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
        const file = path.join(this.root, 'recipes.sqlite');
        if (fs.existsSync(file))
            invariant(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink(), 'UNSAFE_DATABASE', 'Database must be a regular file.');
        this.db = new DatabaseSync(file);
        try {
            this.db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
            const version = Number(this.db.prepare('PRAGMA user_version').get()?.['user_version'] ?? 0);
            invariant(version <= 1, 'FUTURE_DATABASE', 'This profile was written by a newer version; no migration was performed.', 4);
            const appId = Number(this.db.prepare('PRAGMA application_id').get()?.['application_id'] ?? 0);
            const tables = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
            invariant(version === 0 ? tables.length === 0 : appId === 1163022915, 'FOREIGN_DATABASE', 'This SQLite file is not an identified Electronic Recipes profile. No migration was performed.', 4);
            this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
            if (version === 0)
                this.transaction(() => this.db.exec(SQL));
            const media = path.join(this.root, 'media');
            if (fs.existsSync(media))
                invariant(fs.lstatSync(media).isDirectory() && !fs.lstatSync(media).isSymbolicLink(), 'UNSAFE_MEDIA', 'Media store must be a directory without links.');
            else
                fs.mkdirSync(media, { mode: 0o700 });
        }
        catch (e) {
            this.db.close();
            throw e;
        }
    }
    transaction<T>(fn: () => T): T { this.db.exec('BEGIN IMMEDIATE'); try {
        const r = fn();
        this.db.exec('COMMIT');
        return r;
    }
    catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
    } }
    mutate<T>(key: string, request: unknown, fn: () => T): T {
        invariant(key.length >= 8 && key.length <= 160 && /^[A-Za-z0-9._:/-]+$/.test(key), 'IDEMPOTENCY_REQUIRED', 'Mutations need an idempotency key (8..160 safe characters).');
        const digest = hash(stableJson(request));
        return this.transaction(() => { const old = this.db.prepare('SELECT request_hash,response FROM idempotency WHERE key=?').get(key); if (old) {
            invariant(old['request_hash'] === digest, 'IDEMPOTENCY_CONFLICT', 'That key was used for different input. Use a new key only for a genuinely new operation.', 4);
            return JSON.parse(String(old['response'])) as T;
        } const response = fn(); this.db.prepare('INSERT INTO idempotency VALUES (?,?,?,?)').run(key, digest, JSON.stringify(response), new Date().toISOString()); return response; });
    }
    get<T>(table: Exclude<TableName, 'meta' | 'progress' | 'idempotency'>, id: string): T | null { const row = this.db.prepare(`SELECT body FROM ${table} WHERE id=? ${table === 'recipes' ? 'ORDER BY revision DESC' : ''} LIMIT 1`).get(id); return row ? JSON.parse(String(row['body'])) as T : null; }
    list<T>(table: Exclude<TableName, 'meta' | 'idempotency'>, limit = 5000): T[] { invariant(Number.isInteger(limit) && limit > 0 && limit <= 5000, 'LIMIT', 'Invalid row limit.'); const rows = this.db.prepare(`SELECT body FROM ${table} ORDER BY rowid DESC LIMIT ?`).all(limit + 1); invariant(rows.length <= limit, 'PROFILE_LIMIT', 'This bounded edition supports at most 5000 records per collection. Export/archive before further expansion; no rows were silently omitted.', 3); return rows.map(r => JSON.parse(String(r['body'])) as T); }
    meta(key: string): string | null { const r = this.db.prepare('SELECT value FROM meta WHERE key=?').get(key); return r ? String(r['value']) : null; }
    setMeta(key: string, value: string): void { this.db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value); }
    mediaPath(digest: string): string { invariant(/^[a-f0-9]{64}$/.test(digest), 'INVALID_HASH', 'Invalid evidence object ID.'); return path.join(this.root, 'media', digest); }
    readMedia(digest: string): Buffer { const p = this.mediaPath(digest); invariant(fs.existsSync(p), 'EVIDENCE_MISSING', 'The evidence object is missing.', 3); invariant(!fs.lstatSync(p).isSymbolicLink(), 'EVIDENCE_LINK', 'Evidence object must not be a symbolic link.'); const fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); try {
        const st = fs.fstatSync(fd);
        invariant(st.isFile() && st.size <= 10 * 1024 * 1024, 'MEDIA_LIMIT', 'Evidence object is unsafe or oversized.');
        const b = fs.readFileSync(fd);
        invariant(hash(b) === digest, 'EVIDENCE_CORRUPT', 'Evidence digest does not match.', 4);
        return b;
    }
    finally {
        fs.closeSync(fd);
    } }
    close() { this.db.close(); }
}
export function translateStorageError(e: unknown): never { if (e instanceof AppError)
    throw e; if (e instanceof Error && /SQLITE_BUSY|database is locked/.test(e.message))
    throw new AppError('PROFILE_BUSY', 'Another operation holds this profile. Retry the same idempotency key.', 5); throw e; }
export function readInput(file: string, max = 2 * 1024 * 1024): {
    raw: string;
    value: unknown;
} { invariant(!fs.lstatSync(file).isSymbolicLink(), 'INPUT_SYMLINK', 'Choose a regular input file, not a symbolic link.'); const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); try {
    const st = fs.fstatSync(fd);
    invariant(st.isFile() && st.size <= max, 'IMPORT_TOO_LARGE', 'Input must be a bounded regular file.');
    const raw = fs.readFileSync(fd, 'utf8');
    return { raw, value: parseJson(raw, max) };
}
finally {
    fs.closeSync(fd);
} }
export function writeNew(file: string, bytes: Buffer | string): void {
    const parent = path.dirname(path.resolve(file));
    invariant(fs.existsSync(parent) && fs.statSync(parent).isDirectory(), 'OUTPUT_PARENT', 'Output parent must already exist.');
    const fd = fs.openSync(file, 'wx', 0o600);
    try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
    }
    finally {
        fs.closeSync(fd);
    }
}
