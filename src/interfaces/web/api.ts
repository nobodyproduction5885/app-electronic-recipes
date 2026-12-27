const tokenKey = 'er.session';
export class ClientError extends Error {
    constructor(public code: string, message: string) { super(message); }
}
export async function connect(): Promise<void> { const code = location.hash.slice(1); if (code) {
    history.replaceState(null, '', location.pathname);
    const response = await fetch('/api/session', { method: 'POST', headers: { authorization: 'Bearer ' + code } });
    const data = await response.json();
    if (!data.ok)
        throw new ClientError(data.error.code, data.error.message);
    sessionStorage.setItem(tokenKey, data.result.token);
} }
export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> { const headers = new Headers(init.headers); headers.set('authorization', 'Bearer ' + (sessionStorage.getItem(tokenKey) ?? '')); return fetch(path, { ...init, headers }); }
export async function command<T = unknown>(operation: string, input: unknown = {}, mutating = false, dryRun = false): Promise<T> {
    let key: string | undefined;
    let pendingKey: string | undefined;
    if (mutating && !dryRun) {
        const bytes = new TextEncoder().encode(JSON.stringify({ operation, input }));
        const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
        pendingKey = 'er.pending.' + digest;
        key = sessionStorage.getItem(pendingKey) ?? crypto.randomUUID();
        sessionStorage.setItem(pendingKey, key);
    }
    const response = await authFetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operation, input, ...(key ? { key } : {}), ...(dryRun ? { dryRun: true } : {}) }) });
    let data;
    try {
        data = await response.json();
    }
    catch {
        throw new ClientError('TRANSPORT', 'The response could not be read. Retry the same action; its idempotency key is retained.');
    }
    if (!data.ok)
        throw new ClientError(data.error.code, data.error.message);
    if (pendingKey)
        sessionStorage.removeItem(pendingKey);
    return data.result as T;
}
export function saveFile(filename: string, bytes: BlobPart, type = 'application/json') { const url = URL.createObjectURL(new Blob([bytes], { type })); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); }
export async function imageBase64(file: File): Promise<string> { if (file.size > 8 * 1024 * 1024)
    throw new ClientError('IMAGE_SIZE', 'Choose a PNG/JPEG of at most 8 MiB.'); return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]!); reader.onerror = reject; reader.readAsDataURL(file); }); }
export async function readJsonFile(file: File): Promise<string> { if (file.size > 2 * 1024 * 1024)
    throw new ClientError('IMPORT_TOO_LARGE', 'JSON imports are limited to 2 MiB.'); return file.text(); }
