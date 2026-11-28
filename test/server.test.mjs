import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../server.mjs';
import { Store } from '../src/store.mjs';
import { buildSampleBank } from '../src/sample.mjs';

let server;
let base;
const fakeLive = {
  id: 'live-1',
  query: 'Fake Kopfhörer',
  title: 'Fake Kopfhörer X',
  category: 'tv-audio',
  categoryMatchedBy: 'title',
  prices: { DE: { price: 100, offers: 20 }, AT: { price: 90, offers: 5 }, FR: { price: 110, offers: 8 } },
  history30: { DE: [['2026-11-01', 120]] },
  stats30: {},
  fetchedAt: new Date().toISOString(),
  source: 'idealo',
};

before(async () => {
  const store = new Store({ bank: buildSampleBank() });
  server = await createApp({ store, lookup: async () => ({ ...fakeLive }), liveEnabled: () => true });
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = (p) => fetch(base + p).then(async (r) => ({ status: r.status, body: await r.json() }));
const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('catalog filters by category', async () => {
  const all = await get('/api/catalog');
  assert.equal(all.status, 200);
  assert.equal(all.body.source, 'sample');
  const gaming = await get('/api/catalog?category=gaming');
  assert.ok(gaming.body.products.length > 0);
  assert.ok(gaming.body.products.every((p) => p.category === 'gaming'));
  assert.equal(gaming.body.categories.length, all.body.categories.length);
});

test('product detail has 2-year ranges and a country comparison', async () => {
  const { body } = await get('/api/catalog');
  const d = await get(`/api/products/${body.products[0].id}`);
  assert.equal(d.status, 200);
  assert.ok(d.body.ranges['2y'].DE.from <= d.body.ranges['1y'].DE.from);
  assert.ok(d.body.comparison[0].cheapest);
  assert.ok(d.body.history.DE.length > 100);
  assert.equal((await get('/api/products/nope')).status, 404);
});

test('live lookup adds a product with real history and sample backfill', async () => {
  const r = await post('/api/lookup', { q: 'Fake Kopfhörer' });
  assert.equal(r.status, 200);
  assert.equal(r.body.category, 'tv-audio');
  const d = await get('/api/products/live-1');
  const de = d.body.history.DE;
  assert.ok(de.some((p) => p.s === 'idealo'));
  assert.ok(de.some((p) => p.s === 'sample'));
  assert.equal(de.at(-1).s, 'snapshot');
  assert.equal((await get('/api/status')).body.source, 'mixed');
});

test('a room can be created, joined, started and answered over HTTP', async () => {
  const room = await post('/api/rooms', { categories: ['kitchen', 'home'], count: 5 });
  assert.equal(room.status, 200);
  const { code, hostToken } = room.body;
  const join = await post(`/api/rooms/${code}/join`, { name: 'Zoe', avatar: '🐼' });
  const pid = join.body.playerId;
  assert.equal((await post(`/api/rooms/${code}/start`, { hostToken: 'wrong' })).status, 403);
  assert.equal((await post(`/api/rooms/${code}/start`, { hostToken })).status, 200);
  const s = await get(`/api/rooms/${code}/state?player=${pid}`);
  assert.equal(s.body.phase, 'intro');
  assert.ok(['kitchen', 'home', 'mixed'].includes(s.body.question.category.slug));
  assert.ok(s.body.players.every((p) => !('id' in p)), 'secret player ids must not be public');
  assert.equal(s.body.question.answer, undefined);
  assert.equal((await post(`/api/rooms/${code}/answer`, { playerId: pid, optionId: 'x' })).status, 400);
  assert.equal((await get('/api/rooms/ZZZZ/state')).status, 404);
});

test('live lookup is refused when the request comes through a proxy', async () => {
  const r = await fetch(`${base}/api/lookup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
    body: JSON.stringify({ q: 'Anything' }),
  });
  assert.equal(r.status, 403);
  const s = await fetch(`${base}/api/status`, { headers: { 'cf-connecting-ip': '203.0.113.9' } }).then((x) => x.json());
  assert.equal(s.canLookup, false);
});

test('cross-site and non-JSON requests are refused', async () => {
  const evil = await fetch(`${base}/api/lookup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ q: 'Anything' }),
  });
  assert.equal(evil.status, 403);
  const plain = await fetch(`${base}/api/lookup`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"q":"x"}' });
  assert.equal(plain.status, 415);
  // fetch() ignores a custom Host header, so use http.request for the DNS-rebinding case.
  const rebind = await new Promise((resolve, reject) => {
    http.get(`${base}/api/status`, { headers: { host: 'attacker.example' } }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => resolve(JSON.parse(raw)));
    }).on('error', reject);
  });
  assert.equal(rebind.canLookup, false);
});

test('too few products in the picked categories is refused clearly', async () => {
  const r = await post('/api/rooms', { categories: ['does-not-exist'] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Not enough products/);
});

test('pages are served and paths cannot escape public/', async () => {
  for (const p of ['/', '/dashboard', '/host', '/play', '/css/snag.css']) {
    assert.equal((await fetch(base + p)).status, 200, p);
  }
  assert.equal((await fetch(`${base}/..%2fserver.mjs`)).status, 404);
});
