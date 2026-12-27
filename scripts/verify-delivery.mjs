/** Verify declared delivered bytes. A hash inventory detects drift, not publisher authenticity. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  const inventoryFile = path.join(root, 'DELIVERY-INVENTORY.json');
  if (fs.statSync(inventoryFile).size > 2 * 1024 * 1024) throw new Error('Inventory is oversized.');
  const inventory = JSON.parse(fs.readFileSync(inventoryFile, 'utf8'));
  if (inventory.format !== 'electronic-recipes.delivery-inventory' || inventory.version !== 1 || !Array.isArray(inventory.files) || inventory.files.length < 1 || inventory.files.length > 4096) throw new Error('Unsupported delivery inventory.');
  const seen = new Set();
  for (const row of inventory.files) {
    if (typeof row.path !== 'string' || !/^[A-Za-z0-9_.\-/]+$/.test(row.path) || row.path.startsWith('/') || row.path.split('/').some(p => !p || p === '.' || p === '..') || seen.has(row.path.toLowerCase()) || row.path === 'DELIVERY-INVENTORY.json') throw new Error('Invalid or duplicate inventory path.');
    seen.add(row.path.toLowerCase());
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || row.bytes > 16 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(row.sha256)) throw new Error('Invalid inventory length or digest.');
    const file = path.join(root, ...row.path.split('/'));
    let current = root;
    for (const part of row.path.split('/')) { current = path.join(current, part); if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Symbolic link in delivered path: ${row.path}`); }
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size !== row.bytes) throw new Error(`Missing or changed file size: ${row.path}`);
    const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    if (digest !== row.sha256) throw new Error(`Changed file bytes: ${row.path}`);
  }
  console.log(JSON.stringify({ format: 'electronic-recipes.delivery-verification', version: 1, status: 'PASS', checkedFiles: seen.size,
    scope: 'Declared shipped bytes only. Inventory is excluded from its own file list; use the independently supplied whole-ZIP hash. Extra development files are not certified. No application acceptance or publisher signature is implied.' }));
} catch (error) { console.error(String(error)); console.log(JSON.stringify({ format: 'electronic-recipes.delivery-verification', version: 1, status: 'FAIL', reason: String(error) })); process.exitCode = 1; }
