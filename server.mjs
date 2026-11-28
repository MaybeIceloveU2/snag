// Snag web server: static site + dashboard API + live game API. No dependencies.

import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Store } from './src/store.mjs';
import { Rooms, AVATARS, COLOURS, TIMING } from './src/game.mjs';
import { storeFromEnv, MemoryStore } from './src/kv.mjs';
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

// How often clients ask for game updates. Serverless hosts cannot hold
// streams open, so every page polls; Redis makes each poll one command.
const POLL_MS = Number(process.env.POLL_MS || 1000);

/** Build the request handler. Used by `npm start` (below) and by Vercel (api/index.mjs). */
export async function createHandler({
  store,
  rooms,
  lookup = lookupProduct,
  liveEnabled = hasToken,
} = {}) {
  store ||= await Store.load();
  rooms ||= new Rooms({ store: storeFromEnv() });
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

  const ROOM = '([A-Za-z]{4})';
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
      pollMs: POLL_MS,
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

    ['POST', /^\/api\/rooms$/, async (req, url, m, body) => {
      const categories = Array.isArray(body.categories) ? body.categories.filter((c) => typeof c === 'string').slice(0, 20) : [];
      const count = Math.min(30, Math.max(3, Number(body.count) || 10));
      const questions = buildQuestions(store.products, { count, change30, categories });
      if (questions.length < 3) {
        throw httpError(400, 'Not enough products in those categories for a game. Pick more categories.');
      }
      const room = await rooms.create(questions);
      return { code: room.code, hostToken: room.hostToken, total: questions.length };
    }],
    ['GET', new RegExp(`^/api/rooms/${ROOM}/state$`), (req, url, [code]) => rooms.view(code, url.searchParams.get('player'))],
    ['POST', new RegExp(`^/api/rooms/${ROOM}/join$`), async (req, url, [code], body) => ({ playerId: await rooms.join(code, body) })],
    ['POST', new RegExp(`^/api/rooms/${ROOM}/answer$`), async (req, url, [code], body) => {
      await rooms.answer(code, body.playerId, body.optionId);
      return { ok: true };
    }],
    ['POST', new RegExp(`^/api/rooms/${ROOM}/start$`), async (req, url, [code], body) => {
      await rooms.start(code, body.hostToken);
      return { ok: true };
    }],
    ['POST', new RegExp(`^/api/rooms/${ROOM}/next$`), async (req, url, [code], body) => {
      await rooms.skip(code, body.hostToken);
      return { ok: true };
    }],
    ['POST', new RegExp(`^/api/rooms/${ROOM}/lookup$`), async (req, url, [code], body) => {
      await rooms.host(code, body.hostToken);
      const product = await live(req, body.q);
      const added = await rooms.insert(code, body.hostToken, questionsFor(product, { change30: change30(product) }));
      return { added, title: product.title };
    }],
  ];

  return async function handle(req, res) {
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
          json(res, 200, await handler(req, url, m.slice(1), body, res));
          return;
        }
        throw httpError(404, 'No such API route.');
      }
      await serveStatic(url.pathname, res);
    } catch (err) {
      const status = err.status || (err.name === 'IdealoError' ? 502 : 500);
      if (status >= 500 && !err.status) console.error(err);
      if (!res.headersSent) json(res, status, { error: err.message });
      else res.end();
    }
  };
}

/** A Node HTTP server with in-memory games, for local use and tests. */
export async function createApp(opts = {}) {
  const handler = await createHandler({ rooms: opts.rooms || new Rooms({ store: storeFromEnv() }), ...opts });
  return http.createServer(handler);
}

export { MemoryStore };

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  // Vercel may have parsed the body already.
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return req.body ? JSON.parse(req.body) : {};
    } catch {
      throw httpError(400, 'Request body must be JSON.');
    }
  }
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
    res.end(await readFile(path.join(PUBLIC, '404.html')).catch(() => '<p>Page not found. <a href="/">Go to Snag</a></p>'));
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  res.end(await readFile(file));
}

// Vercel runs this file as one function for everything that is not a static
// page in public/ (it serves those itself). The handler is built on first use.
let vercelHandler = null;
export default async function vercel(req, res) {
  vercelHandler ||= createHandler();
  return (await vercelHandler)(req, res);
}

if (process.argv[1] === fileURLToPath(import.meta.url) && !process.env.VERCEL) {
  const app = await createApp();
  app.listen(PORT, () => {
    console.log(`Snag running at http://localhost:${PORT}`);
    console.log(`  Dashboard:   http://localhost:${PORT}/dashboard`);
    console.log(`  Big screen:  http://localhost:${PORT}/host`);
    console.log(`  Phones:      http://localhost:${PORT}/play`);
    console.log(hasToken() ? '  idealo: signed in, live lookups on' : '  idealo: not signed in, showing sample prices (run `npm run login`)');
  });
}
