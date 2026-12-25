import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root = path.resolve('public/assets/realistic-v050');
const { assets } = JSON.parse(fs.readFileSync(path.join(root, 'SOURCES.json'), 'utf8'));
assert.equal(assets.length, 5);
for (const asset of assets) {
  const b = fs.readFileSync(path.join(root, asset.file));
  assert.equal(b.length, asset.sizeBytes);
  assert.equal(crypto.createHash('sha256').update(b).digest('hex'), asset.sha256);
  if (asset.format === 'jpeg') {
    assert.equal(b.readUInt16BE(0), 0xffd8);
    assert.equal(b.readUInt16BE(b.length - 2), 0xffd9);
    assert.deepEqual(asset.resolution, [2048, 2048]);
  } else {
    assert.ok(b.subarray(0, 20).toString().startsWith('#?RADIANCE'));
  }
  console.log('OK', asset.file, b.length);
}
console.log('5/5 real lighting assets verified');
