import { invariant } from './types.js';
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
/** Bounded JSON parser with duplicate-key refusal. Imported data is never executable. */
export function parseJson(text: string, maxBytes = MAX_JSON_BYTES): unknown {
    invariant(new TextEncoder().encode(text).length <= maxBytes, 'IMPORT_TOO_LARGE', `JSON input exceeds ${maxBytes} bytes.`);
    let at = 0;
    let nodes = 0;
    const ws = () => { while (/[\t\n\r ]/.test(text[at] ?? '!'))
        at++; };
    function str(): string {
        const start = at++;
        let escape = false;
        while (at < text.length) {
            const c = text[at++];
            if (escape) {
                escape = false;
                continue;
            }
            if (c === '\\') {
                escape = true;
                continue;
            }
            if (c === '"') {
                try {
                    return JSON.parse(text.slice(start, at)) as string;
                }
                catch {
                    throw new Error('Invalid JSON string.');
                }
            }
        }
        throw new Error('Unterminated string.');
    }
    function value(depth: number): unknown {
        invariant(depth <= 32 && ++nodes <= 60000, 'JSON_LIMIT', 'JSON depth or node limit exceeded.');
        ws();
        const c = text[at];
        if (c === '"')
            return str();
        if (c === '{' || c === '[') {
            at++;
            ws();
            const object = c === '{' ? Object.create(null) as Record<string, unknown> : null;
            const array: unknown[] = [];
            const end = c === '{' ? '}' : ']';
            if (text[at] === end) {
                at++;
                return object ?? array;
            }
            while (at < text.length) {
                ws();
                if (object) {
                    invariant(text[at] === '"', 'INVALID_JSON', 'Expected object key.');
                    const key = str();
                    invariant(!Object.hasOwn(object, key), 'DUPLICATE_KEY', `Duplicate JSON key: ${key}`);
                    invariant(!['__proto__', 'constructor', 'prototype'].includes(key), 'UNSAFE_KEY', `Unsupported object key: ${key}`);
                    ws();
                    invariant(text[at++] === ':', 'INVALID_JSON', 'Expected colon.');
                    object[key] = value(depth + 1);
                }
                else
                    array.push(value(depth + 1));
                ws();
                const sep = text[at++];
                if (sep === end)
                    return object ?? array;
                invariant(sep === ',', 'INVALID_JSON', 'Expected comma or closing delimiter.');
            }
            throw new Error('Unterminated object or array.');
        }
        const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(at));
        invariant(m, 'INVALID_JSON', `Invalid JSON near character ${at}.`);
        at += m[0].length;
        const x: unknown = JSON.parse(m[0]);
        invariant(typeof x !== 'number' || Number.isFinite(x), 'INVALID_NUMBER', 'Numbers must be finite.');
        return x;
    }
    try {
        const result = value(0);
        ws();
        invariant(at === text.length, 'INVALID_JSON', 'Trailing content is not permitted.');
        return result;
    }
    catch (e) {
        if (e instanceof Error && 'code' in e)
            throw e;
        invariant(false, 'INVALID_JSON', e instanceof Error ? e.message : 'Invalid JSON.');
    }
}
export function stableJson(value: unknown): string {
    function norm(x: unknown): unknown { if (Array.isArray(x))
        return x.map(norm); if (x && typeof x === 'object')
        return Object.fromEntries(Object.keys(x).sort().map(k => [k, norm((x as Record<string, unknown>)[k])])); return x; }
    return JSON.stringify(norm(value));
}
