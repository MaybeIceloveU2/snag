// Turn idealo MCP results into Snag products.
//
// The idealo tools return JSON whose exact field names we read defensively
// (several spellings are accepted). If idealo changes a field name, fix it in
// `readOffer` / `readHistory` below. Run `npm run tools` to see the live schemas.

import { callTool } from './idealo.mjs';
import { COUNTRIES, toEur, round2 } from './countries.mjs';
import { categorize } from './categories.mjs';

// Argument names for the idealo tools (checked with `npm run tools`).
export const TOOL_ARGS = {
  search: (query, country) => ({ query, country: country === 'UK' ? 'GB' : country }),
  history: (productRef, country = 'DE') => ({ productRef, country: country === 'UK' ? 'GB' : country }),
};

// idealo's product number is shared by all six marketplaces and appears in the
// product URL: …/OffersOfProduct/214182677_… (DE), …/prix/214182677/… (FR),
// …/compare/214182677/… (UK).
export function idFromUrl(url) {
  return String(url || '').match(/\/(\d{5,})[_/.]/)?.[1] || null;
}

const first = (obj, keys) => {
  for (const k of keys) {
    const v = k.split('.').reduce((o, part) => (o == null ? o : o[part]), obj);
    if (v != null && v !== '') return v;
  }
  return null;
};

function readPrice(value) {
  if (value == null) return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const n = Number(value.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  if (typeof value === 'object') return readPrice(first(value, ['amount', 'value', 'price', 'min']));
  return null;
}

function findList(result) {
  if (Array.isArray(result)) return result;
  for (const key of ['products', 'results', 'items', 'data', 'hits']) {
    if (Array.isArray(result?.[key])) return result[key];
    if (Array.isArray(result?.[key]?.items)) return result[key].items;
  }
  return [];
}

export function readOffer(raw, country) {
  const rawPrice = first(raw, ['lowestPrice', 'minPrice', 'price', 'bestPrice', 'priceFrom', 'offers.minPrice']);
  const currency =
    first(raw, ['price.currency', 'currency', 'lowestPrice.currency']) ||
    (String(rawPrice).includes('£') || (country === 'UK' && !String(rawPrice).includes('€')) ? 'GBP' : 'EUR');
  const price = readPrice(rawPrice);
  const url = first(raw, ['url', 'productUrl', 'link']);
  const name = first(raw, ['title', 'name', 'productName', 'product.title']) || '';
  const delta = first(raw, ['nameDelta']);
  return {
    id: String(first(raw, ['productId', 'id', 'idealoProductId', 'product.id']) ?? idFromUrl(url) ?? ''),
    ref: first(raw, ['productRef', 'ref', 'reference']),
    type: first(raw, ['itemType']),
    name,
    title: delta ? `${name} ${delta}` : name,
    idealoCategory: first(raw, ['categoryName', 'category.name', 'category', 'productCategory']),
    image: first(raw, ['imageUrl', 'image', 'images.0', 'thumbnail']),
    url,
    offers: Number(first(raw, ['totalOfferCount', 'offerCount', 'offers.count', 'numberOfOffers']) ?? 0) || 0,
    price: price == null ? null : toEur(price, currency),
    currency,
  };
}

export function readHistory(result) {
  result = result?.priceTrend || result;
  const points = findList(result).length ? findList(result) : first(result, ['history', 'priceHistory', 'points', 'dataPoints']) || [];
  const series = [];
  for (const p of Array.isArray(points) ? points : []) {
    const date = first(p, ['dateTimeISO', 'date', 'day', 'dateTime', 'timestamp', 'time']);
    const price = readPrice(first(p, ['price', 'minPrice', 'lowestPrice', 'value']));
    if (!date || price == null) continue;
    series.push([new Date(date).toISOString().slice(0, 10), round2(price)]);
  }
  series.sort((a, b) => a[0].localeCompare(b[0]));
  const stats = first(result, ['statistics', 'stats']) || {};
  return {
    series,
    changePct: readNumber(first(stats, ['priceChangePercent', 'changePercent', 'percentageChange', 'change'])),
    min: readPrice(first(stats, ['minPrice', 'min', 'lowest'])),
    max: readPrice(first(stats, ['maxPrice', 'max', 'highest'])),
    avg: readPrice(first(stats, ['avgPrice', 'avg', 'average', 'mean'])),
  };
}

const readNumber = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : readPrice(v));

