// Snag web server: static site + dashboard API + live game API. No dependencies.

import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Store } from './src/store.mjs';
import { Rooms, AVATARS, COLOURS, TIMING } from './src/game.mjs';
import { buildQuestions, questionsFor } from './src/questions.mjs';
import { buildHistory, summarise } from './src/history.mjs';
import { CATEGORIES } from './src/categories.mjs';
import { COUNTRIES } from './src/countries.mjs';
import { hasToken, callsMade } from './src/idealo.mjs';
import { lookupProduct } from './src/lookup.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const LIVE_LIMIT = Number(process.env.LIVE_LIMIT || 25);
const ADMIN_KEY = process.env.SNAG_ADMIN_KEY || '';

/**
 * Live idealo lookups spend the server owner's quota, so only the owner may
 * trigger them: either straight from the server machine (not through a proxy
 * or tunnel), or with the SNAG_ADMIN_KEY sent as the x-snag-key header.
 */
export function isOwner(req) {
  const key = String(req.headers['x-snag-key'] || '');
  if (ADMIN_KEY && key.length === ADMIN_KEY.length && timingSafeEqual(Buffer.from(key), Buffer.from(ADMIN_KEY))) return true;
  const proxied = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip', 'forwarded'].some((h) => req.headers[h]);
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  // The Host header must also be local, so a DNS-rebinding page cannot pose as localhost.
  const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const localHost = ['localhost', '127.0.0.1', '::1'].includes(hostname);
  return local && !proxied && localHost && sameOrigin(req);
}

/**
 * Browsers send Origin on cross-site requests. Refuse any request whose
 * Origin is not this server, so other websites cannot drive Snag's API.
 */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GET, curl, tests
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const PAGES = { '/': '/index.html', '/dashboard': '/dashboard.html', '/host': '/host.html', '/play': '/play.html' };

