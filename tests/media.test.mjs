import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sanitizeImage } from '../dist/adapters/media.js';
const jpeg = (name) => fs.readFileSync(new URL(`./fixtures/raster-${name}.jpg`, import.meta.url));
const comment = Buffer.concat([Buffer.from([255, 254, 0, 16]), Buffer.from('private-secret')]);
for (const kind of ['baseline', 'progressive']) {
  test(`JPEG ${kind}: parse every scan and retain dimensions`, () => {
    const result = sanitizeImage(jpeg(kind));
    assert.equal(result.width, 4); assert.equal(result.height, 4);
    assert.equal(result.type, 'image/jpeg');
    assert.deepEqual(sanitizeImage(result.data).data, result.data);
  });
  test(`JPEG ${kind}: remove metadata after the final pixel scan`, () => {
    const original = jpeg(kind);
    const withComment = Buffer.concat([original.subarray(0, -2), comment, original.subarray(-2)]);
    const result = sanitizeImage(withComment);
    assert.equal(result.stripped, true);
    assert.equal(result.data.includes(Buffer.from('private-secret')), false);
    assert.deepEqual(result.data, sanitizeImage(original).data);
  });
}
test('JPEG rejects missing terminator and unexpected trailing payload', () => {
  const source = jpeg('baseline');
  for (const value of [source.subarray(0, -2), Buffer.concat([source, Buffer.from('hidden')])]) {
    assert.throws(() => sanitizeImage(value), e => e.code === 'INVALID_IMAGE');
  }
});
test('JPEG rejects malformed scan length before pixel processing', () => {
  const source = Buffer.from(jpeg('baseline'));
  const scan = source.indexOf(Buffer.from([255, 218]));
  assert.ok(scan > 0); source.writeUInt16BE(2, scan + 2);
  assert.throws(() => sanitizeImage(source), e => e.code === 'INVALID_IMAGE');
});
