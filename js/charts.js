// Sparklines and donut as inline SVG; full charts with TradingView Lightweight Charts (loaded from the CDN).
export function spark(values, opts = {}) {
  const v = (values || []).filter(x => x != null);
  if (v.length < 2) return '<svg class="spark"></svg>';
  const w = 100, h = 30, min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const up = v[v.length - 1] >= v[0];
  const pts = v.map((x, i) => [(i / (v.length - 1)) * w, h - 2 - ((x - min) / span) * (h - 4)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
  const col = up ? 'var(--up)' : 'var(--down)', gid = 'g' + Math.random().toString(36).slice(2, 8);
  return `<svg class="spark ${opts.cls || ''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".25"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    <path d="${d}L${w} ${h}L0 ${h}Z" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}

export function donut(parts, colors) {
  const total = parts.reduce((s, [, v]) => s + v, 0);
  if (!total) return '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="38" fill="none" stroke="#1d1d24" stroke-width="14"/></svg>';
  let a = -Math.PI / 2, out = '';
  parts.forEach(([k, v]) => {
    const frac = v / total, a2 = a + frac * Math.PI * 2;
    if (frac > 0.9999) { out += `<circle cx="50" cy="50" r="38" fill="none" stroke="${colors[k] || '#555'}" stroke-width="14"/>`; return; }
    const large = frac > 0.5 ? 1 : 0, r = 38;
    const p1 = [50 + r * Math.cos(a), 50 + r * Math.sin(a)], p2 = [50 + r * Math.cos(a2), 50 + r * Math.sin(a2)];
    out += `<path d="M${p1[0]} ${p1[1]} A${r} ${r} 0 ${large} 1 ${p2[0]} ${p2[1]}" fill="none" stroke="${colors[k] || '#555'}" stroke-width="14"/>`;
    a = a2;
  });
  return `<svg viewBox="0 0 100 100">${out}</svg>`;
}

const live = new WeakMap();
export function area(el, data, opts = {}) {
  const LC = window.LightweightCharts;
  let c = live.get(el);
  if (c && c.multi) { c.chart.remove(); live.delete(el); c = null; }
  if (!c) {
    el.innerHTML = '';
    const chart = LC.createChart(el, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#8b8b98', fontFamily: 'Inter, system-ui', attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: '#16161c' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { mode: 0 },
      localization: { locale: 'pt-BR', priceFormatter: opts.fmt || (v => v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })) },
      handleScroll: false, handleScale: false
    });
    const s = chart.addAreaSeries({ lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
    c = { chart, s };
    live.set(el, c);
  }
  if (!data || data.length < 2) {
    c.s.setData([]);
    if (!el.querySelector('.empty')) el.insertAdjacentHTML('beforeend', '<div class="empty">Sem dados para este período</div>');
    return;
  }
  el.querySelector('.empty')?.remove();
  const up = data[data.length - 1].value >= data[0].value;
  const col = up ? '#22c55e' : '#f04444';
  c.s.applyOptions({ lineColor: col, topColor: up ? 'rgba(34,197,94,.28)' : 'rgba(240,68,68,.28)', bottomColor: 'rgba(0,0,0,0)' });
  c.chart.applyOptions({ timeScale: { timeVisible: typeof data[0].time === 'number' } });
  c.s.setData(data);
  c.chart.timeScale().fitContent();
}

// several % lines on one chart (benchmarks, comparisons). Recreated on every call.
export function lines(el, list, opts = {}) {
  const LC = window.LightweightCharts;
  const old = live.get(el); if (old && old.chart) old.chart.remove();
  live.delete(el);
  el.innerHTML = '';
  const chart = LC.createChart(el, {
    autoSize: true,
    layout: { background: { color: 'transparent' }, textColor: '#8b8b98', fontFamily: 'Inter, system-ui', attributionLogo: true },
    grid: { vertLines: { visible: false }, horzLines: { color: '#16161c' } },
    rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false },
    localization: { locale: 'pt-BR', priceFormatter: opts.fmt || (v => (v > 0 ? '+' : '') + v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%') },
    handleScroll: false, handleScale: false, crosshair: { mode: 0 }
  });
  let any = false;
  list.forEach(l => {
    if (!l.data || l.data.length < 2) return;
    any = true;
    const s = chart.addLineSeries({ color: l.color, lineWidth: l.width || 2, priceLineVisible: false, lastValueVisible: true, title: l.name });
    const seen = {}; s.setData(l.data.filter(p => { const k = String(p.time); if (seen[k]) return false; seen[k] = 1; return true; }));
  });
  live.set(el, { chart: chart, multi: true });
  if (!any) el.insertAdjacentHTML('beforeend', '<div class="empty">Sem dados para este período</div>');
  chart.timeScale().fitContent();
}

// simple monthly bars (SVG)
export function bars(data, fmt) {
  const max = Math.max(...data.map(d => d[1]), 1), w = 100 / data.length;
  return `<div class="bars">${data.map(([label, v]) => `<div class="vbar" title="${label}: ${fmt(v)}"><span style="height:${Math.max(2, v / max * 100)}%"></span><small>${label}</small></div>`).join('')}</div>`;
}

// card chart (SVG): filled line, dashed line at the period's first value. Colour follows the period result.
export function cardChart(values, opts = {}) {
  const v = (values || []).filter(x => x != null && isFinite(x));
  const w = 300, h = opts.h || 92;
  if (v.length < 2) return `<div class="cempty">${opts.empty || 'Sem dados para este período'}</div>`;
  let min = Math.min(...v), max = Math.max(...v);
  if (max - min <= Math.abs(max) * 1e-6) { min -= 1; max += 1; }
  const span = max - min, pad = 6;
  const y = x => (h - pad - ((x - min) / span) * (h - pad * 2)).toFixed(1);
  const up = v[v.length - 1] >= v[0], col = up ? 'var(--up)' : 'var(--down)', gid = 'c' + Math.random().toString(36).slice(2, 8);
  const d = v.map((x, i) => (i ? 'L' : 'M') + ((i / (v.length - 1)) * w).toFixed(1) + ' ' + y(x)).join('');
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" x2="${w}" y1="${y(v[0])}" y2="${y(v[0])}" stroke="#3a3a45" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
    <path d="${d}L${w} ${h}L0 ${h}Z" fill="url(#${gid})"/><path d="${d}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

// squarified treemap: items [{a: area weight, ...}] → [{o, x, y, w, h}] inside a W×H box
export function treemap(items, W, H) {
  const total = items.reduce((s, o) => s + o.a, 0); if (!total) return [];
  let rest = items.slice().sort((p, q) => q.a - p.a).map(o => ({ o, a: o.a / total * W * H }));
  const out = []; let x = 0, y = 0, w = W, h = H;
  const worst = (row, side) => { const s = row.reduce((t, r) => t + r.a, 0), mx = Math.max(...row.map(r => r.a)), mn = Math.min(...row.map(r => r.a)); return Math.max(side * side * mx / (s * s), s * s / (side * side * mn)); };
  while (rest.length) {
    const side = Math.min(w, h); let row = [rest[0]], i = 1;
    while (i < rest.length && worst(row.concat(rest[i]), side) <= worst(row, side)) row.push(rest[i++]);
    rest = rest.slice(i);
    const s = row.reduce((t, r) => t + r.a, 0);
    if (w >= h) { const cw = s / h; let cy = y; row.forEach(r => { const ch = r.a / cw; out.push({ o: r.o, x, y: cy, w: cw, h: ch }); cy += ch; }); x += cw; w -= cw; }
    else { const rh = s / w; let cx = x; row.forEach(r => { const rw = r.a / rh; out.push({ o: r.o, x: cx, y, w: rw, h: rh }); cx += rw; }); y += rh; h -= rh; }
  }
  return out;
}

// append or replace the last point of an area chart (live prices)
export function areaPush(el, point) {
  const c = live.get(el); if (!c || c.multi || !c.s) return;
  try { c.s.update(point); } catch (e) { }
}
