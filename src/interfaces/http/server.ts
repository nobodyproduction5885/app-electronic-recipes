import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Service, ROOT } from '../../application/service.js';
import { AppError, invariant, type Evidence } from '../../domain/types.js';
import { parseJson } from '../../domain/json.js';
import { object, closed, text, boolean } from '../../domain/validation.js';
import { createBackup, verifyBackup, restoreBackup } from '../../adapters/backup.js';
function equal(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
function encode(ok: boolean, result: unknown, command = 'http') { return JSON.stringify({ schema: 'electronic-recipes.cli', version: 1, ok, command, ...(ok ? { result } : { error: result }) }); }
async function body(req: http.IncomingMessage, max = 13 * 1024 * 1024): Promise<Buffer> { const declared = Number(req.headers['content-length']); invariant(!Number.isFinite(declared) || declared <= max, 'BODY_LIMIT', 'Request exceeds the byte limit.'); const chunks: Buffer[] = []; let count = 0; for await (const b of req) {
    const chunk = Buffer.from(b);
    count += chunk.length;
    invariant(count <= max, 'BODY_LIMIT', 'Request exceeds the byte limit.');
    chunks.push(chunk);
} return Buffer.concat(chunks); }
export interface Host {
    server: http.Server;
    url: string;
    port: number;
    close: () => Promise<void>;
}
export async function startServer(service: Service, options: {
    port?: number;
    open?: boolean;
} = {}): Promise<Host> {
    const bootstrap = randomBytes(32).toString('base64url');
    const issued = Date.now();
    let consumed = false;
    const sessions = new Map<string, number>();
    let port = 0;
    const assets = new Map<string, string>([['/', 'web/index.html'], ['/style.css', 'web/style.css'], ['/icon.svg', 'web/icon.svg']]);
    for (const file of fs.readdirSync(path.join(ROOT, 'dist/interfaces/web')).filter(f => /^[a-zA-Z0-9-]+\.js$/.test(f)))
        assets.set('/assets/' + file, 'dist/interfaces/web/' + file);
    const server = http.createServer(async (req, res) => {
        const origin = `http://127.0.0.1:${port}`;
        const send = (status: number, data: unknown, ok = true) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(encode(ok, data)); };
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), usb=(), serial=()');
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; media-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        try {
            invariant(req.headers.host === `127.0.0.1:${port}`, 'HOST_DENIED', 'Host is not the owned loopback endpoint.', 3);
            if (req.headers.origin !== undefined)
                invariant(req.headers.origin === origin, 'ORIGIN_DENIED', 'Cross-origin requests are denied.', 3);
            if (req.headers['sec-fetch-site'])
                invariant(['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])), 'ORIGIN_DENIED', 'Cross-site requests are denied.', 3);
            const pathname = new URL(req.url ?? '/', origin).pathname;
            if (pathname === '/api/session') {
                invariant(req.method === 'POST' && req.headers.origin === origin, 'ORIGIN_DENIED', 'Session bootstrap requires the same-origin POST.', 3);
                invariant(!consumed && Date.now() - issued < 30 * 60 * 1000 && equal(String(req.headers.authorization ?? ''), 'Bearer ' + bootstrap), 'SESSION_DENIED', 'Access code is invalid, expired or already used. Restart the app for a fresh code.', 3);
                consumed = true;
                const token = randomBytes(32).toString('base64url');
                sessions.set(token, Date.now() + 8 * 3600000);
                send(200, { token, expiresInSeconds: 8 * 3600 });
                return;
            }
            if (pathname.startsWith('/api/')) {
                const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
                invariant((sessions.get(token) ?? 0) > Date.now(), 'AUTH_REQUIRED', 'This local session is not authenticated.', 3);
                if (req.method === 'POST')
                    invariant(req.headers.origin === origin, 'ORIGIN_DENIED', 'Mutations require the exact local origin.', 3);
                if (pathname === '/api/command' && req.method === 'POST') {
                    invariant(req.headers['content-type']?.split(';')[0] === 'application/json', 'CONTENT_TYPE', 'Use application/json.');
                    const payload = object(parseJson((await body(req)).toString('utf8'), 13 * 1024 * 1024));
                    closed(payload, ['operation', 'input', 'key', 'dryRun']);
                    const op = text(payload.operation, 'operation', 100);
                    const key = payload.key === undefined ? undefined : text(payload.key, 'key', 160);
                    const dryRun = payload.dryRun === undefined ? false : boolean(payload.dryRun, 'dryRun');
                    const result = service.execute(op, payload.input ?? {}, { key, dryRun });
                    send(200, result);
                    return;
                }
                if (pathname.startsWith('/api/evidence/') && req.method === 'GET') {
                    const eid = decodeURIComponent(pathname.slice('/api/evidence/'.length));
                    const ev = service.store.get<Evidence>('evidence', eid);
                    invariant(ev, 'NOT_FOUND', 'Evidence not found.', 3);
                    const bytes = service.store.readMedia(ev.sha256);
                    res.writeHead(200, { 'content-type': ev.mediaType, 'content-length': bytes.length, 'content-disposition': 'inline' });
                    res.end(bytes);
                    return;
                }
                if (pathname === '/api/backup' && req.method === 'POST') {
                    const bytes = createBackup(service.store);
                    res.writeHead(200, { 'content-type': 'application/gzip', 'content-disposition': 'attachment; filename="electronic-recipes.erbackup.gz"' });
                    res.end(bytes);
                    return;
                }
                if ((pathname === '/api/backup/verify' || pathname === '/api/backup/restore') && req.method === 'POST') {
                    const bytes = await body(req, 64 * 1024 * 1024);
                    if (pathname.endsWith('/verify')) {
                        send(200, verifyBackup(bytes).summary);
                        return;
                    }
                    invariant(req.headers['x-er-confirm'] === 'restore-new-profile', 'CONFIRMATION', 'Restore must explicitly target a new profile.');
                    const destination = path.join(path.dirname(service.store.root), 'restored-' + randomUUID());
                    const result = restoreBackup(bytes, destination);
                    send(200, { ...result, currentProfileUnchanged: true, restartRequired: true });
                    return;
                }
                throw new AppError('NOT_FOUND', 'Unsupported API route.', 3);
            }
            invariant(req.method === 'GET' || req.method === 'HEAD', 'METHOD_DENIED', 'Static assets are read-only.', 3);
            const file = assets.get(pathname);
            invariant(file, 'NOT_FOUND', 'Page not found.', 3);
            const full = path.join(ROOT, file);
            invariant(fs.statSync(full).isFile() && !fs.lstatSync(full).isSymbolicLink(), 'UNSAFE_ASSET', 'Asset must be a regular file.');
            const extension = path.extname(full);
            const type = extension === '.html' ? 'text/html; charset=utf-8' : extension === '.css' ? 'text/css; charset=utf-8' : extension === '.svg' ? 'image/svg+xml' : 'text/javascript; charset=utf-8';
            const bytes = fs.readFileSync(full);
            res.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
            res.end(req.method === 'HEAD' ? undefined : bytes);
        }
        catch (e) {
            const err = e instanceof AppError ? e : new AppError('OPERATION_FAILED', e instanceof Error && ('code' in e) ? 'Local operation failed; inspect permissions, data profile and input.' : 'Operation failed.');
            if (!res.headersSent)
                send(err.code === 'NOT_FOUND' ? 404 : ['HOST_DENIED', 'ORIGIN_DENIED', 'AUTH_REQUIRED', 'SESSION_DENIED'].includes(err.code) ? 403 : err.exitCode === 4 ? 409 : 400, { code: err.code, message: err.message, details: err.details ?? null }, false);
            else
                res.end();
        }
    });
    server.requestTimeout = 20000;
    server.headersTimeout = 10000;
    server.keepAliveTimeout = 3000;
    server.maxRequestsPerSocket = 100;
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(options.port ?? 4318, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); }); });
    port = (server.address() as {
        port: number;
    }).port;
    const url = `http://127.0.0.1:${port}/#${bootstrap}`;
    if (options.open) {
        if (process.platform === 'win32') {
            const candidates = [process.env['ProgramFiles(x86)'], process.env['ProgramFiles']].filter(Boolean).map(p => path.join(p!, 'Microsoft/Edge/Application/msedge.exe'));
            const edge = candidates.find(p => fs.existsSync(p));
            if (edge) {
                const proc = spawn(edge, [url], { stdio: 'ignore', detached: true, shell: false });
                proc.unref();
            }
            else
                process.stderr.write('Microsoft Edge was not found; open the startup URL in Edge. No browser was installed.\n');
        }
        else
            process.stderr.write('Automatic launch is Windows/Edge only; use the startup URL in your available test browser.\n');
    }
    return { server, url, port, close: () => new Promise<void>((resolve, reject) => { server.close(e => e ? reject(e) : resolve()); server.closeIdleConnections(); }) };
}
