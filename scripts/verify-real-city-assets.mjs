import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root = path.resolve('public/assets/realistic-city');
const info = JSON.parse(fs.readFileSync(path.join(root, 'SOURCES.json'), 'utf8'));
assert.equal(info.assets.length, 8);
for (const item of info.assets) {
  const file = path.join(root, path.basename(item.url));
  const bytes = fs.readFileSync(file);
  assert.equal(bytes.length, item.sizeBytes, file);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), item.sha256, file);
  if (item.format === 'glb') {
    assert.equal(bytes.toString('ascii', 0, 4), 'glTF', file);
    assert.equal(bytes.readUInt32LE(4), 2);
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    const gltf = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
    assert.ok(gltf.meshes.length);
    if (item.id.endsWith('silver-sedan-drivable')) {
      for (const n of ['FrontLeftWheel', 'FrontRightWheel', 'RearLeftWheel', 'RearRightWheel']) assert.ok(gltf.nodes.some(node => node.name === n && node.mesh !== undefined), n);
    }
  } else {
    assert.equal(bytes.readUInt16BE(0), 0xffd8, file);
    assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9, file);
  }
  console.log('OK', path.basename(file), bytes.length);
}
console.log('8/8 asset files verified');
