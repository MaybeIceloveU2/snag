// A small SVG line chart for price history. No libraries.
// Real points (idealo, snapshot) are drawn solid; sample points are dashed.

import { eur, eur0, day } from './common.js';

const NS = 'http://www.w3.org/2000/svg';
let W = 880;
let H = 340;
const PAD = { t: 16, r: 12, b: 30, l: 58 };

function el(name, attrs = {}, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function niceTicks(min, max, count = 5) {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || mag * 10;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo, hi, ticks };
}

/**
 * @param {HTMLElement} host
 * @param {{code: string, name: string, flag: string, points: {d: string, p: number, s: string}[]}[]} series
 */
export function drawChart(host, series, { from }) {
  host.replaceChildren();
  // Draw at the container's real size so axis text stays readable on phones.
  W = Math.max(300, Math.round(host.clientWidth || 880));
  H = W < 560 ? 240 : 340;
  const visible = series
    .map((s) => ({ ...s, points: s.points.filter((pt) => pt.d >= from) }))
    .filter((s) => s.points.length);
  if (!visible.length) {
    host.innerHTML = '<p class="empty">No prices in this range yet.</p>';
    return;
  }
  const all = visible.flatMap((s) => s.points);
  const days = [...new Set(all.map((pt) => pt.d))].sort();
  const t0 = Date.parse(days[0]);
  const t1 = Date.parse(days[days.length - 1]);
  const { lo, hi, ticks } = niceTicks(Math.min(...all.map((pt) => pt.p)), Math.max(...all.map((pt) => pt.p)), H < 300 ? 4 : 5);
  const x = (d) => PAD.l + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - PAD.l - PAD.r);
  const y = (p) => PAD.t + (1 - (p - lo) / (hi - lo || 1)) * (H - PAD.t - PAD.b);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Price history from ${day(days[0])} to ${day(days[days.length - 1])}` });
  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const v of ticks) {
    el('line', { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v) }, grid);
    el('text', { x: PAD.l - 10, y: y(v) + 4, 'text-anchor': 'end' }, axis).textContent = eur0(v);
  }
  const spanDays = (t1 - t0) / 86_400_000;
  const fmt = new Intl.DateTimeFormat('en-GB', spanDays > 120 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
  const labelCount = Math.min(W < 560 ? 3 : 6, days.length);
  for (let i = 0; i < labelCount; i++) {
    // Evenly spaced in time (points are daily recently and weekly further back).
    const d = new Date(t0 + (i / Math.max(1, labelCount - 1)) * (t1 - t0)).toISOString().slice(0, 10);
    el('text', { x: x(d), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === labelCount - 1 ? 'end' : 'middle' }, axis).textContent = fmt.format(new Date(`${d}T00:00:00Z`));
  }

  for (const s of visible) {
    // Split into runs so sample stretches can be dashed.
    let run = [];
    const flush = (sample) => {
      if (run.length < 2) return;
      el('path', {
        d: run.map((pt, i) => `${i ? 'L' : 'M'}${x(pt.d).toFixed(1)},${y(pt.p).toFixed(1)}`).join(''),
        fill: 'none',
        stroke: `var(--c-${s.code})`,
        'stroke-width': s.code === 'DE' ? 2.6 : 1.8,
        'stroke-linejoin': 'round',
        'stroke-dasharray': sample ? '5 5' : 'none',
        opacity: sample ? 0.75 : 1,
      }, svg);
    };
    let last = null;
    for (const pt of s.points) {
      const sample = pt.s === 'sample';
      if (last !== null && sample !== last) {
        run.push(pt); // join the two runs
        flush(last);
        run = [];
      }
      run.push(pt);
      last = sample;
    }
    flush(last);
    const end = s.points[s.points.length - 1];
    el('circle', { cx: x(end.d), cy: y(end.p), r: 4, fill: `var(--c-${s.code})` }, svg);
  }

  const cursor = el('line', { y1: PAD.t, y2: H - PAD.b, stroke: 'currentColor', opacity: 0, 'stroke-dasharray': '2 3' }, svg);
  host.appendChild(svg);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  host.appendChild(tip);

  const byCountry = visible.map((s) => ({ ...s, map: new Map(s.points.map((pt) => [pt.d, pt])) }));
  const nearest = (d) => {
    // Points are thinned to weekly before 90 days, so look back up to 7 days.
    let lo2 = 0;
    let hi2 = days.length - 1;
    while (lo2 < hi2) {
      const mid = (lo2 + hi2) >> 1;
      if (days[mid] < d) lo2 = mid + 1;
      else hi2 = mid;
    }
    return days[lo2];
  };
  const move = (clientX) => {
    const r = svg.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    const t = t0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (t1 - t0);
    const d = nearest(new Date(Math.min(t1, Math.max(t0, t))).toISOString().slice(0, 10));
    const rows = byCountry.map((s) => ({ s, pt: s.map.get(d) })).filter((r2) => r2.pt);
    if (!rows.length) return;
    cursor.setAttribute('x1', x(d));
    cursor.setAttribute('x2', x(d));
    cursor.setAttribute('opacity', 0.5);
    const sample = rows.some((r2) => r2.pt.s === 'sample');
    tip.innerHTML = `<b>${day(d)}${sample ? ' · sample' : ''}</b>${rows
      .sort((a, b) => a.pt.p - b.pt.p)
      .map((r2) => `<div><span>${r2.s.flag} ${r2.s.code}</span><span>${eur(r2.pt.p)}</span></div>`)
      .join('')}`;
    tip.hidden = false;
    const left = (x(d) / W) * r.width;
    tip.style.left = `${Math.min(r.width - 80, Math.max(80, left))}px`;
    tip.style.top = `${(PAD.t / H) * r.height + 4}px`;
  };
  svg.addEventListener('pointermove', (e) => move(e.clientX));
  svg.addEventListener('pointerleave', () => {
    tip.hidden = true;
    cursor.setAttribute('opacity', 0);
  });
}
