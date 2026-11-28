import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Readable } from 'node:stream';
import { UpstashStore, MemoryStore, storeFromEnv } from '../src/kv.mjs';
import { Rooms } from '../src/game.mjs';
import { createHandler } from '../server.mjs';
import { Store } from '../src/store.mjs';
import { buildSampleBank } from '../src/sample.mjs';

// A fake Upstash REST endpoint backed by MemoryStore, speaking the same JSON protocol.
async function fakeUpstash() {
  const mem = new MemoryStore();
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const [cmd, key, ...args] = JSON.parse(raw);
    if (req.headers.authorization !== 'Bearer secret') {
      res.writeHead(401).end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    let result;
    if (cmd === 'HGETALL') result = Object.entries(await mem.hgetall(key)).flat();
    else if (cmd === 'HSET') result = (await mem.hset(key, args[0], args[1]), 1);
    else if (cmd === 'HSETNX') result = (await mem.hsetnx(key, args[0], args[1])) ? 1 : 0;
    else if (cmd === 'EXPIRE') result = (await mem.expire(key, Number(args[0])), 1);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result }));
  });
  await new Promise((r) => server.listen(0, r));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('Upstash store speaks the REST protocol and a game runs on it', async () => {
  const { server, url } = await fakeUpstash();
  try {
    const store = new UpstashStore({ url, token: 'secret' });
    assert.equal(await store.hsetnx('k', 'f', 'v'), true);
    assert.equal(await store.hsetnx('k', 'f', 'w'), false);
    assert.deepEqual(await store.hgetall('k'), { f: 'v' });

    const rooms = new Rooms({ store });
    const bank = buildSampleBank();
    const { buildQuestions } = await import('../src/questions.mjs');
    const { code, hostToken } = await rooms.create(buildQuestions(bank.products, { count: 3, seed: 2 }));
    const pid = await rooms.join(code, { name: 'Remote' });
    await rooms.start(code, hostToken);
    const v = await rooms.view(code, pid);
    assert.equal(v.phase, 'intro');
    assert.equal(v.me.name, 'Remote');

    await assert.rejects(new UpstashStore({ url, token: 'wrong' }).hgetall('k'), /Game storage error/);
  } finally {
    server.close();
  }
});

test('Vercel and Upstash environment variables pick the Redis store', () => {
  assert.ok(storeFromEnv({ KV_REST_API_URL: 'https://x.upstash.io', KV_REST_API_TOKEN: 't' }) instanceof UpstashStore);
  assert.ok(storeFromEnv({ UPSTASH_REDIS_REST_URL: 'https://x.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't' }) instanceof UpstashStore);
  assert.ok(storeFromEnv({}) instanceof MemoryStore);
});

test('the handler accepts a body Vercel has already parsed', async () => {
  const handle = await createHandler({
    store: new Store({ bank: buildSampleBank() }),
    rooms: new Rooms({ store: new MemoryStore() }),
    liveEnabled: () => false,
  });
  const req = Object.assign(Readable.from([]), {
    method: 'POST',
    url: '/api/rooms',
    headers: { 'content-type': 'application/json', host: 'snag.vercel.app', 'x-forwarded-for': '203.0.113.5' },
    socket: { remoteAddress: '10.0.0.1' },
    body: { count: 5 },
  });
  const out = await new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(status) {
        this.status = status;
        this.headersSent = true;
        return this;
      },
      end(body) {
        resolve({ status: this.status, body: JSON.parse(body) });
      },
    };
    handle(req, res);
  });
  assert.equal(out.status, 200);
  assert.match(out.body.code, /^[A-Z]{4}$/);
  assert.equal(out.body.total, 5);
});
