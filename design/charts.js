// Small single-series SVG charts. Time runs right to left, like the text. Values always wear text colours.
import { esc } from '../web/src/util.js';

/** A smooth line through the points that never overshoots them (monotone cubic). */
function path(pts) {
  const n = pts.length;
  if (n < 2) return n ? `M${pts[0].x},${pts[0].y}` : '';
  const dx = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1].x - pts[i].x; m[i] = (pts[i + 1].y - pts[i].y) / dx[i]; }
  const t = pts.map((_, i) => (i === 0 ? m[0] : i === n - 1 ? m[n - 2] : m[i - 1] * m[i] <= 0 ? 0 : 2 / (1 / m[i - 1] + 1 / m[i])));
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) d += `C${(pts[i].x + dx[i] / 3).toFixed(1)},${(pts[i].y + t[i] * dx[i] / 3).toFixed(1)} ${(pts[i + 1].x - dx[i] / 3).toFixed(1)},${(pts[i + 1].y - t[i + 1] * dx[i] / 3).toFixed(1)} ${pts[i + 1].x.toFixed(1)},${pts[i + 1].y.toFixed(1)}`;
  return d;
}

const W = 340, H = 178, PAD = 12, TOP = 26, BASE = 146;
/** points: [{label, full, value, text}]. Touching or hovering shows the nearest point; arrow keys move between points. */
export function area(id, points, maxText) {
  const max = Math.max(...points.map((p) => p.value), 1), step = points.length > 1 ? (W - 2 * PAD) / (points.length - 1) : 0;
  const pts = points.map((p, i) => ({ x: W - PAD - i * step, y: BASE - (p.value / max) * (BASE - TOP) }));
  const line = path(pts), every = Math.ceil(points.length / 5);
  return `<div class="plot" data-plot="${id}"><svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(points.map((p) => `${p.full}: ${p.text}`).join(', '))}">
    <line class="grid" x1="0" x2="${W}" y1="${TOP}" y2="${TOP}"/><text class="tick" x="${W}" y="${TOP - 8}" text-anchor="start">${esc(maxText)}</text>
    ${pts.length > 1 ? `<path class="fill" d="${line}L${pts.at(-1).x},${BASE}L${pts[0].x},${BASE}Z"/>` : ''}<path class="line" d="${line}"/><line class="base" x1="0" x2="${W}" y1="${BASE}" y2="${BASE}"/>
    ${points.map((p, i) => ((points.length - 1 - i) % every ? '' : `<text class="tick" x="${pts[i].x}" y="${H - 8}" text-anchor="${i === 0 && points.length > 1 ? 'start' : i === points.length - 1 && points.length > 1 ? 'end' : 'middle'}">${esc(p.label)}</text>`)).join('')}
    <g class="cross" hidden><line y1="${TOP}" y2="${BASE}"/><circle r="5"/></g></svg>
    <script type="application/json">${JSON.stringify(points.map((p, i) => ({ x: +pts[i].x.toFixed(1), y: +pts[i].y.toFixed(1), t: `${p.full}: ${p.text}` }))).replace(/</g, '\\u003c')}</script></div>`;
}
export function bindPlots(root) {
  for (const el of root.querySelectorAll('[data-plot]')) {
    const pts = JSON.parse(el.querySelector('script').textContent), svg = el.querySelector('svg'), g = svg.querySelector('.cross'), out = root.querySelector(`[data-read="${el.dataset.plot}"]`), idle = out?.textContent;
    let at = -1;
    const show = (i) => { at = i; g.removeAttribute('hidden'); g.querySelector('line').setAttribute('x1', pts[i].x); g.querySelector('line').setAttribute('x2', pts[i].x); g.querySelector('circle').setAttribute('cx', pts[i].x); g.querySelector('circle').setAttribute('cy', pts[i].y); if (out) { out.textContent = pts[i].t; out.classList.add('on'); } };
    const near = (e) => { const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W; show(pts.reduce((b, p, i) => (Math.abs(p.x - x) < Math.abs(pts[b].x - x) ? i : b), 0)); };
    svg.addEventListener('pointermove', near); svg.addEventListener('pointerdown', near);
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'mouse') return; g.setAttribute('hidden', ''); if (out) { out.textContent = idle; out.classList.remove('on'); } });
    svg.addEventListener('keydown', (e) => { const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]; if (d) { e.preventDefault(); show(Math.max(0, Math.min(pts.length - 1, at < 0 ? pts.length - 1 : at + d))); } });
  }
}
export function spark(values, max = Math.max(...values, 1)) {
  const w = 130, h = 34, step = values.length > 1 ? (w - 6) / (values.length - 1) : 0;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="line" d="${path(values.map((v, i) => ({ x: w - 3 - i * step, y: h - 3 - (v / max) * (h - 6) })))}"/></svg>`;
}
/** bars: [{label, value, text}]; the highest one is emphasised. */
export function bars(list) {
  const max = Math.max(...list.map((b) => b.value), 0.01), top = list.reduce((a, b, i) => (b.value > list[a].value ? i : a), 0);
  return `<div class="bars" role="img" aria-label="${esc(list.map((b) => `${b.label} ${b.text}`).join(', '))}">${list.map((b, i) => `<div class="bar${i === top && b.value ? ' hi' : ''}"><span class="v">${esc(b.text)}</span><i style="height:${Math.max(b.value ? 3 : 1, (b.value / max) * 118)}px"></i><span class="l">${esc(b.label)}</span></div>`).join('')}</div>`;
}
const arc = (r, f, cls) => { const c = 2 * Math.PI * r; return `<circle class="track" r="${r}" cx="50" cy="50"/>${f > 0 ? `<circle class="${cls}" r="${r}" cx="50" cy="50" stroke-dasharray="${(Math.min(1, f) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 50 50)"/>` : ''}`; };
export const rings = (outer, inner, label) => `<svg class="rings" viewBox="0 0 100 100" role="img" aria-label="${esc(label)}">${arc(44, outer, 'r1')}${arc(31, inner, 'r2')}</svg>`;
