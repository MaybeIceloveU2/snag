import { api, eur, pct, trend, day, esc, idealoUrl } from './common.js';
import { drawChart } from './chart.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const state = {
  category: params.get('category') || '',
  q: '',
  sort: 'savings',
  id: params.get('id') || '',
  range: '2y',
  hidden: new Set(),
  meta: null,
  status: null,
};
const RANGES = [['30d', 30, '30 days'], ['90d', 90, '3 months'], ['1y', 365, '1 year'], ['2y', 730, '2 years']];
const VERDICT = {
  good: ['Good time to buy', 'Today is in the cheapest quarter of prices for this period.'],
  fair: ['Fair price', 'Today is in the middle of the range for this period.'],
  wait: ['Wait if you can', 'Today is in the most expensive quarter of prices for this period.'],
};

function syncUrl() {
  const p = new URLSearchParams();
  if (state.category) p.set('category', state.category);
  if (state.id) p.set('id', state.id);
  history.replaceState(null, '', `/dashboard${p.size ? `?${p}` : ''}`);
}

function renderCats(categories) {
  const total = categories.reduce((n, c) => n + c.count, 0);
  const all = { slug: '', name: 'All products', de: 'Alle Kategorien', icon: '🗂️', count: total };
  $('cats').innerHTML = [all, ...categories]
    .map((c) => `
      <button class="cat" type="button" data-cat="${c.slug}" aria-pressed="${state.category === c.slug}" ${c.count || !c.slug ? '' : 'disabled'}>
        <span aria-hidden="true">${c.icon}</span>
        <span>${esc(c.name)}<span class="cat-de" lang="de">${esc(c.de)}</span></span>
        <span class="count">${c.count}</span>
      </button>`)
    .join('');
}

function renderOverview(totals, source) {
  const max = Math.max(1, ...Object.values(totals.cheapestCount));
  const countries = state.meta.countries;
  $('winners').innerHTML = countries
    .map((c) => ({ ...c, n: totals.cheapestCount[c.code] || 0 }))
    .sort((a, b) => b.n - a.n)
    .map((c) => `
      <div class="winner">
        <span>${c.flag} ${esc(c.name)}</span>
        <span class="track"><span class="fill" style="width:${(c.n / max) * 100}%; background: var(--c-${c.code})"></span></span>
        <span class="n">${c.n}</span>
      </div>`)
    .join('');
  $('avg-saving').textContent = `${Math.abs(totals.avgSavingPct).toFixed(1)}%`;
  $('avg-saving-note').textContent = `Average saving compared with idealo.de, across ${totals.products} products${source === 'sample' ? ' (sample prices)' : ''}.`;
}

function renderNotice(source) {
  const live = state.status?.idealo;
  if (source === 'sample') {
    $('notice').innerHTML = `<div class="notice"><span aria-hidden="true">🏷️</span><p><b>Sample prices.</b> ${
      live
        ? 'idealo is connected. Add products below, or run <code>npm run bank</code> to replace the sample catalogue.'
        : 'These products are real but their prices are generated examples. Sign in to idealo on the server with <code>npm run login</code>, then run <code>npm run bank</code> for live prices.'
    }</p></div>`;
  } else {
    $('notice').innerHTML = `<div class="notice"><span aria-hidden="true">📈</span><p><b>Live idealo prices.</b> idealo provides the last 30 days of history. Snag records a snapshot each time it fetches, so run <code>npm run snapshot</code> daily to build up the 2-year history. Older dates show dashed sample prices until then.</p></div>`;
  }
}

function renderList(products) {
  const head = `
    <div class="prow phead" role="presentation">
      <span></span><span>Product</span><span style="text-align:right">idealo.de</span><span>Cheapest country</span><span style="text-align:right">30 days</span>
    </div>`;
  if (!products.length) {
    $('plist').innerHTML = `${head}<p class="empty">No products match. Clear the filter or pick another category.</p>`;
    return;
  }
  const catName = Object.fromEntries(state.meta.categories.map((c) => [c.slug, c]));
  $('plist').innerHTML = head + products
    .map((p) => {
      const c = catName[p.category];
      const ch = p.cheapest;
      const cc = state.meta.countries.find((x) => x.code === ch?.code);
      return `
      <button class="prow" role="listitem" data-id="${esc(p.id)}" aria-current="${p.id === state.id}">
        ${idealoUrl(p.image, 'image') ? `<img class="thumb" src="${esc(idealoUrl(p.image, 'image'))}" alt="" loading="lazy" width="44" height="44">` : `<span class="thumb is-empty" aria-hidden="true">${c.icon}</span>`}
        <span style="min-width:0">
          <span class="t" style="display:block">${esc(p.title)}</span>
          <span class="sub">${c.icon} ${esc(c.name)} · ${p.countries} countries${p.source === 'sample' ? ' · sample' : ''}</span>
        </span>
        <span class="p">${eur(p.price)}</span>
        <span class="cheap">${ch && ch.code !== 'DE' ? `${cc.flag} ${cc.name} <b class="down">−${eur(ch.savingVsDe)}</b>` : '🇩🇪 Germany'}</span>
        <span class="ch ${trend(p.change30) === 'down' ? 'down' : trend(p.change30) === 'up' ? 'up' : ''}">${pct(p.change30)}</span>
      </button>`;
    })
    .join('');
}