export async function createApp({ store, rooms = new Rooms(), lookup = lookupProduct, liveEnabled = hasToken } = {}) {
  store ||= await Store.load();
  let liveUsed = 0;

  const change30 = (p) => summarise(buildHistory(p, store.snapshots).DE || [], 30)?.changePct ?? null;

  async function live(req, q) {
    if (!isOwner(req)) {
      throw httpError(403, 'Only the person running this server can add products live. Open Snag on the server machine, or add ?key=<SNAG_ADMIN_KEY> to the page address.');
    }
    if (!liveEnabled()) {
      throw httpError(503, 'Live lookups need an idealo sign-in. Run `npm run login` on the server, then restart.');
    }
    if (liveUsed >= LIVE_LIMIT) throw httpError(429, `This server has used its ${LIVE_LIMIT} live lookups. Restart it to reset.`);
    const query = String(q || '').trim().slice(0, 80);
    if (query.length < 2) throw httpError(400, 'Type a product name, for example "Nintendo Switch 2".');
    liveUsed += 1;
    const product = await lookup(query);
    if (!product) throw httpError(404, `idealo found nothing for "${query}". Try a shorter name.`);
    return store.upsert(product);
  }

  const routes = [
    ['GET', /^\/api\/status$/, (req) => ({
      idealo: liveEnabled(),
      canLookup: liveEnabled() && isOwner(req),
      source: store.source,
      products: store.products.length,
      liveLeft: Math.max(0, LIVE_LIMIT - liveUsed),
      calls: callsMade(),
    })],
    ['GET', /^\/api\/meta$/, (req) => ({
      avatars: AVATARS,
      colours: COLOURS,
      timing: TIMING,
      countries: COUNTRIES,
      categories: CATEGORIES.map(({ keywords, ...c }) => c),
      publicUrl: publicUrl(req),
    })],
    ['GET', /^\/api\/catalog$/, (req, url) => store.catalog({
      category: url.searchParams.get('category') || null,
      q: url.searchParams.get('q') || '',
      sort: url.searchParams.get('sort') || 'savings',
    })],
    ['GET', /^\/api\/products\/([^/]+)$/, (req, url, [id]) => {
      const d = store.detail(decodeURIComponent(id), { includeSample: url.searchParams.get('sample') !== '0' });
      if (!d) throw httpError(404, 'No product with that id.');
      return d;
    }],
    ['POST', /^\/api\/lookup$/, async (req, url, m, body) => store.summary(await live(req, body.q))],

    ['POST', /^\/api\/rooms$/, (req, url, m, body) => {
      const categories = Array.isArray(body.categories) ? body.categories.filter((c) => typeof c === 'string') : [];
      const count = Math.min(30, Math.max(3, Number(body.count) || 10));
      const questions = buildQuestions(store.products, { count, change30, categories });
      if (questions.length < 3) {
        throw httpError(400, 'Not enough products in those categories for a game. Pick more categories.');
      }
      const room = rooms.create(questions);
      return { code: room.code, hostToken: room.hostToken, total: questions.length };
    }],
    ['GET', /^\/api\/rooms\/([A-Za-z]{4})\/state$/, (req, url, [code]) => roomOr404(code).view(url.searchParams.get('player'))],
    ['GET', /^\/api\/rooms\/([A-Za-z]{4})\/events$/, (req, url, [code], body, res) => {
      const room = roomOr404(code);
      const player = url.searchParams.get('player');
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      const send = (r) => res.write(`data: ${JSON.stringify(r.view(player))}\n\n`);
      send(room);
      const off = rooms.subscribe(room.code, send);
      const beat = setInterval(() => res.write(': keep-alive\n\n'), 15000);
      req.on('close', () => {
        off();
        clearInterval(beat);
      });
      return STREAMING;
    }],
    ['POST', /^\/api\/rooms\/([A-Za-z]{4})\/join$/, (req, url, [code], body) => ({ playerId: roomOr404(code).join(body) })],
    ['POST', /^\/api\/rooms\/([A-Za-z]{4})\/answer$/, (req, url, [code], body) => {
      roomOr404(code).answer(body.playerId, body.optionId);
      return { ok: true };
    }],
    ['POST', /^\/api\/rooms\/([A-Za-z]{4})\/start$/, (req, url, [code], body) => {
      hostOnly(code, body).start();
      return { ok: true };
    }],
    ['POST', /^\/api\/rooms\/([A-Za-z]{4})\/next$/, (req, url, [code], body) => {
      const room = hostOnly(code, body);
      if (room.phase === 'question') room.reveal();
      else if (room.phase !== 'lobby' && room.phase !== 'podium') room.next();
      return { ok: true };
    }],
    ['POST', /^\/api\/rooms\/([A-Za-z]{4})\/lookup$/, async (req, url, [code], body) => {
      const room = hostOnly(code, body);
      const product = await live(req, body.q);
      const added = room.insertQuestions(questionsFor(product, { change30: change30(product) }));
      return { added, title: product.title };
    }],
  ];

  function roomOr404(code) {
    const room = rooms.get(code);
    if (!room) throw httpError(404, `No game with code ${String(code).toUpperCase()}. Check the code on the big screen.`);
    return room;
  }

  function hostOnly(code, body) {
    const room = roomOr404(code);
    if (body.hostToken !== room.hostToken) throw httpError(403, 'Only the host screen can do that.');
    return room;
  }

  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        for (const [method, pattern, handler] of routes) {
          const m = url.pathname.match(pattern);
          if (!m || req.method !== method) continue;
          if (method === 'POST') {
            // JSON-only POSTs force a CORS preflight, which Snag never approves for other sites.
            if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
              throw httpError(415, 'Send the request as JSON.');
            }
            if (!sameOrigin(req)) throw httpError(403, 'Requests from other websites are not allowed.');
          }
          const body = method === 'POST' ? await readJson(req) : {};
          const out = await handler(req, url, m.slice(1), body, res);
          if (out !== STREAMING) json(res, 200, out);
          return;
        }
        throw httpError(404, 'No such API route.');
      }
      await serveStatic(url.pathname, res);
    } catch (err) {
      const status = err.status || (err.name === 'IdealoError' ? 502 : 400);
      if (!res.headersSent) json(res, status, { error: err.message });
      else res.end();
    }
  });
}

const STREAMING = Symbol('streaming');

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 10_000) throw httpError(413, 'Request too large.');
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'Request body must be JSON.');
  }
}

function publicUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;
}

async function serveStatic(pathname, res) {
  const rel = PAGES[pathname] || pathname;
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) throw httpError(404, 'Not found.');
  try {
    if (!(await stat(file)).isFile()) throw new Error();
  } catch {
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(await readFile(path.join(PUBLIC, 'lost.html')).catch(() => '<p>Page not found. <a href="/">Go to Snag</a></p>'));
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  res.end(await readFile(file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await createApp();
  app.listen(PORT, () => {
    console.log(`Snag running at http://localhost:${PORT}`);
    console.log(`  Dashboard:   http://localhost:${PORT}/dashboard`);
    console.log(`  Big screen:  http://localhost:${PORT}/host`);
    console.log(`  Phones:      http://localhost:${PORT}/play`);
    console.log(hasToken() ? '  idealo: signed in, live lookups on' : '  idealo: not signed in, showing sample prices (run `npm run login`)');
  });
}
