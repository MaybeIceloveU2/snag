// Copy your live idealo data into data/published/ so a public deployment
// (Vercel) can show it. Your idealo token is never copied.
//
//   npm run bank            # refresh prices locally (uses idealo calls)
//   npm run publish-data    # copy them for publishing
//   git add data/published && git commit && git push   # Vercel redeploys

import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { BANK_FILE, SNAPSHOT_FILE, PUBLISHED_BANK, PUBLISHED_SNAPSHOTS } from '../src/store.mjs';
import path from 'node:path';

if (!existsSync(BANK_FILE)) {
  console.error('No live data yet. Run `npm run login` and `npm run bank` first.');
  process.exit(1);
}
await mkdir(path.dirname(PUBLISHED_BANK), { recursive: true });
await copyFile(BANK_FILE, PUBLISHED_BANK);
if (existsSync(SNAPSHOT_FILE)) await copyFile(SNAPSHOT_FILE, PUBLISHED_SNAPSHOTS);
const bank = JSON.parse(await readFile(PUBLISHED_BANK, 'utf8'));
console.log(`Published ${bank.products.length} products (fetched ${bank.generatedAt}) to data/published/.`);
console.log('Commit and push data/published/ to update the public site.');