async function loadCatalog() {
  const qs = new URLSearchParams({ sort: state.sort });
  if (state.category) qs.set('category', state.category);
  if (state.q) qs.set('q', state.q);
  const data = await api(`/api/catalog?${qs}`);
  renderCats(data.categories);
  renderOverview(data.totals, data.source);
  renderNotice(data.source);
  const cat = data.categories.find((c) => c.slug === state.category);
  $('list-title').textContent = cat ? `${cat.icon} ${cat.name}` : 'All products';
  renderList(data.products);
  $('plist').removeAttribute('aria-busy');
  if (!state.id && data.products[0]) await openProduct(data.products[0].id, { scroll: false });
}

let current = null;

async function openProduct(id, { scroll = true } = {}) {
  state.id = id;
  syncUrl();
  for (const row of document.querySelectorAll('.prow[data-id]')) row.setAttribute('aria-current', row.dataset.id === id);
  current = await api(`/api/products/${encodeURIComponent(id)}`);
  // Start with Germany and the cheapest country; the others are one click away.
  const keep = new Set(['DE', current.comparison[0]?.code]);
  state.hidden = new Set(Object.keys(current.history).filter((c) => !keep.has(c)));
  renderDetail();
  if (scroll) $('detail').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

function renderDetail() {
  const d = current;
  const el = $('detail');
  el.hidden = false;
  const range = RANGES.find((r) => r[0] === state.range);
  const focus = d.history.DE ? 'DE' : Object.keys(d.history)[0];
  const s = d.ranges[state.range][focus];
  const de = d.comparison.find((c) => c.code === 'DE');
  const sampleShare = s?.sampleShare ?? 0;
  const [vTitle, vText] = VERDICT[s?.verdict] || ['No verdict yet', 'Not enough prices in this period.'];
  const countries = state.meta.countries.filter((c) => d.history[c.code]);

  const img = idealoUrl(d.image, 'image');
  el.innerHTML = `
    <div class="detail-head">
      ${img ? `<img class="product-img" src="${esc(img)}" alt="" width="120" height="120" loading="lazy">` : ''}
      <div style="flex:1;min-width:min(100%,260px)">
        <div class="crumbs">
          <span class="pill">${d.categoryInfo.icon} ${esc(d.categoryInfo.name)}</span>
          <span class="pill" lang="de">${esc(d.categoryInfo.de)}</span>
          ${d.source === 'sample' ? '<span class="pill pill-sample">Sample prices</span>' : '<span class="pill">Live from idealo</span>'}
        </div>
        <h2>${esc(d.title)}</h2>
        <p class="muted" style="margin-top:.5rem">${
          d.categoryMatchedBy === 'idealo-category' ? `idealo lists it under “${esc(d.idealoCategory)}”.` : 'Category matched from the product name.'
        } Updated ${day(d.fetchedAt.slice(0, 10))}.</p>
      </div>
      <div class="tag tag-big">
        <span class="tag-label">Today on idealo.de</span>
        <span class="tag-price">${eur(de?.price ?? d.comparison[0]?.price)}</span>
      </div>
    </div>

    <div>
      <div class="chart-tools">
        <h3>Price history</h3>
        <div class="seg" role="group" aria-label="Time range">
          ${RANGES.map(([k, , label]) => `<button type="button" data-range="${k}" aria-pressed="${k === state.range}" aria-label="${label}"><span class="long">${label}</span><span class="short" aria-hidden="true">${k}</span></button>`).join('')}
        </div>
      </div>
      <div class="legend" role="group" aria-label="Countries shown">
        ${countries.map((c) => `<button type="button" data-country="${c.code}" aria-pressed="${!state.hidden.has(c.code)}" style="--swatch: var(--c-${c.code})"><i></i>${c.flag} ${c.code}</button>`).join('')}
      </div>
      <div class="chart" id="chart" style="margin-top:.75rem"></div>
      <div class="key">
        <span><svg viewBox="0 0 26 8"><line x1="0" y1="4" x2="26" y2="4" stroke="currentColor" stroke-width="2.5"/></svg>Real idealo prices</span>
        <span><svg viewBox="0 0 26 8"><line x1="0" y1="4" x2="26" y2="4" stroke="currentColor" stroke-width="2" stroke-dasharray="5 4"/></svg>Sample prices (before real history exists)</span>
        ${sampleShare > 0 ? `<span>${Math.round(sampleShare * 100)}% of this period is sample data${s?.realOnly ? `. The figures below use only real prices, from ${day(s.from)}` : ''}.</span>` : ''}
      </div>
    </div>

    ${s ? `
    <div class="stats">
      <div class="stat"><div class="k">Lowest</div><div class="v down">${eur(s.min.p)}</div><div class="d">${day(s.min.d)}</div></div>
      <div class="stat"><div class="k">Highest</div><div class="v up">${eur(s.max.p)}</div><div class="d">${day(s.max.d)}</div></div>
      <div class="stat"><div class="k">Average</div><div class="v">${eur(s.avg)}</div><div class="d">Today ${pct(s.vsAvgPct)} vs average</div></div>
      <div class="stat"><div class="k">Change in ${range[2]}</div><div class="v ${trend(s.changePct)}">${pct(s.changePct)}</div><div class="d">Since ${day(s.from)}</div></div>
    </div>
    <div class="verdict verdict-${s.verdict}">
      <span class="badge">${vTitle}</span>
      <p>${vText} Based on idealo.de over ${range[2]}.</p>
    </div>` : ''}

    <div>
      <div class="chart-tools"><h3>Today's price in each country</h3><span class="muted">Compared with idealo.de</span></div>
      <div class="bars">
        ${d.comparison.map((c) => {
          const max = d.comparison[d.comparison.length - 1].price;
          return `
          <div class="bar-row ${c.cheapest ? 'is-cheapest' : ''}">
            <span class="name">${c.flag} ${esc(c.name)}<small>${c.offers ? `${c.offers} shops · ` : ''}${idealoUrl(c.url) ? `<a href="${esc(idealoUrl(c.url))}" target="_blank" rel="noopener noreferrer">${c.site}</a>` : c.site}</small></span>
            <span class="track"><span class="fill" style="width:${(c.price / max) * 100}%"></span></span>
            <span class="price">${eur(c.price)}</span>
            <span class="diff ${trend(c.vsDePct)}">${c.code === 'DE' ? 'reference' : pct(c.vsDePct)}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;

  drawCurrentChart();
}

function drawCurrentChart() {
  const d = current;
  const days = RANGES.find((r) => r[0] === state.range)[1];
  const today = new Date();
  const from = new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  const series = state.meta.countries
    .filter((c) => d.history[c.code] && !state.hidden.has(c.code))
    .map((c) => ({ ...c, points: d.history[c.code] }));
  drawChart($('chart'), series, { from });
}

// ---------- events ----------

$('cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b || b.disabled) return;
  state.category = b.dataset.cat;
  state.id = '';
  loadCatalog().catch(showError);
});

