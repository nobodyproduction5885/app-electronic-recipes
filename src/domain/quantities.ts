import { AppError, invariant, type Quantity } from './types.js';
/** Exact base-ten arithmetic using rationals; never use IEEE floats for stock quantities. */
export interface Rational {
    n: bigint;
    d: bigint;
}
function gcd(a: bigint, b: bigint): bigint { a = a < 0n ? -a : a; while (b) {
    const c = a % b;
    a = b;
    b = c;
} return a || 1n; }
export function rational(n: bigint, d = 1n): Rational { invariant(d !== 0n, 'ZERO_DENOMINATOR', 'Invalid arithmetic.'); const g = gcd(n, d); return { n: n / g, d: d / g }; }
export function decimal(s: string): Rational {
    invariant(typeof s === 'string' && /^\d{1,12}(?:\.\d{1,9})?$/.test(s), 'INVALID_QUANTITY', 'Use a nonnegative decimal string with up to 12 whole and 9 fractional digits.');
    const [a, b = ''] = s.split('.');
    return rational(BigInt(a! + b), 10n ** BigInt(b.length));
}
export function add(a: Rational, b: Rational): Rational { return rational(a.n * b.d + b.n * a.d, a.d * b.d); }
export function sub(a: Rational, b: Rational): Rational { return rational(a.n * b.d - b.n * a.d, a.d * b.d); }
export function mul(a: Rational, b: Rational): Rational { return rational(a.n * b.n, a.d * b.d); }
export function div(a: Rational, b: Rational): Rational { return rational(a.n * b.d, a.d * b.n); }
export function compare(a: Rational, b: Rational): number { const c = a.n * b.d - b.n * a.d; return c < 0n ? -1 : c > 0n ? 1 : 0; }
export const ZERO = rational(0n);
export function format(a: Rational): string {
    const negative = a.n < 0n;
    let n = negative ? -a.n : a.n;
    const whole = n / a.d;
    let rem = n % a.d;
    let out = String(whole);
    if (rem) {
        out += '.';
        for (let i = 0; rem && i < 18; i++) {
            rem *= 10n;
            out += String(rem / a.d);
            rem %= a.d;
        }
        if (rem)
            throw new AppError('INEXACT_CONVERSION', 'Conversion cannot be represented exactly within 18 decimal places.');
    }
    return (negative ? '-' : '') + out;
}
const UNIT: Record<string, {
    dimension: string;
    scale: string;
    discrete?: boolean;
}> = {
    each: { dimension: 'count', scale: '1', discrete: true },
    m: { dimension: 'length', scale: '1' }, cm: { dimension: 'length', scale: '0.01' }, mm: { dimension: 'length', scale: '0.001' },
    g: { dimension: 'mass', scale: '1' }, kg: { dimension: 'mass', scale: '1000' },
    ml: { dimension: 'volume', scale: '1' }, l: { dimension: 'volume', scale: '1000' },
    V: { dimension: 'voltage', scale: '1' }, mV: { dimension: 'voltage', scale: '0.001' },
    A: { dimension: 'current', scale: '1' }, mA: { dimension: 'current', scale: '0.001' },
    W: { dimension: 'power', scale: '1' }, mW: { dimension: 'power', scale: '0.001' },
    ohm: { dimension: 'resistance', scale: '1' }, kohm: { dimension: 'resistance', scale: '1000' }, Mohm: { dimension: 'resistance', scale: '1000000' }
};
export const unitCatalog = Object.entries(UNIT).map(([id, v]) => ({ id, ...v }));
export function validateQuantity(q: Quantity): void {
    const x = decimal(q.value);
    const u = UNIT[q.unit];
    invariant(u, 'UNSUPPORTED_UNIT', `Unsupported unit: ${q.unit}`);
    invariant(!u.discrete || x.d === 1n, 'FRACTIONAL_COUNT', 'An indivisible item cannot have a fractional quantity.');
}
export function convert(q: Quantity, target: string): Rational {
    validateQuantity(q);
    const from = UNIT[q.unit];
    const to = UNIT[target];
    invariant(to && from?.dimension === to.dimension, 'UNIT_MISMATCH', `Cannot convert ${q.unit} to ${target}.`);
    return div(mul(decimal(q.value), decimal(from.scale)), decimal(to.scale));
}
export function compatible(a: string, b: string): boolean { return !!UNIT[a] && UNIT[a]?.dimension === UNIT[b]?.dimension; }
export function scaled(q: Quantity, batch: number): Quantity { return { value: format(mul(decimal(q.value), rational(BigInt(batch)))), unit: q.unit }; }
export function baseUnit(unit: string): string { const dim = UNIT[unit]?.dimension; const found = Object.entries(UNIT).find(([, v]) => v.dimension === dim && v.scale === '1'); invariant(found, 'UNSUPPORTED_UNIT', `Unsupported unit: ${unit}`); return found[0]; }
