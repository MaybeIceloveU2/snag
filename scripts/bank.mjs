// Build the live question bank from idealo and record today's prices.
//
//   npm run bank                  fetch every product in data/products.txt
//   npm run bank -- "Sonos Era"   fetch just these products (added to the bank)
//   npm run snapshot              re-fetch the products already in the bank
//
// Each product costs 7 idealo calls (6 countries + price history). The trial
// tier allows 500 calls a day, so ~70 products a day at most.
// Run `npm run snapshot` once a day (e.g. with cron) to grow the price history
// toward the 2-year view.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lookupProduct } from '../src/lookup.mjs';
import { callsMade, hasToken } from '../src/idealo.mjs';
import { BANK_FILE, SNAPSHOT_FILE } from '../src/store.mjs';
import { loadSnapshots, saveSnapshots, recordSnapshot } from '../src/history.mjs';
import { getCategory } from '../src/categories.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const LIST = path.join(ROOT, 'data', 'products.txt');

if (!hasToken()) {
  console.error('Not signed in to idealo. Run `npm run login` first.');
  process.exit(1);
}

const args = process.argv.slice(2);
const snapshotOnly = args.includes('--snapshot-only');
const named = args.filter((a) => !a.startsWith('--'));

const bank = existsSync(BANK_FILE)
  ? JSON.parse(await readFile(BANK_FILE, 'utf8'))
  : { source: 'idealo', generatedAt: null, products: [] };
const snapshots = await loadSnapshots(SNAPSHOT_FILE);

let queries;
if (named.length) queries = named;
else if (snapshotOnly) queries = bank.products.filter((p) => p.source === 'idealo').map((p) => p.query);
else queries = (await readFile(LIST, 'utf8')).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

console.log(`Fetching ${queries.length} products from idealo (${queries.length * 7} calls) …`);
let ok = 0;
for (const q of queries) {
  try {
    const product = await lookupProduct(q);
    if (!product) {
      console.log(`  ✗ ${q}: not found`);
      continue;
    }
    const i = bank.products.findIndex((p) => p.id === product.id || p.query === q);
    if (i >= 0) bank.products[i] = product;
    else bank.products.push(product);
    recordSnapshot(snapshots, product);
    ok += 1;
    console.log(`  ✓ ${product.title} → ${getCategory(product.category).name} · ${Object.keys(product.prices).length} countries`);
  } catch (err) {
    console.log(`  ✗ ${q}: ${err.message}`);
    if (/rate limit|sign/i.test(err.message)) break;
  }
}

bank.source = 'idealo';
bank.generatedAt = new Date().toISOString();
await writeFile(BANK_FILE, JSON.stringify(bank, null, 2));
await saveSnapshots(SNAPSHOT_FILE, snapshots);
console.log(`\nSaved ${ok}/${queries.length} products to ${path.relative(ROOT, BANK_FILE)} (${callsMade()} idealo calls).`);