$('plist').addEventListener('click', (e) => {
  const row = e.target.closest('.prow[data-id]');
  if (row) openProduct(row.dataset.id).catch(showError);
});

$('detail').addEventListener('click', (e) => {
  const r = e.target.closest('[data-range]');
  if (r) {
    state.range = r.dataset.range;
    renderDetail();
    return;
  }
  const c = e.target.closest('[data-country]');
  if (c) {
    const code = c.dataset.country;
    if (state.hidden.has(code)) state.hidden.delete(code);
    else if (state.hidden.size < Object.keys(current.history).length - 1) state.hidden.add(code);
    c.setAttribute('aria-pressed', !state.hidden.has(code));
    drawCurrentChart();
  }
});

let qTimer;
$('q').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => {
    state.q = e.target.value;
    loadCatalog().catch(showError);
  }, 180);
});
$('sort').addEventListener('change', (e) => {
  state.sort = e.target.value;
  loadCatalog().catch(showError);
});

$('lookup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('lookup-q').value.trim();
  if (!q) return;
  const btn = $('lookup-btn');
  btn.disabled = true;
  $('lookup-msg').textContent = `Asking idealo about “${q}” in six countries…`;
  $('lookup-msg').className = 'toast';
  try {
    const p = await api('/api/lookup', { q });
    $('lookup-msg').textContent = `Added ${p.title}.`;
    $('lookup-q').value = '';
    state.category = '';
    state.id = p.id;
    await loadCatalog();
    await openProduct(p.id);
  } catch (err) {
    $('lookup-msg').textContent = err.message;
    $('lookup-msg').className = 'toast err';
  } finally {
    btn.disabled = !state.status?.canLookup;
  }
});

let resizeTimer;
let lastWidth = innerWidth;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (current && innerWidth !== lastWidth) drawCurrentChart();
    lastWidth = innerWidth;
  }, 150);
});

function showError(err) {
  $('notice').innerHTML = `<div class="notice"><p class="err">${esc(err.message)}</p></div>`;
}

// ---------- start ----------

try {
  [state.meta, state.status] = await Promise.all([api('/api/meta'), api('/api/status')]);
  if (!state.status.canLookup) {
    $('lookup-btn').disabled = true;
    $('lookup-msg').textContent = state.status.idealo
      ? 'Only the person running this server can add products from idealo.'
      : 'Adding products needs an idealo sign-in on the server (npm run login).';
  }
  await loadCatalog();
  if (state.id) await openProduct(state.id, { scroll: false });
} catch (err) {
  showError(err);
}
