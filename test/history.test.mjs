import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHistory, sampleSeries, summarise, recordSnapshot, thin } from '../src/history.mjs';
import { readOffer, readHistory, slugify } from '../src/lookup.mjs';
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
