// Turn products into quiz questions.
// Every question has 2–6 options, exactly one correct answer, and a reveal
// line that teaches something about the price. Products found in fewer than
// 3 countries, and any question whose answer would be a tie, are refused.

import { COUNTRIES } from './countries.mjs';
import { getCategory } from './categories.mjs';

const COUNTRY = Object.fromEntries(COUNTRIES.map((c) => [c.code, c]));
const eur = (n) => `€${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function base(product, type) {
  const cat = getCategory(product.category);
  return {
    id: `${type}:${product.id}`,
    type,
    productId: product.id,
    title: product.title,
    image: product.image || null,
    category: { slug: cat.slug, name: cat.name, icon: cat.icon },
    sample: product.source === 'sample',
  };
}

export function cheaperWhere(product) {
  const rows = Object.entries(product.prices).filter(([, v]) => v?.price != null);
  if (rows.length < 3) return null;
  const prices = rows.map(([, v]) => v.price);
  const min = Math.min(...prices);
  if (prices.filter((p) => p === min).length > 1) return null;
  const sorted = [...rows].sort((a, b) => a[1].price - b[1].price);
  const [winCode, win] = sorted[0];
  const [, dearest] = sorted[sorted.length - 1];
  return {
    ...base(product, 'cheaper-where'),
    prompt: `Where is the ${product.title} cheapest?`,
    options: rows.map(([code]) => ({ id: code, label: COUNTRY[code].name, flag: COUNTRY[code].flag })),
    answer: winCode,
    reveal: `${COUNTRY[winCode].flag} ${COUNTRY[winCode].name}: ${eur(win.price)}. That is ${eur(dearest.price - win.price)} less than the most expensive country.`,
    detail: sorted.map(([code, v]) => ({ label: `${COUNTRY[code].flag} ${code}`, value: eur(v.price) })),
  };
}

export function guessPrice(product, rand) {
  const price = product.prices.DE?.price;
  if (price == null) return null;
  const factors = shuffle([0.62, 0.78, 1.28, 1.5, 1.85], rand).slice(0, 3);
  const round = (n) => (n >= 100 ? Math.round(n / 10) * 10 - 1 : Math.round(n) - 0.01);
  const decoys = factors.map((f) => round(price * f));
  if (new Set([...decoys, price]).size < 4) return null;
  const options = shuffle([price, ...decoys], rand).map((p, i) => ({ id: String(i), label: eur(p), value: p }));
  return {
    ...base(product, 'guess-price'),
    prompt: `What is the lowest price for the ${product.title} on idealo.de?`,
    options: options.map(({ id, label }) => ({ id, label })),
    answer: options.find((o) => o.value === price).id,
    reveal: `${eur(price)} from ${product.prices.DE.offers || 'several'} shops.`,
  };
}

export function buyOrWait(product, change30) {
  if (change30 == null) return null;
  const answer = change30 <= -3 ? 'dropped' : change30 >= 3 ? 'rose' : 'steady';
  const advice = {
    dropped: 'Prices have been falling, so today is a good time to buy.',
    rose: 'It got more expensive recently, so waiting could pay off.',
    steady: 'The price has hardly moved; there is no rush either way.',
  }[answer];
  return {
    ...base(product, 'buy-or-wait'),
    prompt: `Buy now or wait? How did the ${product.title} price move in the last 30 days?`,
    options: [
      { id: 'dropped', label: 'Dropped 3% or more', flag: '📉' },
      { id: 'steady', label: 'Stayed within 3%', flag: '➖' },
      { id: 'rose', label: 'Rose 3% or more', flag: '📈' },
    ],
    answer,
    reveal: `${change30 > 0 ? '+' : ''}${change30.toFixed(1)}% in 30 days. ${advice}`,
  };
}

export function countShops(product, rand) {
  const n = product.prices.DE?.offers;
  if (!n || n < 4) return null;
  const buckets = [
    [1, 9],
    [10, 49],
    [50, 149],
    [150, Infinity],
  ];
  const label = ([lo, hi]) => (hi === Infinity ? `${lo} or more` : `${lo}–${hi}`);
  const idx = buckets.findIndex(([lo, hi]) => n >= lo && n <= hi);
  void rand;
  return {
    ...base(product, 'count-shops'),
    prompt: `How many shops sell the ${product.title} on idealo.de?`,
    options: buckets.map((b, i) => ({ id: String(i), label: label(b) })),
    answer: String(idx),
    reveal: `${n} shops. More shops usually means more competition on price.`,
  };
}

export function mostExpensive(products, rand) {
  const pool = products.filter((p) => p.prices.DE?.price != null);
  if (pool.length < 4) return null;
  const four = shuffle(pool, rand).slice(0, 4);
  const prices = four.map((p) => p.prices.DE.price);
  const max = Math.max(...prices);
  if (prices.filter((p) => p === max).length > 1) return null;
  const top = four.find((p) => p.prices.DE.price === max);
  // Nothing shown before the reveal may point at the winner: use the shared
  // category only if all four share it, and no image or product id.
  const cats = new Set(four.map((p) => p.category));
  const shared = cats.size === 1 ? getCategory([...cats][0]) : null;
  return {
    ...base(four[0], 'most-expensive'),
    productId: null,
    image: null,
    category: shared ? { slug: shared.slug, name: shared.name, icon: shared.icon } : { slug: 'mixed', name: 'Mixed', icon: '🛒' },
    sample: four.some((p) => p.source === 'sample'),
    id: `most-expensive:${four.map((p) => p.id).sort().join('+')}`,
    title: 'Four products',
    prompt: 'Which one costs the most on idealo.de?',
    options: four.map((p) => ({ id: p.id, label: p.title, flag: getCategory(p.category).icon })),
    answer: top.id,
    reveal: `${top.title}: ${eur(max)}.`,
    detail: four
      .sort((a, b) => b.prices.DE.price - a.prices.DE.price)
      .map((p) => ({ label: p.title, value: eur(p.prices.DE.price) })),
  };
}

export function makeRand(seed = Date.now()) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/**
 * Build a game of `count` questions from `products`, mixing types.
 * @param {(p: object) => number|null} change30 - 30-day % change per product
 */
export function buildQuestions(products, { count = 10, seed, change30 = () => null, categories = null } = {}) {
  const rand = makeRand(seed);
  const pool = shuffle(
    categories?.length ? products.filter((p) => categories.includes(p.category)) : products,
    rand,
  );
  const makers = [
    (p) => cheaperWhere(p),
    (p) => guessPrice(p, rand),
    (p) => buyOrWait(p, change30(p)),
    (p) => countShops(p, rand),
    () => mostExpensive(pool, rand),
  ];
  const out = [];
  const used = new Set();
  let turn = 0;
  for (let guard = 0; out.length < count && guard < count * 20; guard++) {
    const product = pool[guard % Math.max(pool.length, 1)];
    if (!product) break;
    const q = makers[turn % makers.length](product);
    turn += 1;
    if (q && !used.has(q.id)) {
      used.add(q.id);
      out.push(q);
    }
  }
  return out;
}

/** Questions for one product the host just looked up live. */
export function questionsFor(product, { change30 = null, seed } = {}) {
  const rand = makeRand(seed);
  return [cheaperWhere(product), guessPrice(product, rand), buyOrWait(product, change30)].filter(Boolean);
}
