import { api, eur, esc, idealoUrl } from './common.js';

const tags = document.getElementById('shelf-tags');
const title = document.getElementById('shelf-title');
const cat = document.getElementById('shelf-cat');
const note = document.getElementById('shelf-note');
let products = [];
let i = 0;

async function show() {
  if (!products.length) return;
  const p = products[i % products.length];
  i += 1;
  const d = await api(`/api/products/${encodeURIComponent(p.id)}`);
  title.textContent = d.title;
  const imgUrl = idealoUrl(d.image, 'image');
  const slot = document.getElementById('shelf-img');
  if (imgUrl) {
    const img = document.createElement('img');
    img.className = 'shelf-img';
    img.alt = '';
    img.src = imgUrl;
    img.id = 'shelf-img';
    slot.replaceWith(img);
  } else if (slot.tagName === 'IMG') {
    const span = document.createElement('span');
    span.className = 'shelf-img is-empty';
    span.id = 'shelf-img';
    span.textContent = d.categoryInfo.icon;
    slot.replaceWith(span);
  } else {
    slot.textContent = d.categoryInfo.icon;
  }
  cat.textContent = `${d.categoryInfo.icon} ${d.categoryInfo.name}`;
  tags.classList.remove('flip');
  void tags.offsetWidth;
  tags.classList.add('flip');
  tags.innerHTML = d.comparison
    .map((c) => `
      <div class="tag ${c.cheapest ? 'is-cheapest' : 'tag-plain'}" title="${esc(c.name)}">
        <span class="tag-label"><span aria-hidden="true">${c.flag}</span> ${c.code}<span class="sr"> ${esc(c.name)}</span></span>
        <span class="tag-price">${eur(c.price)}</span>
      </div>`)
    .join('');
  const cheapest = d.comparison[0];
  const dearest = d.comparison[d.comparison.length - 1];
  note.textContent = `${cheapest.name} saves ${eur(dearest.price - cheapest.price)} compared with ${dearest.name}.${d.source === 'sample' ? ' Sample prices.' : ''}`;
}

try {
  const [catalog, status] = await Promise.all([api('/api/catalog?sort=savings'), api('/api/status')]);
  products = catalog.products.filter((p) => p.countries >= 4).slice(0, 12);
  const top = Object.entries(catalog.totals.cheapestCount).sort((a, b) => b[1] - a[1])[0];
  const names = { DE: 'Germany', AT: 'Austria', FR: 'France', IT: 'Italy', ES: 'Spain', UK: 'the UK' };
  document.getElementById('live-text').textContent = catalog.source === 'sample'
    ? `Showing ${catalog.totals.products} products with sample prices.`
    : `Tracking ${catalog.totals.products} products on idealo. ${names[top[0]]} is cheapest for ${top[1]} of them.`;
  document.getElementById('live-dot').classList.toggle('is-sample', catalog.source === 'sample');
  document.getElementById('live-line').hidden = false;
  if (!status.idealo && catalog.source === 'sample') {
    document.getElementById('foot').textContent =
      'These are sample prices so you can try Snag right away. Sign in to idealo on the server (npm run login) to use live prices. UK prices are converted to euros at a fixed rate.';
  }
  await show();
} catch (err) {
  title.textContent = 'Prices could not load.';
  note.textContent = err.message;
}

document.getElementById('shelf-next').addEventListener('click', () => show().catch((e) => (note.textContent = e.message)));
