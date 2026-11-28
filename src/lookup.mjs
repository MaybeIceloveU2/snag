// Turn idealo MCP results into Snag products.
//
// The idealo tools return JSON whose exact field names we read defensively
// (several spellings are accepted). If idealo changes a field name, fix it in
// `readOffer` / `readHistory` below. Run `npm run tools` to see the live schemas.

import { callTool } from './idealo.mjs';
import { COUNTRIES, toEur, round2 } from './countries.mjs';
import { categorize } from './categories.mjs';

// Argument names for the idealo tools. Adjust here if `npm run tools` shows different ones.
export const TOOL_ARGS = {
  search: (query, country) => ({ query, marketplace: country === 'UK' ? 'GB' : country }),
  history: (productRef) => ({ productRef }),
};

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
  const currency = first(raw, ['price.currency', 'currency', 'lowestPrice.currency']) || (country === 'UK' ? 'GBP' : 'EUR');
  const price = readPrice(first(raw, ['lowestPrice', 'minPrice', 'price', 'bestPrice', 'priceFrom', 'offers.minPrice']));
  return {
    id: String(first(raw, ['productId', 'id', 'idealoProductId', 'product.id']) ?? ''),
    ref: first(raw, ['productRef', 'ref', 'reference']),
    title: first(raw, ['title', 'name', 'productName', 'product.title']) || '',
    idealoCategory: first(raw, ['categoryName', 'category.name', 'category', 'productCategory']),
    image: first(raw, ['imageUrl', 'image', 'images.0', 'thumbnail']),
    url: first(raw, ['url', 'productUrl', 'link']),
    offers: Number(first(raw, ['totalOfferCount', 'offerCount', 'offers.count', 'numberOfOffers']) ?? 0) || 0,
    price: price == null ? null : toEur(price, currency),
    currency,
  };
}

export function readHistory(result) {
  const points = findList(result).length ? findList(result) : first(result, ['history', 'priceHistory', 'points', 'dataPoints']) || [];
  const series = [];
  for (const p of Array.isArray(points) ? points : []) {
    const date = first(p, ['date', 'day', 'timestamp', 'time']);
    const price = readPrice(first(p, ['price', 'minPrice', 'lowestPrice', 'value']));
    if (!date || price == null) continue;
    series.push([new Date(date).toISOString().slice(0, 10), round2(price)]);
  }
  series.sort((a, b) => a[0].localeCompare(b[0]));
  const stats = first(result, ['statistics', 'stats']) || {};
  return {
    series,
    changePct: readPrice(first(stats, ['changePercent', 'percentageChange', 'priceChangePercent', 'change'])),
    min: readPrice(first(stats, ['min', 'minPrice', 'lowest'])),
    max: readPrice(first(stats, ['max', 'maxPrice', 'highest'])),
    avg: readPrice(first(stats, ['avg', 'average', 'avgPrice', 'mean'])),
  };
}

export async function search(query, country) {
  return findList(await callTool('search_products', TOOL_ARGS.search(query, country))).map((r) => readOffer(r, country));
}

/**
 * Look a product up in all six marketplaces (6 searches + 1 history = 7 calls).
 * Countries are matched on idealo's shared product id; if an id is missing we
 * fall back to an exact title match.
 */
export async function lookupProduct(query, { today = new Date() } = {}) {
  const de = (await search(query, 'DE'))[0];
  if (!de) return null;
  const prices = { DE: { price: de.price, offers: de.offers, url: de.url } };
  for (const c of COUNTRIES) {
    if (c.code === 'DE') continue;
    try {
      const hits = await search(de.title || query, c.code);
      const match = hits.find((h) => (de.id && h.id === de.id) || h.title.toLowerCase() === de.title.toLowerCase());
      if (match && match.price != null) prices[c.code] = { price: match.price, offers: match.offers, url: match.url };
    } catch (err) {
      console.warn(`  ${c.code}: ${err.message}`);
    }
  }
  let history = { series: [] };
  if (de.ref) {
    try {
      history = readHistory(await callTool('get_product_price_history', TOOL_ARGS.history(de.ref)));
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
