import fs from 'node:fs';
import { inflateSync } from 'node:zlib';
import { invariant } from '../domain/types.js';
import { Store, hash } from './store.js';
const MAX = 8 * 1024 * 1024, MAX_PIXELS = 24000000;
export function crc32(buf: Buffer): number { let crc = 0xffffffff; for (const byte of buf) {
    crc ^= byte;
    for (let j = 0; j < 8; j++)
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
} return (crc ^ 0xffffffff) >>> 0; }
export interface SanitizedImage {
    data: Buffer;
    type: string;
    width: number;
    height: number;
    stripped: boolean;
}
/** Strict raster-only intake. PNG is CRC/inflate checked; JPEG is structurally checked, not decoded. */
export function sanitizeImage(data: Buffer): SanitizedImage {
    invariant(data.length > 24 && data.length <= MAX, 'IMAGE_SIZE', 'Use a PNG or JPEG image of at most 8 MiB.');
    if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
        const kept = [data.subarray(0, 8)];
        const compressed: Buffer[] = [];
        let at = 8, width = 0, height = 0, ended = false, seenHeader = false, stripped = false;
        let channels = 0, bit = 0;
        while (at < data.length) {
            invariant(at + 12 <= data.length, 'INVALID_IMAGE', 'Truncated PNG.');
            const len = data.readUInt32BE(at), type = data.toString('ascii', at + 4, at + 8);
            invariant(len <= MAX && at + 12 + len <= data.length, 'INVALID_IMAGE', 'PNG chunk exceeds input.');
            const payload = data.subarray(at + 8, at + 8 + len);
            invariant(crc32(data.subarray(at + 4, at + 8 + len)) === data.readUInt32BE(at + 8 + len), 'INVALID_IMAGE', 'PNG checksum failed.');
            if (type === 'IHDR') {
                invariant(!seenHeader && at === 8 && len === 13, 'INVALID_IMAGE', 'Invalid PNG header.');
                seenHeader = true;
                width = payload.readUInt32BE(0);
                height = payload.readUInt32BE(4);
                bit = payload[8]!;
                channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[payload[9]!] ?? 0;
                invariant(width > 0 && height > 0 && width * height <= MAX_PIXELS && channels > 0 && [1, 2, 4, 8, 16].includes(bit), 'IMAGE_DIMENSIONS', 'Image dimensions or pixel format are not supported.');
                invariant(payload[10] === 0 && payload[11] === 0 && payload[12] === 0, 'IMAGE_FORMAT', 'Use a non-interlaced PNG or JPEG.');
            }
            if (type === 'IDAT')
                compressed.push(payload);
            if (['IHDR', 'IDAT', 'PLTE', 'tRNS', 'IEND'].includes(type))
                kept.push(data.subarray(at, at + len + 12));
            else {
                invariant(type[0] === type[0]?.toLowerCase(), 'IMAGE_FORMAT', 'Unsupported critical PNG chunk.');
                stripped = true;
            }
            at += len + 12;
            if (type === 'IEND') {
                invariant(len === 0 && at === data.length, 'INVALID_IMAGE', 'Unexpected trailing PNG content.');
                ended = true;
                break;
            }
        }
        invariant(seenHeader && ended && compressed.length > 0, 'INVALID_IMAGE', 'Incomplete PNG.');
        const expected = (Math.ceil(width * channels * bit / 8) + 1) * height;
        invariant(expected <= 100 * 1024 * 1024, 'IMAGE_DIMENSIONS', 'Decoded image is too large.');
        let expanded: Buffer;
        try {
            expanded = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected + 1 });
        }
        catch {
            invariant(false, 'INVALID_IMAGE', 'PNG pixel stream failed validation.');
        }
        invariant(expanded!.length === expected, 'INVALID_IMAGE', 'PNG pixel length mismatch.');
        return { data: Buffer.concat(kept), type: 'image/png', width, height, stripped };
    }
    if (data[0] === 0xff && data[1] === 0xd8) {
        let at = 2, width = 0, height = 0, stripped = false, scanned = false, ended = false;
        const kept: Buffer[] = [data.subarray(0, 2)];
        // Walk every marker, including markers between progressive scans. Metadata can
        // legally appear after the first SOS; copying the remainder would retain it.
        while (at < data.length) {
            const start = at;
            invariant(data[at] === 0xff, 'INVALID_IMAGE', 'Invalid JPEG marker.');
            while (at < data.length && data[at] === 0xff)
                at++;
            invariant(at < data.length, 'INVALID_IMAGE', 'Truncated JPEG marker.');
            const marker = data[at++]!;
            if (marker === 0xd9) {
                invariant(scanned && width > 0 && height > 0 && at === data.length, 'INVALID_IMAGE', 'JPEG pixels, terminator or trailing content invalid.');
                kept.push(data.subarray(start, at));
                ended = true;
                break;
            }
            invariant(marker !== 0 && marker !== 0xd8 && marker !== 1 && !(marker >= 0xd0 && marker <= 0xd7), 'INVALID_IMAGE', 'Unexpected standalone JPEG marker.');
            invariant(at + 2 <= data.length, 'INVALID_IMAGE', 'Truncated JPEG segment.');
            const len = data.readUInt16BE(at);
            invariant(len >= 2 && at + len <= data.length, 'INVALID_IMAGE', 'JPEG segment out of bounds.');
            if ([0xc0, 0xc1, 0xc2].includes(marker)) {
                invariant(len >= 8 && width === 0, 'INVALID_IMAGE', 'Invalid or repeated JPEG frame.');
                height = data.readUInt16BE(at + 3);
                width = data.readUInt16BE(at + 5);
                const components = data[at + 7]!;
                invariant(width > 0 && height > 0 && width * height <= MAX_PIXELS, 'IMAGE_DIMENSIONS', 'Image exceeds 24 megapixels.');
                invariant(components >= 1 && components <= 4 && len === 8 + 3 * components, 'INVALID_IMAGE', 'Invalid JPEG component table.');
            }
            if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe)
                stripped = true;
            else
                kept.push(data.subarray(start, at + len));
            if (marker === 0xda) {
                invariant(width > 0 && height > 0 && len >= 6, 'INVALID_IMAGE', 'JPEG frame or scan header missing.');
                const components = data[at + 2]!;
                invariant(components >= 1 && components <= 4 && len === 6 + 2 * components, 'INVALID_IMAGE', 'Invalid JPEG scan component table.');
                at += len;
                const entropyStart = at;
                // FF00 is a stuffed pixel byte. Restart markers stay within the entropy
                // stream. All other markers return to the segment parser above.
                while (at < data.length) {
                    if (data[at] !== 0xff) {
                        at++;
                        continue;
                    }
                    let next = at + 1;
                    while (next < data.length && data[next] === 0xff)
                        next++;
                    invariant(next < data.length, 'INVALID_IMAGE', 'Truncated JPEG entropy marker.');
                    const code = data[next]!;
                    if (code === 0 || (code >= 0xd0 && code <= 0xd7)) {
                        at = next + 1;
                        continue;
                    }
                    break;
                }
                invariant(at > entropyStart, 'INVALID_IMAGE', 'JPEG pixel stream is empty.');
                kept.push(data.subarray(entropyStart, at));
                scanned = true;
            }
            else
                at += len;
        }
        invariant(ended, 'INVALID_IMAGE', 'Unsupported or incomplete JPEG.');
        return { data: Buffer.concat(kept), type: 'image/jpeg', width, height, stripped };
    }
    invariant(false, 'IMAGE_FORMAT', 'Only PNG/JPEG raster evidence is accepted. SVG, HTML and executable attachments are not rendered.');
}
export function storeImage(store: Store, data: Buffer): SanitizedImage & {
    sha256: string;
} { const image = sanitizeImage(data); const sha256 = hash(image.data); const dest = store.mediaPath(sha256); if (!fs.existsSync(dest)) {
    const fd = fs.openSync(dest, 'wx', 0o600);
    try {
        fs.writeFileSync(fd, image.data);
        fs.fsyncSync(fd);
    }
    finally {
        fs.closeSync(fd);
    }
}
else
    store.readMedia(sha256); return { ...image, sha256 }; }
export const mediaLimits = { maxBytes: MAX, maxPixels: MAX_PIXELS, formats: ['image/png', 'image/jpeg'], jpegValidation: 'structural; not full decode', metadataPolicy: 'strip ancillary PNG, JPEG application/comment segments; orientation may need owner rotation before import' };
