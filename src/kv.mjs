// Tiny hash store used by the game. Three implementations, same methods:
//   MemoryStore    — one Node process (local `npm start`, tests)
//   UpstashStore   — Upstash Redis over its REST API
//   SupabaseStore  — a Supabase (Postgres) table over its REST API
// None needs a dependency.
//
// Environment variables:
//   Redis:    KV_REST_API_URL + KV_REST_API_TOKEN (Vercel's Upstash integration)
//             or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
//   Supabase: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (run supabase/schema.sql first)

export class MemoryStore {
  constructor() {
    this.data = new Map();
    this.expiry = new Map();
  }

  #hash(key) {
    const exp = this.expiry.get(key);
    if (exp && exp < Date.now()) {
      this.data.delete(key);
      this.expiry.delete(key);
    }
    if (!this.data.has(key)) this.data.set(key, new Map());
    return this.data.get(key);
  }

  async hgetall(key) {
    return Object.fromEntries(this.#hash(key));
  }

  async hset(key, field, value) {
    this.#hash(key).set(field, value);
  }

  async hsetnx(key, field, value) {
    const h = this.#hash(key);
    if (h.has(field)) return false;
    h.set(field, value);
    return true;
  }

  async expire(key, seconds) {
    this.expiry.set(key, Date.now() + seconds * 1000);
  }
}

export class UpstashStore {
  constructor({ url, token }) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
  }

  async command(...args) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(`Game storage error: ${data.error || res.status}`);
    return data.result;
  }

  async hgetall(key) {
    const flat = (await this.command('HGETALL', key)) || [];
    const out = {};
    for (let i = 0; i < flat.length; i += 2) out[flat[i]] = flat[i + 1];
    return out;
  }

  async hset(key, field, value) {
    await this.command('HSET', key, field, value);
  }

  async hsetnx(key, field, value) {
    return (await this.command('HSETNX', key, field, value)) === 1;
  }

  async expire(key, seconds) {
    await this.command('EXPIRE', key, String(seconds));
  }
}

export class SupabaseStore {
  constructor({ url, key, table = 'snag_room_fields' }) {
    this.base = `${url.replace(/\/$/, '')}/rest/v1/${table}`;
    this.key = key;
  }

  async request(query, { method = 'GET', body, prefer } = {}) {
    const headers = { apikey: this.key, authorization: `Bearer ${this.key}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (prefer) headers.prefer = prefer;
    const res = await fetch(`${this.base}${query}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 200);
      try {
        msg = JSON.parse(text).message || msg;
      } catch {}
      throw new Error(`Game storage error: ${msg}${res.status === 404 ? ' (did you run supabase/schema.sql?)' : ''}`);
    }
    return text ? JSON.parse(text) : null;
  }

  #room(key) {
    return `room=eq.${encodeURIComponent(key)}`;
  }

  async hgetall(key) {
    const now = encodeURIComponent(new Date().toISOString());
    const rows = await this.request(`?${this.#room(key)}&expires_at=gt.${now}&select=field,value`);
    return Object.fromEntries((rows || []).map((r) => [r.field, r.value]));
  }

  async hset(key, field, value) {
    await this.request('', { method: 'POST', body: { room: key, field, value }, prefer: 'resolution=merge-duplicates,return=minimal' });
  }

  async hsetnx(key, field, value) {
    // Inserts only if (room, field) is new; an ignored duplicate returns no row.
    const rows = await this.request('', {
      method: 'POST',
      body: { room: key, field, value },
      prefer: 'resolution=ignore-duplicates,return=representation',
    });
    return Array.isArray(rows) && rows.length === 1;
  }

  async expire(key, seconds) {
    // Remove finished games first, so an expired row can never be revived below.
    const now = encodeURIComponent(new Date().toISOString());
    await this.request(`?expires_at=lt.${now}`, { method: 'DELETE', prefer: 'return=minimal' });
    const at = new Date(Date.now() + seconds * 1000).toISOString();
    await this.request(`?${this.#room(key)}`, { method: 'PATCH', body: { expires_at: at }, prefer: 'return=minimal' });
  }
}

export function storeFromEnv(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new UpstashStore({ url, token });
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    return new SupabaseStore({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY });
  }
  if (env.VERCEL) {
    // On Vercel each request may hit a different instance, so memory would lose games.
    console.warn('No game storage configured (Redis or Supabase): games will not work reliably.');
  }
  return new MemoryStore();
}
