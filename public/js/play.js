import { api, esc, follow, countdown } from './common.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
let meta = null;
let me = null; // { code, playerId }
let stopTimer = () => {};
let lastKey = '';
let live = null;

const store = {
  get() {
    try {
      return JSON.parse(sessionStorage.getItem('snag-player') || 'null');
    } catch {
      return null;
    }
  },
  set(v) {
    try {
      sessionStorage.setItem('snag-player', JSON.stringify(v));
    } catch {
      /* private mode: a reload means joining again */
    }
  },
  clear() {
    try {
      sessionStorage.removeItem('snag-player');
    } catch {
      /* ignore */
    }
  },
};

function joinForm(error = '') {
  let avatar = meta.avatars[Math.floor(Math.random() * meta.avatars.length)];
  let colour = meta.colours[Math.floor(Math.random() * meta.colours.length)];
  app.innerHTML = `
    <a class="logo" href="/"><span class="logo-tag" aria-hidden="true"></span>Snag</a>
    <h1 style="font-size:2.4rem">Join the game</h1>
    <form id="join" class="detail">
      <div>
        <label for="code">Game code</label>
        <input type="text" id="code" maxlength="4" autocomplete="off" autocapitalize="characters" inputmode="text" value="${esc(params.get('code') || '')}" required>
      </div>
      <div>
        <label for="name">Your name</label>
        <input type="text" id="name" maxlength="16" autocomplete="nickname" required>
      </div>
      <div>
        <label id="ava-l">Character</label>
        <div class="pick" role="group" aria-labelledby="ava-l" id="avatars">
          ${meta.avatars.map((a) => `<button type="button" data-a="${a}" aria-pressed="${a === avatar}" aria-label="${a}">${a}</button>`).join('')}
        </div>
      </div>
      <div>
        <label id="col-l">Colour</label>
        <div class="pick pick-colours" role="group" aria-labelledby="col-l" id="colours">
          ${meta.colours.map((c) => `<button type="button" data-c="${c}" style="--sw:${c}" aria-pressed="${c === colour}" aria-label="Colour ${c}"></button>`).join('')}
        </div>
      </div>
      <p class="err" id="join-err">${esc(error)}</p>
      <button class="btn btn-tag" style="min-height:56px;font-size:1.15rem">Join</button>
    </form>`;
  const pick = (box, attr, set) => box.addEventListener('click', (e) => {
    const b = e.target.closest(`[${attr}]`);
    if (!b) return;
    set(b.getAttribute(attr));
    for (const x of box.children) x.setAttribute('aria-pressed', x === b);
  });
  pick(app.querySelector('#avatars'), 'data-a', (v) => (avatar = v));
  pick(app.querySelector('#colours'), 'data-c', (v) => (colour = v));
  const codeInput = app.querySelector('#code');
  (codeInput.value ? app.querySelector('#name') : codeInput).focus();
  app.querySelector('#join').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = codeInput.value.trim().toUpperCase();
    try {
      const { playerId } = await api(`/api/rooms/${code}/join`, { name: app.querySelector('#name').value, avatar, colour });
      me = { code, playerId };
      store.set(me);
      play();
    } catch (err) {
      app.querySelector('#join-err').textContent = err.message;
    }
  });
}

function header(s) {
  const p = s.me;
  return `
    <div class="me">
      <span class="who"><span class="avatar" style="--pc:${p.colour}">${p.avatar}</span>${esc(p.name)}</span>
      <span class="pill num">${p.score.toLocaleString('en-GB')} points</span>
    </div>`;
}

function play() {
  live = follow(me.code, me.playerId, (s, err) => {
    if (err || !s?.me) {
      if (err && !/No game/.test(err.message)) return;
      store.clear();
      joinForm('That game has ended or the code is wrong. Join again.');
      return;
    }
    render(s);
  }, { pollMs: meta.pollMs });
}

function render(s) {
  // Avoid re-rendering the same screen (keeps button focus while polling).
  const key = `${s.phase}:${s.index}:${s.me.answered}:${s.me.score}`;
  if (key === lastKey) return;
  lastKey = key;
  stopTimer();

  if (s.phase === 'lobby') {
    app.innerHTML = `${header(s)}<p class="wait">You're in. Watch the big screen; the game starts soon.</p>`;
    return;
  }
  if (s.phase === 'podium') {
    const mine = s.players.find((p) => p.handle === s.me.handle);
    app.innerHTML = `${header(s)}
      <div class="result"><p class="muted">You finished</p><p class="big">#${mine.rank} of ${s.players.length}</p></div>
      <a class="btn" href="/dashboard">See the prices in the dashboard</a>`;
    store.clear();
    return;
  }
  const q = s.question;
  if (s.phase === 'intro') {
    app.innerHTML = `${header(s)}<span class="pill">${q.category.icon} ${esc(q.category.name)}</span><h2 class="q-prompt">${esc(q.prompt)}</h2><p class="wait">Get ready…</p>`;
    return;
  }
  if (s.phase === 'question') {
    if (s.me.answered) {
      app.innerHTML = `${header(s)}<p class="wait">Answer locked in. Waiting for the others…</p>`;
      return;
    }
    app.innerHTML = `${header(s)}
      <div class="timer" aria-hidden="true"><i id="bar"></i></div>
      <h2 class="q-prompt">${esc(q.prompt)}</h2>
      <div class="options">
        ${q.options.map((o) => `<button class="opt" type="button" data-o="${esc(o.id)}">${o.flag ? `<span class="flag" aria-hidden="true">${o.flag}</span>` : ''}<span>${esc(o.label)}</span></button>`).join('')}
      </div>`;
    const bar = app.querySelector('#bar');
    stopTimer = countdown(s.phaseEndsAt, s.serverNow, meta.timing.question, (f) => (bar.style.transform = `scaleX(${f})`));
    app.querySelector('.options').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-o]');
      if (!b) return;
      for (const x of app.querySelectorAll('.opt')) x.disabled = true;
      b.classList.add('is-mine');
      try {
        await api(`/api/rooms/${me.code}/answer`, { playerId: me.playerId, optionId: b.dataset.o });
        navigator.vibrate?.(30);
        live?.refresh();
      } catch (err) {
        app.insertAdjacentHTML('beforeend', `<p class="err">${esc(err.message)}</p>`);
      }
    });
    return;
  }
  // reveal
  const last = s.me.last;
  const rank = s.players.find((p) => p.handle === s.me.handle)?.rank;
  app.innerHTML = `${header(s)}
    <div class="result">
      <p class="big">${!last?.answered ? 'Too slow' : last.correct ? `+${last.points}` : 'Not this time'}</p>
      <p class="muted">${last?.correct ? 'Correct!' : `The answer: ${esc(q.options.find((o) => o.id === q.answer)?.label)}`}</p>
    </div>
    <p>${esc(q.reveal)}</p>
    <p class="muted">You're #${rank} of ${s.players.length}.</p>`;
}

meta = await api('/api/meta');
const saved = store.get();
if (saved?.playerId && (!params.get('code') || params.get('code').toUpperCase() === saved.code)) {
  me = saved;
  play();
} else {
  joinForm();
}