export async function search(query, country) {
  const result = await callTool('search_products', TOOL_ARGS.search(query, country));
  const offers = findList(result).map((r) => readOffer(r, country));
  // idealo names the main category of the whole search (e.g. "Spielekonsolen").
  const category = result?.availableCategories?.[0]?.categoryName || null;
  for (const o of offers) o.idealoCategory ||= category;
  return offers;
}

// Words that mark an accessory or spare part rather than the product itself.
const ACCESSORY = new Set([
  'hulle', 'huelle', 'case', 'cover', 'folio', 'tasche', 'bag', 'schutzfolie', 'panzerglas', 'displayschutz',
  'ersatz', 'ersatzteil', 'linker', 'rechter', 'einzeln', 'kabel', 'ladekabel', 'adapter', 'halterung', 'mount',
  'armband', 'band', 'strap', 'skin', 'sticker', 'grip', 'stand', 'dock', 'ladestation', 'charger', 'netzteil',
  'ventil', 'auslaufstutzen', 'zubehor', 'zubehoer', 'ersatzbeutel', 'filter', 'ohrpolster', 'earpads', 'tips', 'aufsatze', 'aufsaetze', 'fur', 'fuer', 'for', 'kompatibel', 'compatible',
]);

const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Pick the result that best matches the query: every query word present,
 * as few extra words (bundles, editions) as possible, then most shops.
 */
export function bestMatch(query, offers) {
  const q = new Set(words(query));
  const scored = offers
    .filter((o) => o.price != null)
    .map((o) => {
      const t = words(o.title);
      const hits = [...q].filter((w) => t.includes(w)).length;
      const extra = t.filter((w) => !q.has(w)).length;
      const accessory = t.some((w) => ACCESSORY.has(w) && !q.has(w)) ? 30 : 0;
      return { o, score: hits * 10 - extra - accessory, offers: o.offers };
    })
    .sort((a, b) => b.score - a.score || b.offers - a.offers);
  return scored[0]?.o || null;
}

/**
 * Look a product up in all six marketplaces (6 searches + 1 history = 7 calls).
 * Countries are matched on idealo's shared product id; if an id is missing we
 * fall back to an exact title match.
 */
export async function lookupProduct(query, { today = new Date() } = {}) {
  const de = bestMatch(query, await search(query, 'DE'));
  if (!de) return null;
  const prices = { DE: { price: de.price, offers: de.offers, url: de.url } };
  for (const c of COUNTRIES) {
    if (c.code === 'DE') continue;
    try {
      // Search with the plain product name; local-language extras ("schwarz") confuse other marketplaces.
      const hits = await search(de.name || query, c.code);
      const match = hits.find((h) => (de.id && h.id === de.id) || h.title.toLowerCase() === de.title.toLowerCase());
      if (match && match.price != null) prices[c.code] = { price: match.price, offers: match.offers, url: match.url };
    } catch (err) {
      console.warn(`  ${c.code}: ${err.message}`);
    }
  }
  let history = { series: [] };
  if (de.ref) {
    try {
      history = readHistory(await callTool('get_product_price_history', { ...TOOL_ARGS.history(de.ref, 'DE'), ...(de.type && de.type !== 'PRODUCT' ? { type: de.type } : {}) }));
    } catch (err) {
      console.warn(`  history: ${err.message}`);
    }
  }
  const { slug, matchedBy } = categorize(de);
  return {
    id: de.id || slugify(de.title),
    query,
    title: de.title,
    image: de.image,
    url: de.url,
    idealoCategory: de.idealoCategory,
    category: slug,
    categoryMatchedBy: matchedBy,
    prices,
    history30: { DE: history.series },
    stats30: { changePct: history.changePct, min: history.min, max: history.max, avg: history.avg },
    fetchedAt: today.toISOString(),
    source: 'idealo',
  };
}

export function slugify(s) {
  return String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}
