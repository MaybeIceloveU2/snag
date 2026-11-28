// Shared helpers for every Snag page.

// An admin key in the address (?key=…) unlocks live idealo lookups through a tunnel.
// It is kept for this tab only and removed from the visible address.
const KEY = (() => {
  try {
    const url = new URL(location.href);
    const fromUrl = url.searchParams.get('key');
    if (fromUrl) {
      sessionStorage.setItem('snag-key', fromUrl);
      url.searchParams.delete('key');
      history.replaceState(null, '', url);
    }
    return sessionStorage.getItem('snag-key') || '';
  } catch {
    return '';
  }
})();

export async function api(path, body) {
  const headers = KEY ? { 'x-snag-key': KEY } : {};
  const res = await fetch(path, body === undefined
    ? { cache: 'no-store', headers }
    : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data;
}

const eurFmt = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const eur0Fmt = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
export const eur = (n) => (n == null ? '–' : eurFmt.format(n));
export const eur0 = (n) => (n == null ? '–' : eur0Fmt.format(n));
export const pct = (n, digits = 1) => (n == null ? '–' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`);
export const trend = (n) => (n == null ? '' : n < 0 ? 'down' : n > 0 ? 'up' : '');

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const day = (iso) => dateFmt.format(new Date(`${iso}T00:00:00Z`));

/** Only idealo's own https pages and images may be linked or shown. */
export function idealoUrl(url, kind = 'page') {
  try {
    const u = new URL(url);
    const ok = kind === 'image'
      ? u.protocol === 'https:' && u.hostname === 'cdn.idealo.com'
      : u.protocol === 'https:' && /^www\.idealo\.(de|at|fr|it|es|co\.uk)$/.test(u.hostname);
    return ok ? u.href : null;
  } catch {
    return null;
  }
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/**
 * Follow a room's state. Uses Server-Sent Events, and falls back to polling
 * every 0.7 s if no event arrives (proxies such as Cloudflare quick tunnels
 * buffer the stream).
 */
export function follow(code, playerId, onState) {
  let version = -1;
  let pollTimer = null;
  let gotEvent = false;
  const q = playerId ? `?player=${encodeURIComponent(playerId)}` : '';
  const handle = (s) => {
    if (s.version === version && s.phase !== 'question') return;
    version = s.version;
    onState(s);
  };
  const poll = async () => {
    try {
      handle(await api(`/api/rooms/${code}/state${q}`));
    } catch (err) {
      onState(null, err);
    }
    pollTimer = setTimeout(poll, 700);
  };
  const es = new EventSource(`/api/rooms/${code}/events${q}`);
  es.onmessage = (e) => {
    gotEvent = true;
    handle(JSON.parse(e.data));
  };
  es.onerror = () => {
    if (!pollTimer) {
      es.close();
      poll();
    }
  };
  // If the first event has not arrived after 2.5 s, a proxy is probably buffering.
  setTimeout(() => {
    if (!gotEvent && !pollTimer) {
      es.close();
      poll();
    }
  }, 2500);
  return () => {
    es.close();
    clearTimeout(pollTimer);
  };
}

/** Run `fn(fraction)` every frame until `endsAt` (server time). */
export function countdown(endsAt, serverNow, total, fn) {
  const skew = Date.now() - serverNow;
  let raf;
  const tick = () => {
    const left = Math.max(0, endsAt + skew - Date.now());
    fn(left / total, left);
    if (left > 0) raf = requestAnimationFrame(tick);
  };
  tick();
  return () => cancelAnimationFrame(raf);
}
