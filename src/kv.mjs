// Tiny hash store used by the game. Two implementations, same methods:
//   MemoryStore  — one Node process (local `npm start`, tests)
//   UpstashStore — Upstash Redis over its REST API (Vercel); no dependencies
//
// Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN;
// Upstash itself uses UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.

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

export function storeFromEnv(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new UpstashStore({ url, token });
  if (env.VERCEL) {
    // On Vercel each request may hit a different instance, so memory would lose games.
    console.warn('No Redis configured (KV_REST_API_URL / KV_REST_API_TOKEN): games will not work reliably.');
  }
  return new MemoryStore();
}
