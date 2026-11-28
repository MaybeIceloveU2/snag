// Price history for the dashboard.
//
// idealo's MCP returns only the last 30 days. To get a 2-year view we combine
// three layers, best first, and tag every point with where it came from:
//
//   snapshot  - a price Snag recorded itself (`npm run bank`, run daily)
//   idealo    - idealo's own 30-day history for the product
//   sample    - generated example prices that only fill dates *before* the
//               first real point, so the chart is usable on day one.
//               The dashboard draws these dashed and labels them.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { COUNTRY_CODES, round2 } from './countries.mjs';

export const HISTORY_DAYS = 730;
const DAY = 86_400_000;

export function isoDay(d) {
  return new Date(d).toISOString().slice(0, 10);
}

// ---------- snapshots on disk ----------

export async function loadSnapshots(file) {
  if (!existsSync(file)) return {};
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function saveSnapshots(file, snapshots) {
  await writeFile(file, JSON.stringify(snapshots));
}

/** Record today's price for every country of a product. Returns the same object. */
export function recordSnapshot(snapshots, product, day = isoDay(Date.now())) {
  const entry = (snapshots[product.id] ||= {});
  for (const [country, info] of Object.entries(product.prices || {})) {
    if (info?.price == null) continue;
    (entry[country] ||= {})[day] = info.price;
  }
  return snapshots;
}

// ---------- deterministic sample history ----------

function seededRandom(seedText) {
  let h = 2166136261;
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Example daily prices for `days` days ending at `endPrice` on `endDay`.
 * Shape: products launch higher and drift down, dip around Black Friday and
 * Prime Day, and wobble a little. Same product + country → same curve.
 */
export function sampleSeries(productId, country, endPrice, endDay, days = HISTORY_DAYS) {
  // The product sets the overall shape, so all countries move together;
  // each country only adds a little noise of its own.
  const rand = seededRandom(productId);
  const local = seededRandom(`${productId}:${country}`);
  const drift = 0.12 + rand() * 0.25; // 12–37% more expensive two years ago
  const wobble = 0.01 + rand() * 0.015;
  const raw = [];
  let noise = 0;
  let localNoise = 0;
  let sale = 0;
  const end = new Date(`${endDay}T00:00:00Z`).getTime();
  for (let i = days - 1; i >= 0; i--) {
    const t = end - i * DAY;
    const d = new Date(t);
    const month = d.getUTCMonth();
    const date = d.getUTCDate();
    noise = noise * 0.9 + (rand() - 0.5) * wobble;
    localNoise = localNoise * 0.85 + (local() - 0.5) * 0.008;
    if (sale > 0) sale -= 1;
    else if (rand() < 0.012) sale = 3 + Math.floor(rand() * 6);
    const blackFriday = month === 10 && date >= 20 ? 0.1 : 0;
    const primeDay = month === 6 && date >= 8 && date <= 17 ? 0.06 : 0;
    const age = i / days;
    const factor = (1 + drift * age) * (1 + noise + localNoise) * (1 - (sale > 0 ? 0.07 : 0) - blackFriday - primeDay);
    raw.push([isoDay(t), factor]);
  }
  const scale = endPrice / raw[raw.length - 1][1];
  return raw.map(([day, f]) => [day, round2(f * scale)]);
}

// ---------- merged history ----------

/**
 * Build per-country history for one product.
 * @returns {{[country: string]: Array<{d: string, p: number, s: 'snapshot'|'idealo'|'sample'}>}}
 */
export function buildHistory(product, snapshots = {}, { today = isoDay(Date.now()), includeSample = true } = {}) {
  const out = {};
  for (const country of COUNTRY_CODES) {
    const current = product.prices?.[country]?.price;
    const points = new Map();
    for (const [d, p] of product.history30?.[country] || []) points.set(d, { d, p, s: 'idealo' });
    for (const [d, p] of Object.entries(snapshots[product.id]?.[country] || {})) points.set(d, { d, p, s: 'snapshot' });
    if (current == null && !points.size) continue;

    const real = [...points.values()].sort((a, b) => a.d.localeCompare(b.d));
    let series = real;
    if (includeSample && current != null) {
      const firstReal = real[0]?.d || today;
      const anchor = real[0]?.p ?? current;
      const filler = sampleSeries(product.id, country, anchor, firstReal)
        .filter(([d]) => d < firstReal)
        .map(([d, p]) => ({ d, p, s: 'sample' }));
      series = filler.concat(real);
      // A product with no real history at all still needs today's price.
      if (!real.length) series.push({ d: today, p: current, s: product.source === 'sample' ? 'sample' : 'snapshot' });
    }
    if (series.length) out[country] = series;
  }
  return out;
}

/** Keep daily points for the last 90 days and one point a week before that. */
export function thin(series, today = isoDay(Date.now())) {
  const cutoff = isoDay(new Date(`${today}T00:00:00Z`).getTime() - 90 * DAY);
  return series.filter((pt, i) => pt.d >= cutoff || i % 7 === 0 || pt.s !== series[i - 1]?.s);
}

/** Summary for a series over the last `days` days. */
export function summarise(series, days, today = isoDay(Date.now())) {
  const from = isoDay(new Date(`${today}T00:00:00Z`).getTime() - days * DAY);
  const inRange = series.filter((pt) => pt.d >= from);
  if (!inRange.length) return null;
  // Figures and the verdict use real prices only, whenever there are enough;
  // sample points only fill the chart.
  const real = inRange.filter((pt) => pt.s !== 'sample');
  const pts = real.length >= 2 ? real : inRange;
  let min = pts[0];
  let max = pts[0];
  let sum = 0;
  for (const pt of pts) {
    if (pt.p < min.p) min = pt;
    if (pt.p > max.p) max = pt;
    sum += pt.p;
  }
  const now = pts[pts.length - 1];
  const start = pts[0];
  const avg = sum / pts.length;
  const below = pts.filter((pt) => pt.p < now.p).length / pts.length;
  return {
    from: start.d,
    current: now.p,
    min: { d: min.d, p: min.p },
    max: { d: max.d, p: max.p },
    avg: round2(avg),
    changePct: round2(((now.p - start.p) / start.p) * 100),
    vsAvgPct: round2(((now.p - avg) / avg) * 100),
    // 0 = cheapest it has been in the range, 1 = most expensive
    percentile: round2(below),
    verdict: below <= 0.25 ? 'good' : below >= 0.75 ? 'wait' : 'fair',
    sampleShare: round2(inRange.filter((pt) => pt.s === 'sample').length / inRange.length),
    realOnly: pts === real,
  };
}
