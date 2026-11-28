// Loads the product bank and snapshots, and answers dashboard queries.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { COUNTRIES, round2 } from './countries.mjs';
import { categoryCounts, getCategory, categorize } from './categories.mjs';
import { buildHistory, loadSnapshots, saveSnapshots, recordSnapshot, summarise, thin, isoDay } from './history.mjs';
import { buildSampleBank } from './sample.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const BANK_FILE = process.env.SNAG_BANK || path.join(ROOT, 'data', 'bank.json');
export const SNAPSHOT_FILE = process.env.SNAG_SNAPSHOTS || path.join(ROOT, 'data', 'snapshots.json');
// Data you chose to publish (`npm run publish-data`); used when there is no local live bank, e.g. on Vercel.
export const PUBLISHED_BANK = path.join(ROOT, 'data', 'published', 'bank.json');
export const PUBLISHED_SNAPSHOTS = path.join(ROOT, 'data', 'published', 'snapshots.json');

export class Store {
  constructor({ bank, snapshots = {}, bankFile = null, snapshotFile = null }) {
    this.bank = bank;
    this.snapshots = snapshots;
    this.bankFile = bankFile;
    this.snapshotFile = snapshotFile;
  }

  static async load({ bankFile = BANK_FILE, snapshotFile = SNAPSHOT_FILE } = {}) {
    // Published data is read-only: it never gets written back.
    const published = !existsSync(bankFile) && bankFile === BANK_FILE && existsSync(PUBLISHED_BANK);
    const readBank = published ? PUBLISHED_BANK : bankFile;
    const readSnaps = published ? PUBLISHED_SNAPSHOTS : snapshotFile;
    const bank = existsSync(readBank) ? JSON.parse(await readFile(readBank, 'utf8')) : buildSampleBank();
    // Re-sort on every load so category keyword changes apply to saved products too.
    for (const p of bank.products) Object.assign(p, (({ slug, matchedBy }) => ({ category: slug, categoryMatchedBy: matchedBy }))(categorize(p)));
    const snapshots = await loadSnapshots(readSnaps);
    return new Store({ bank, snapshots, bankFile: published ? null : bankFile, snapshotFile: published ? null : snapshotFile });
  }

  get products() {
    return this.bank.products;
  }

  get source() {
    return this.bank.source;
  }

  find(id) {
    return this.products.find((p) => p.id === id) || null;
  }

  /** Add or replace a live product, record today's prices, and persist both files. */
  async upsert(product) {
    const i = this.products.findIndex((p) => p.id === product.id);
    if (i >= 0) this.products[i] = product;
    else this.products.push(product);
    if (this.source === 'sample') {
      // The first live product turns the bank into a live bank; sample products stay until replaced.
      this.bank.source = 'mixed';
    }
    recordSnapshot(this.snapshots, product);
    if (this.snapshotFile) await saveSnapshots(this.snapshotFile, this.snapshots);
    if (this.bankFile && this.source !== 'sample') await writeFile(this.bankFile, JSON.stringify(this.bank, null, 2));
    return product;
  }

  summary(product, today) {
    const history = buildHistory(product, this.snapshots, { today });
    const de = history.DE || Object.values(history)[0] || [];
    const s30 = summarise(de, 30, today);
    const cheapest = cheapestCountry(product);
    return {
      id: product.id,
      title: product.title,
      image: product.image,
      category: product.category,
      source: product.source,
      price: product.prices.DE?.price ?? null,
      offers: product.prices.DE?.offers ?? null,
      countries: Object.keys(product.prices).length,
      cheapest,
      change30: s30?.changePct ?? null,
      verdict: summarise(de, 90, today)?.verdict ?? null,
    };
  }

  catalog({ category = null, q = '', sort = 'savings', today = isoDay(Date.now()) } = {}) {
    const needle = q.trim().toLowerCase();
    let items = this.products
      .filter((p) => !category || p.category === category)
      .filter((p) => !needle || p.title.toLowerCase().includes(needle))
      .map((p) => this.summary(p, today));
    const sorters = {
      savings: (a, b) => (b.cheapest?.savingPct ?? 0) - (a.cheapest?.savingPct ?? 0),
      price: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
      drop: (a, b) => (a.change30 ?? 0) - (b.change30 ?? 0),
      name: (a, b) => a.title.localeCompare(b.title),
    };
    items = items.sort(sorters[sort] || sorters.savings);
    return {
      source: this.source,
      generatedAt: this.bank.generatedAt,
      categories: categoryCounts(this.products),
      products: items,
      totals: overview(this.products),
    };
  }

  detail(id, { today = isoDay(Date.now()), includeSample = true } = {}) {
    const product = this.find(id);
    if (!product) return null;
    const history = buildHistory(product, this.snapshots, { today, includeSample });
    const ranges = {};
    for (const [label, days] of [['30d', 30], ['90d', 90], ['1y', 365], ['2y', 730]]) {
      ranges[label] = Object.fromEntries(
        Object.entries(history).map(([c, series]) => [c, summarise(series, days, today)]),
      );
    }
    const thinned = Object.fromEntries(Object.entries(history).map(([c, s]) => [c, thin(s, today)]));
    return {
      ...product,
      categoryInfo: (({ keywords, ...c }) => c)(getCategory(product.category)),
      comparison: compareCountries(product),
      history: thinned,
      ranges,
    };
  }
}

export function cheapestCountry(product) {
  const entries = Object.entries(product.prices).filter(([, v]) => v?.price != null);
  if (!entries.length) return null;
  entries.sort((a, b) => a[1].price - b[1].price);
  const [code, { price }] = entries[0];
  const de = product.prices.DE?.price;
  return {
    code,
    price,
    savingVsDe: de != null ? round2(de - price) : null,
    savingPct: de ? round2(((de - price) / de) * 100) : null,
  };
}

export function compareCountries(product) {
  const rows = COUNTRIES.map((c) => ({ ...c, ...(product.prices[c.code] || {}) })).filter((r) => r.price != null);
  if (!rows.length) return [];
  const min = Math.min(...rows.map((r) => r.price));
  const de = product.prices.DE?.price ?? null;
  return rows
    .map((r) => ({
      code: r.code,
      name: r.name,
      flag: r.flag,
      site: r.site,
      price: r.price,
      offers: r.offers ?? null,
      url: r.url ?? null,
      vsCheapest: round2(r.price - min),
      vsDePct: de ? round2(((r.price - de) / de) * 100) : null,
      cheapest: r.price === min,
    }))
    .sort((a, b) => a.price - b.price);
}

function overview(products) {
  const perCountry = Object.fromEntries(COUNTRIES.map((c) => [c.code, 0]));
  let savingSum = 0;
  let savingN = 0;
  for (const p of products) {
    const ch = cheapestCountry(p);
    if (!ch) continue;
    perCountry[ch.code] += 1;
    if (ch.savingPct != null) {
      savingSum += ch.savingPct;
      savingN += 1;
    }
  }
  return {
    products: products.length,
    cheapestCount: perCountry,
    avgSavingPct: savingN ? round2(savingSum / savingN) : 0,
  };
}
