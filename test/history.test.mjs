import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, sampleSeries, summarise, recordSnapshot, thin } from '../src/history.mjs';
import { readOffer, readHistory, slugify, idFromUrl, bestMatch } from '../src/lookup.mjs';
import { parseRpcBody } from '../src/idealo.mjs';

const today = '2026-11-28';
const live = {
  id: 'p1',
  source: 'idealo',
  prices: { DE: { price: 100 }, FR: { price: 95 } },
  history30: { DE: [['2026-11-01', 110], ['2026-11-15', 105]] },
};

test('sample series is deterministic and ends at the anchor price', () => {
  const a = sampleSeries('p1', 'DE', 99.99, today, 730);
  const b = sampleSeries('p1', 'DE', 99.99, today, 730);
  assert.deepEqual(a, b);
  assert.equal(a.length, 730);
  assert.equal(a.at(-1)[0], today);
  assert.equal(a.at(-1)[1], 99.99);
});

test('real points win; sample only fills dates before the first real point', () => {
  const snaps = recordSnapshot({}, live, today);
  const h = buildHistory(live, snaps, { today });
  const de = h.DE;
  const firstReal = de.findIndex((p) => p.s !== 'sample');
  assert.equal(de[firstReal].d, '2026-11-01');
  assert.ok(de.slice(0, firstReal).every((p) => p.s === 'sample' && p.d < '2026-11-01'));
  assert.ok(de.slice(firstReal).every((p) => p.s !== 'sample'));
  assert.equal(de.at(-1).s, 'snapshot');
  assert.equal(de.at(-1).p, 100);
  // Sample backfill joins up with the first real price.
  assert.equal(de[firstReal - 1].d, '2026-10-31');
});

test('summaries ignore sample points when real prices exist', () => {
  const series = [
    { d: '2026-10-01', p: 500, s: 'sample' },
    { d: '2026-11-20', p: 120, s: 'idealo' },
    { d: '2026-11-28', p: 100, s: 'snapshot' },
  ];
  const s = summarise(series, 90, today);
  assert.equal(s.max.p, 120);
  assert.equal(s.from, '2026-11-20');
  assert.equal(s.realOnly, true);
  assert.equal(s.sampleShare, 0.33);
});

test('sample can be switched off', () => {
  const h = buildHistory(live, {}, { today, includeSample: false });
  assert.ok(h.DE.every((p) => p.s === 'idealo'));
  assert.equal(h.FR, undefined);
});

test('summary finds min, max and the buy verdict', () => {
  const series = [
    { d: '2026-11-20', p: 120, s: 'idealo' },
    { d: '2026-11-24', p: 110, s: 'idealo' },
    { d: '2026-11-26', p: 130, s: 'idealo' },
    { d: '2026-11-28', p: 100, s: 'snapshot' },
  ];
  const s = summarise(series, 30, today);
  assert.equal(s.min.p, 100);
  assert.equal(s.max.d, '2026-11-26');
  assert.equal(s.changePct, -16.67);
  assert.equal(s.verdict, 'good');
  assert.equal(s.sampleShare, 0);
});

test('thinning keeps the last 90 days daily', () => {
  const series = sampleSeries('x', 'DE', 50, today, 730).map(([d, p]) => ({ d, p, s: 'sample' }));
  const t = thin(series, today);
  assert.ok(t.length < 250);
  assert.equal(t.filter((p) => p.d >= '2026-08-30').length, 91);
});

test('idealo offers are read defensively and GBP becomes EUR', () => {
  const o = readOffer({ productId: 42, title: 'Thing', price: { amount: 100, currency: 'GBP' }, totalOfferCount: 7 }, 'UK');
  assert.equal(o.id, '42');
  assert.equal(o.price, 117);
  assert.equal(o.offers, 7);
  assert.equal(readOffer({ id: 'a', name: 'B', lowestPrice: '1.299,00 €' }, 'DE').price, 1299);
});

test('idealo history is read from common shapes', () => {
  const h = readHistory({ history: [{ date: '2026-11-02', price: 10 }, { date: '2026-11-01', price: 12 }], statistics: { min: 10, changePercent: -16.7 } });
  assert.deepEqual(h.series, [['2026-11-01', 12], ['2026-11-02', 10]]);
  assert.equal(h.changePct, -16.7);
});

test('MCP SSE responses are parsed', () => {
  const body = 'event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"ok":true}}\n\n';
  assert.deepEqual(parseRpcBody(body, 'text/event-stream', 3).result, { ok: true });
});

test('slugs drop accents', () => assert.equal(slugify('Kärcher K5'), 'karcher-k5'));

test('real idealo search results: id from URL, full name, £ prices', () => {
  const de = readOffer({ productRef: 'pr.x', itemType: 'PRODUCT', name: 'Nintendo Switch 2', nameDelta: 'schwarz', price: '449,00\u00a0€', totalOfferCount: 52, url: 'https://www.idealo.de/preisvergleich/OffersOfProduct/206193299_-switch-2-schwarz-nintendo.html' }, 'DE');
  assert.deepEqual([de.id, de.title, de.name, de.price, de.offers], ['206193299', 'Nintendo Switch 2 schwarz', 'Nintendo Switch 2', 449, 52]);
  const uk = readOffer({ name: 'Nintendo Switch 2', price: '£389.00', url: 'https://www.idealo.co.uk/compare/206193299/nintendo-switch-2-black.html' }, 'UK');
  assert.equal(uk.id, '206193299');
  assert.equal(uk.price, 455.13);
  assert.equal(idFromUrl('https://www.idealo.fr/prix/206193299/nintendo-switch-2-noir.html'), '206193299');
});

test('best match prefers the plain product over bundles', () => {
  const offers = [
    { title: 'Nintendo Switch 2 Mario Kart World + 3 Monate Nintendo Online', price: 499, offers: 19 },
    { title: 'Nintendo Switch 2 schwarz', price: 449, offers: 52 },
    { title: 'Nintendo Switch Mario Kart 8 Deluxe Bundle', price: 279, offers: 7 },
  ];
  assert.equal(bestMatch('Nintendo Switch 2', offers).price, 449);
  const ipad = [
    { title: 'Apple Smart Folio für iPad Air 13 (2024) (M2) (2024) Anthrazit', price: 79, offers: 60 },
    { title: 'Apple iPad Air 11 (2024) M2 128GB WiFi Space Grau', price: 549, offers: 90 },
  ];
  assert.equal(bestMatch('Apple iPad Air M2', ipad).price, 549);
  const pods = [
    { title: 'Apple AirPods Pro 2 linker Ersatz-Ohrhörer', price: 89, offers: 12 },
    { title: 'Apple AirPods Pro 2 (USB-C)', price: 199, offers: 120 },
  ];
  assert.equal(bestMatch('Apple AirPods Pro 2', pods).price, 199);
});

test('real idealo price history (priceTrend) is read', () => {
  const h = readHistory({ priceTrend: {
    history: [
      { dateTime: 1793314799999, price: '548,00 €', dateTimeISO: '2026-10-29T22:59:59.999Z' },
      { dateTime: 1793401199999, price: '546,00 €', dateTimeISO: '2026-10-30T22:59:59.999Z', priceChangePercent: -0.36 },
    ],
    statistics: { minPrice: '499,00\u00a0€', maxPrice: '549,99\u00a0€', avgPrice: '521,42\u00a0€', priceChangePercent: -8.94160583941606 },
  } });
  assert.deepEqual(h.series, [['2026-10-29', 548], ['2026-10-30', 546]]);
  assert.deepEqual([h.min, h.max, h.avg, h.changePct], [499, 549.99, 521.42, -8.94]);
});
