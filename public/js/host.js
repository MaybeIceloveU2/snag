import { api, esc, follow, countdown, idealoUrl } from './common.js';

const stage = document.getElementById('stage');
const tools = document.getElementById('tools');
let room = null; // { code, hostToken }
let meta = null;
let status = null;
let stopTimer = () => {};
let live = null;
const picked = new Set();
let count = 10;

const saved = (() => {
  try {
    return JSON.parse(sessionStorage.getItem('snag-host') || 'null');
  } catch {
    return null;
  }
})();

function remember() {
  try {
    sessionStorage.setItem('snag-host', JSON.stringify(room));
  } catch {
    /* private mode: the host just cannot reload mid-game */
  }
}

// ---------- setup ----------

async function setup() {
  const catalog = await api('/api/catalog');
  const cats = catalog.categories.filter((c) => c.count);
  stage.innerHTML = `
    <div>
      <h1 style="font-size:clamp(2.2rem,5vw,3.8rem)">Host a price quiz</h1>
      <p class="muted" style="margin-top:.75rem;max-width:56ch">Pick what the questions are about. Leave everything unselected to use all ${catalog.totals.products} products.${
        catalog.source === 'sample' ? ' You are using sample prices.' : ''
      }</p>
    </div>
    <div class="panel">
      <h2>Categories</h2>
      <div class="chips" id="cat-chips">
        ${cats.map((c) => `<button type="button" class="chip" data-cat="${c.slug}" aria-pressed="${picked.has(c.slug)}">${c.icon} ${esc(c.name)} <span class="count">${c.count}</span></button>`).join('')}
      </div>
    </div>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Number of questions">
        ${[5, 10, 15].map((n) => `<button type="button" data-count="${n}" aria-pressed="${n === count}">${n} questions</button>`).join('')}
      </div>
      <button class="btn btn-tag" id="create" type="button">Open the lobby</button>
      <span class="toast" id="setup-msg"></span>
    </div>`;
  stage.querySelector('#cat-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    if (picked.has(b.dataset.cat)) picked.delete(b.dataset.cat);
    else picked.add(b.dataset.cat);
    b.setAttribute('aria-pressed', picked.has(b.dataset.cat));
  });
  stage.querySelector('.seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-count]');
    if (!b) return;
    count = Number(b.dataset.count);
    for (const x of stage.querySelectorAll('[data-count]')) x.setAttribute('aria-pressed', x === b);
  });
  stage.querySelector('#create').addEventListener('click', async () => {
    try {
      room = await api('/api/rooms', { categories: [...picked], count });
      remember();
      start();
    } catch (err) {
      const m = stage.querySelector('#setup-msg');
      m.textContent = err.message;
      m.className = 'toast err';
    }
  });
}

// ---------- game ----------

function start() {
  tools.hidden = false;
  if (!status.canLookup) {
    document.getElementById('live-btn').disabled = true;
    document.getElementById('live-q').placeholder = status.idealo
      ? 'Live lookups: open with ?key=<SNAG_ADMIN_KEY>'
      : 'Live lookups need an idealo sign-in (npm run login)';
  }
  live = follow(room.code, null, (s, err) => {
    if (err) {
      if (/No game/.test(err.message)) {
        try { sessionStorage.removeItem('snag-host'); } catch { /* ignore */ }
        location.reload();
      }
      return;
    }
    render(s);
  }, { pollMs: meta.pollMs });
}

function joinUrl() {
  return `${meta.publicUrl}/play?code=${room.code}`;
}

