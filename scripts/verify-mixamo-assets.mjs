import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const inventoryPath = path.resolve(process.cwd(), 'backups/v0.4.4.1-mixamo-inventory.json');
const inventory = JSON.parse(fs.readFileSync(inventoryPath, 'utf8'));

let okCount = 0;
let missingCount = 0;
let mismatchCount = 0;

for (const entry of inventory.mixamoFiles) {
  const fullPath = path.resolve(process.cwd(), entry.path);
  if (!fs.existsSync(fullPath)) {
    console.log(`[MISSING] ${entry.path} (expected ${entry.sizeBytes} bytes)`);
    missingCount++;
    continue;
  }
  const buf = fs.readFileSync(fullPath);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  if (buf.length === entry.sizeBytes && sha === entry.sha256) {
    console.log(`[OK]      ${entry.path} (${buf.length} bytes)`);
    okCount++;
  } else {
    console.log(`[MISMATCH] ${entry.path} (disk=${buf.length}, expected=${entry.sizeBytes}, shaMatch=${sha === entry.sha256})`);
    mismatchCount++;
  }
}

console.log(`\nSummary: OK=${okCount}, MISSING=${missingCount}, MISMATCH=${mismatchCount}`);
if (missingCount > 0 || mismatchCount > 0) {
  console.log('Place the missing FBX files at the exact paths above (or extract vlo-mixamo-assets-v0.4.4.1.zip at the project root).');
  process.exit(1);
}