function qrMarkup(text) {
  if (typeof window.qrcode !== 'function') return `<p style="color:#1f2a6b;font-size:.8rem;word-break:break-all">${esc(text)}</p>`;
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

function players(list) {
  if (!list.length) return '<p class="muted">Waiting for players to join…</p>';
  return `<div class="players">${list
    .map((p) => `<span class="player"><span class="avatar" style="--pc:${p.colour}">${p.avatar}</span>${esc(p.name)}</span>`)
    .join('')}</div>`;
}

function standings(list, limit = 8) {
  return `<div class="standings">${list
    .slice(0, limit)
    .map((p) => `
      <div class="standing">
        <span class="num">${p.rank}</span>
        <span class="avatar" style="--pc:${p.colour}">${p.avatar}</span>
        <span>${esc(p.name)}${p.streak >= 3 ? ` <span title="${p.streak} right in a row">🔥</span>` : ''}</span>
        <span class="pts">${p.score.toLocaleString('en-GB')}</span>
      </div>`)
    .join('')}</div>`;
}

function render(s) {
  stopTimer();
  if (s.phase === 'lobby') {
    stage.innerHTML = `
      <div class="lobby">
        <div class="panel">
          <p class="muted">Join on your phone at <b>${esc(meta.publicUrl.replace(/^https?:\/\//, ''))}/play</b> with code</p>
          <div class="join-card" style="margin-top:.5rem">
            <span class="code">${s.code}</span>
            <div class="qr" aria-label="QR code to join">${qrMarkup(joinUrl())}</div>
          </div>
        </div>
        <div class="detail">
          <h2>${s.players.length} ${s.players.length === 1 ? 'player' : 'players'}</h2>
          ${players(s.players)}
          <div class="toolbar">
            <button class="btn btn-tag" id="go" type="button" ${s.players.length ? '' : 'disabled'}>Start the game</button>
            <span class="muted">${s.total} questions</span>
          </div>
        </div>
      </div>`;
    stage.querySelector('#go').addEventListener('click', () => api(`/api/rooms/${room.code}/start`, { hostToken: room.hostToken }).then(() => live?.refresh()).catch(alertErr));
    return;
  }

  if (s.phase === 'podium') {
    const top = s.players.slice(0, 3);
    const order = [top[1], top[0], top[2]].filter(Boolean);
    stage.innerHTML = `
      <h1 style="text-align:center;font-size:clamp(2.2rem,5vw,4rem)">${top[0] ? `${esc(top[0].name)} wins` : 'Game over'}</h1>
      <div class="podium">
        ${order.map((p) => `
          <div class="step r${p.rank}">
            <span class="avatar" style="--pc:${p.colour}">${p.avatar}</span>
            <b>${esc(p.name)}</b>
            <span class="num">${p.score.toLocaleString('en-GB')}</span>
            <div class="block">${p.rank}</div>
          </div>`).join('')}
      </div>
      <div style="display:flex;justify-content:center;gap:.75rem;flex-wrap:wrap">
        <button class="btn btn-tag" id="again" type="button">Play again</button>
        <a class="btn" href="/dashboard">See the prices in the dashboard</a>
      </div>`;
    tools.hidden = true;
    stage.querySelector('#again').addEventListener('click', () => {
      try { sessionStorage.removeItem('snag-host'); } catch { /* ignore */ }
      location.reload();
    });
    return;
  }

  const q = s.question;
  const revealed = s.phase === 'reveal';
  const totalVotes = revealed ? Object.values(q.counts || {}).reduce((a, b) => a + b, 0) : 0;
  stage.innerHTML = `
    <div class="q-meta">
      <span class="pill">${q.category.icon} ${esc(q.category.name)}</span>
      <span class="muted num">Question ${s.index + 1} of ${s.total}${q.sample ? ' · sample prices' : ''}</span>
    </div>
    <div class="timer" aria-hidden="true"><i id="bar"></i></div>
    <div class="q-head">
      ${idealoUrl(q.image, 'image') ? `<img class="product-img" src="${esc(idealoUrl(q.image, 'image'))}" alt="" width="140" height="140">` : ''}
      <h2 class="q-prompt">${esc(q.prompt)}</h2>
    </div>
    ${s.phase === 'intro' ? '<p class="muted">Get ready…</p>' : `
    <div class="options">
      ${q.options.map((o) => `
        <div class="opt ${revealed ? (o.id === q.answer ? 'is-right' : 'is-wrong') : ''}">
          ${o.flag ? `<span class="flag" aria-hidden="true">${o.flag}</span>` : ''}
          <span>${esc(o.label)}</span>
          ${revealed ? `<span class="votes">${q.counts?.[o.id] || 0}</span>` : ''}
        </div>`).join('')}
    </div>`}
    ${revealed ? `
      <p class="reveal-line"><b>${esc(q.reveal)}</b></p>
      ${q.detail ? `<div class="detail-list">${q.detail.map((d) => `<span>${esc(d.label)} <b>${esc(d.value)}</b></span>`).join('')}</div>` : ''}
      ${standings(s.players, 5)}
      <p class="muted">${totalVotes} of ${s.players.length} answered.</p>` : `<p class="muted num">${s.answered} of ${s.players.length} answered</p>`}`;

  const bar = stage.querySelector('#bar');
  const total = s.phase === 'intro' ? meta.timing.intro : s.phase === 'question' ? meta.timing.question : meta.timing.reveal;
  if (s.phaseEndsAt) stopTimer = countdown(s.phaseEndsAt, s.serverNow, total, (f) => (bar.style.transform = `scaleX(${f})`));
}

function alertErr(err) {
  document.getElementById('live-msg').textContent = err.message;
}

document.getElementById('skip').addEventListener('click', () => api(`/api/rooms/${room.code}/next`, { hostToken: room.hostToken }).then(() => live?.refresh()).catch(alertErr));
document.getElementById('live').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('live-q');
  const msg = document.getElementById('live-msg');
  const q = input.value.trim();
  if (!q) return;
  msg.textContent = `Asking idealo about “${q}”…`;
  msg.className = 'toast';
  try {
    const r = await api(`/api/rooms/${room.code}/lookup`, { hostToken: room.hostToken, q });
    msg.textContent = `${r.added} questions about ${r.title} come next.`;
    input.value = '';
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'toast err';
  }
});

// ---------- boot ----------

[meta, status] = await Promise.all([api('/api/meta'), api('/api/status')]);
if (saved?.code) {
  room = saved;
  start();
} else {
  setup().catch((err) => (stage.innerHTML = `<p class="err">${esc(err.message)}</p>`));
}
