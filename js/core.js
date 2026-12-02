// Patrimo - data layer: market feed, live crypto/FX, fixed income math, portfolio storage.
export const KIND = {
  acao: 'Ação BR', fii: 'FII', etf: 'ETF BR', bdr: 'BDR', stock: 'Ação EUA', etf_us: 'ETF EUA', eu: 'Ação Europa',
  etf_eu: 'ETF Europa', indice: 'Índice', moeda: 'Moeda', commodity: 'Commodity', crypto: 'Cripto',
  rf: 'Renda fixa', cash: 'Caixa'
};
export const CLASS = {
  acao: 'Ações BR', fii: 'FIIs', etf: 'ETFs BR', bdr: 'BDRs', stock: 'Ações EUA', etf_us: 'ETFs EUA', eu: 'Ações Europa',
  etf_eu: 'ETFs Europa', crypto: 'Cripto', rf: 'Renda fixa', cash: 'Caixa', indice: 'Outros', moeda: 'Outros', commodity: 'Outros'
};
export const CLASS_COLOR = {
  'Ações BR': '#c8f560', 'FIIs': '#2dd4bf', 'ETFs BR': '#60a5fa', 'BDRs': '#c084fc', 'Ações EUA': '#a78bfa', 'ETFs EUA': '#818cf8',
  'Ações Europa': '#f472b6', 'ETFs Europa': '#fb7185', 'Cripto': '#f5c451', 'Renda fixa': '#94a3b8', 'Caixa': '#64748b', 'Outros': '#475569'
};

export const S = {
  market: null, byId: {}, marketAt: 0,
  crypto: [], cg: {}, cryptoAt: 0,
  fx: { BRL: 1 }, fxLive: {}, rates: null,
  hist: {}, listeners: new Set()
};
export function onChange(fn) { S.listeners.add(fn); }
function emit() { S.listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

// ---------------- storage ----------------
const KEY = 'patrimo:v1';
function load() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
  return sanitize(d);
}
let saveHook = null;
export function onSave(fn) { saveHook = fn; }
// signed in: the account module encrypts and stores the data instead of the plain copy
let persist = null;
export function setPersist(fn) { persist = fn; }
export function save() { if (persist) persist(); else try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { } emit(); if (saveHook) saveHook(); }
export function loadInto(d) { const c = sanitize(d); Object.keys(store).forEach(k => delete store[k]); Object.assign(store, c); emit(); }
export function uid() { const b = new Uint8Array(6); crypto.getRandomValues(b); return [...b].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 10); }
export function replaceStore(d) { const c = sanitize(d); Object.keys(store).forEach(k => delete store[k]); Object.assign(store, c); save(); }

// Data coming from a backup file, the cloud or old versions is rebuilt field by field: only known keys,
// plain values and bounded strings survive (no __proto__ tricks, no markup-sized blobs, no unknown fields).
const REF_RE = /^(mkt|cg):[A-Za-z0-9.^=\-_]{1,40}$/;
const str = (v, n = 80) => (typeof v === 'string' ? v.slice(0, n) : '');
const idv = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(v) ? v : uid());
const numv = v => (typeof v === 'number' && isFinite(v) ? v : null);
const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
function cleanPos(p) {
  if (!p || typeof p !== 'object') return null;
  const type = ['mkt', 'crypto', 'rf', 'cash'].includes(p.type) ? p.type : null; if (!type) return null;
  const o = { id: idv(p.id), type };
  if (type === 'mkt' || type === 'crypto') { if (!REF_RE.test(p.ref || '')) return null; o.ref = p.ref; o.qty = numv(p.qty) || 0; o.avg = numv(p.avg); if (p.cnpj) o.cnpj = str(p.cnpj, 20); }
  else if (type === 'rf') { const r = p.rf || {}; o.name = str(p.name); o.rf = { index: ['CDI', 'SELIC', 'IPCA', 'PRE'].includes(r.index) ? r.index : 'CDI', rate: numv(r.rate) || 0, amount: numv(r.amount) || 0, start: day(r.start) || new Date().toISOString().slice(0, 10) }; }
  else { o.name = str(p.name); o.ccy = /^[A-Z]{3}$/.test(p.ccy || '') ? p.ccy : 'BRL'; o.amount = numv(p.amount) || 0; if (p.kind === 'rf') o.kind = 'rf'; if (numv(p.cost) != null) o.cost = p.cost; if (p.imp) o.imp = str(p.imp, 120); }
  return o;
}
function cleanTx(t) {
  if (!t || typeof t !== 'object' || !day(t.d) || !['C', 'V', 'B', 'G', 'A'].includes(t.side)) return null;
  if (t.ref && !REF_RE.test(t.ref)) return null;
  return { k: str(t.k, 120), src: str(t.src, 12), d: t.d, ref: t.ref || null, t: str(t.t, 20), side: t.side, q: numv(t.q) || 0, px: numv(t.px) || 0 };
}
export function sanitize(d) {
  const out = { wallets: [], active: 'all', watch: ['mkt:USDBRL=X', 'cg:bitcoin', 'mkt:^BVSP', 'mkt:^GSPC'], hide: false, alerts: [], targets: {}, ccyv: {} };
  if (!d || typeof d !== 'object' || !Array.isArray(d.wallets)) { out.wallets.push({ id: uid(), name: 'Minha carteira', pos: [] }); return out; }
  out.wallets = d.wallets.slice(0, 50).filter(w => w && typeof w === 'object').map(w => {
    const o = { id: idv(w.id), name: str(w.name, 40) || 'Carteira', pos: (Array.isArray(w.pos) ? w.pos : []).slice(0, 2000).map(cleanPos).filter(Boolean) };
    const imp = w.imp && typeof w.imp === 'object' ? w.imp : null;
    if (imp) o.imp = {
      tx: (Array.isArray(imp.tx) ? imp.tx : []).slice(0, 50000).map(cleanTx).filter(Boolean),
      bn: (Array.isArray(imp.bn) ? imp.bn : []).slice(0, 100000).filter(r => Array.isArray(r) && r.length === 5).map(r => [str(r[0], 30), str(r[1], 30), str(r[2], 60), str(r[3], 15), numv(r[4]) || 0]),
      inc: (Array.isArray(imp.inc) ? imp.inc : []).slice(0, 20000).filter(x => x && day(x.d) && (!x.ref || REF_RE.test(x.ref))).map(x => ({ k: str(x.k, 120), d: x.d, ref: x.ref, v: numv(x.v) || 0, ty: ['div', 'jcp', 'rend'].includes(x.ty) ? x.ty : undefined })),
      at: str(imp.at, 30)
    };
    return o;
  });
  if (!out.wallets.length) out.wallets.push({ id: uid(), name: 'Minha carteira', pos: [] });
  out.active = d.active === 'all' || out.wallets.some(w => w.id === d.active) ? d.active : 'all';
  if (Array.isArray(d.watch)) out.watch = d.watch.filter(r => REF_RE.test(r || '')).slice(0, 200);
  out.hide = !!d.hide;
  if (Array.isArray(d.alerts)) out.alerts = d.alerts.slice(0, 200).filter(a => a && REF_RE.test(a.ref || '') && numv(a.price) != null).map(a => ({ id: idv(a.id), ref: a.ref, op: a.op === '<' ? '<' : '>', price: a.price, hit: str(a.hit, 30) || undefined }));
  if (d.targets && typeof d.targets === 'object') for (const [k, v] of Object.entries(d.targets)) if (Object.hasOwn(CLASS_COLOR, k) && numv(v) != null) out.targets[k] = v;
  if (d.ccyv && typeof d.ccyv === 'object') for (const [k, v] of Object.entries(d.ccyv)) if (REF_RE.test(k) && (v === 'BRL' || v === 'USD')) out.ccyv[k] = v;
  return out;
}
export const store = load();

// ---------------- formatting ----------------
const nf = {};
function NF(min, max) { const k = min + ':' + max; return nf[k] || (nf[k] = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: min, maximumFractionDigits: max })); }
export function n(v, d = 2) { return v == null || isNaN(v) ? '—' : NF(d, d).format(v); }
export function price(v) { if (v == null || isNaN(v)) return '—'; const a = Math.abs(v); return NF(a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6, a >= 1 ? 2 : a >= 0.01 ? 4 : 8).format(v); }
const SYM = { BRL: 'R$', USD: 'US$', EUR: '€', GBP: '£', CHF: 'CHF', DKK: 'kr', JPY: '¥', PTS: '' };
export function money(v, ccy = 'BRL') { if (v == null || isNaN(v)) return '—'; const s = SYM[ccy] ?? ccy; return (v < 0 ? '-' : '') + (s ? s + ' ' : '') + price(Math.abs(v)) + (ccy === 'PTS' ? ' pts' : ''); }
export function brl(v, d = 2) { return v == null || isNaN(v) ? '—' : (v < 0 ? '-R$ ' : 'R$ ') + NF(d, d).format(Math.abs(v)); }
export function pct(v, d = 2) { return v == null || isNaN(v) ? '—' : (v > 0 ? '+' : '') + NF(d, d).format(v) + '%'; }
export function cls(v) { return v > 0 ? 'up' : v < 0 ? 'down' : 'muted'; }
export function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  return Math.floor(s / 86400) + ' d';
}
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------------- feeds ----------------
const BASE = new URL('.', import.meta.url.replace(/js\/core\.js.*$/, '')).href;
async function getJSON(url, opts) { const r = await fetch(url, opts); if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); }

export async function fetchMarket() {
  const m = await getJSON(BASE + 'data/market.json?t=' + Math.floor(Date.now() / 60000), { cache: 'no-store' });
  S.market = m; S.marketAt = Date.parse(m.updated);
  S.byId = {}; m.assets.forEach(a => { S.byId[a.id] = a; });
  S.fx = Object.assign({ BRL: 1 }, m.fx, S.fxLive);
  Object.keys(S.b3).forEach(id => applyB3(S.byId[id]));
  emit();
}
// B3 quotes straight from the exchange's public quote service (CORS open, no key). Same 15-minute delay the
// exchange imposes on Google, Status Invest and every free site, but read every minute instead of waiting
// for the GitHub job, which GitHub only runs every 1-2 hours in practice.
S.b3 = {}; S.b3At = 0;
function b3Sym(a) { if (!a) return null; if (a.id === '^BVSP') return 'IBOV'; return a.m === 'BR' && /^[A-Z0-9]{4,7}\.SA$/.test(a.id) ? a.id.slice(0, -3) : null; }
function applyB3(a) { const q = a && S.b3[a.id]; if (!q) return; a.p = q.p; a.ch = q.ch; a.pc = q.p / (1 + q.ch / 100); a.b3 = q.at; }
export function b3Open() { const d = new Date(Date.now() - 3 * 3600e3), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes(); return wd >= 1 && wd <= 5 && m >= 595 && m <= 1110; }
export const isB3 = ref => !!b3Sym(asset(ref));
export async function fetchB3(refs) {
  const seen = new Set(), list = [];
  for (const r of refs) { const a = r && asset(r), s = b3Sym(a); if (s && !seen.has(s)) { seen.add(s); list.push([a, s]); } }
  if (!list.length) return;
  let i = 0, got = 0;
  const worker = async () => {
    while (i < list.length && i < 80) {
      const [a, s] = list[i++];
      try {
        const d = await getJSON('https://cotacao.b3.com.br/mds/api/v1/instrumentQuotation/' + s, { cache: 'no-store', credentials: 'omit' });
        const q = d && Array.isArray(d.Trad) && d.Trad[0] && d.Trad[0].scty && d.Trad[0].scty.SctyQtn;
        const p = Number(q && q.curPrc), ch = Number(q && q.prcFlcn);
        if (p > 0 && p < 1e9 && isFinite(ch) && Math.abs(ch) < 1000) { S.b3[a.id] = { p, ch, at: Date.now() }; applyB3(a); got++; }
      } catch (e) { }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (got) { S.b3At = Date.now(); emit(); }
}
export async function fetchRates() {
  try { S.rates = await getJSON(BASE + 'data/rates.json?t=' + Math.floor(Date.now() / 3600000)); emit(); } catch (e) { console.warn(e); }
}
// live FX (AwesomeAPI, CORS-enabled, no key)
export async function fetchFx() {
  try {
    const d = await getJSON('https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,GBP-BRL,CHF-BRL');
    for (const k in d) S.fxLive[d[k].code] = +d[k].bid;
    Object.assign(S.fx, S.fxLive);
    ['USD', 'EUR', 'GBP', 'CHF'].forEach(c => {
      const a = S.byId[c + 'BRL=X']; const q = d[c + 'BRL'];
      if (a && q) { a.p = +q.bid; a.ch = +q.pctChange; a.pc = a.p / (1 + a.ch / 100); a.live = true; }
    });
    if (S.fx.EUR) S.fx.DKK = S.fx.EUR / 7.46;
    emit();
  } catch (e) { console.warn('fx', e); }
}
// live crypto (CoinGecko public API): top 100 + anything held/watched
export async function fetchCrypto() {
  try {
    const extra = [...new Set(allRefs().filter(r => r.startsWith('cg:')).map(r => r.slice(3)))];
    const base = CG;
    const top = await getJSON(base + '&order=market_cap_desc&per_page=100&page=1');
    let more = [];
    const missing = extra.filter(id => !top.some(c => c.id === id));
    if (missing.length) more = await getJSON(base + '&ids=' + missing.slice(0, 50).join(','));
    S.crypto = top.concat(more).map(coin);
    S.cg = {}; S.crypto.forEach(c => { S.cg[c.cg] = c; });
    S.cryptoAt = Date.now();
    emit();
  } catch (e) { console.warn('crypto', e); }
}
const CG = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=brl&sparkline=true&price_change_percentage=24h';
function coin(c) {
  return {
    id: 'cg:' + c.id, cg: c.id, t: (c.symbol || '').toUpperCase(), n: c.name, k: 'crypto', m: 'CR', c: 'BRL', img: c.image,
    p: c.current_price, ch: c.price_change_percentage_24h, pc: c.current_price / (1 + (c.price_change_percentage_24h || 0) / 100),
    h52: c.ath, l52: c.atl, mcap: c.market_cap, rank: c.market_cap_rank,
    sp: thin(c.sparkline_in_7d && c.sparkline_in_7d.price || [], 30), off: c.ath ? (c.current_price / c.ath - 1) * 100 : null
  };
}
// one coin that is not in the top 100 (picked from search)
export async function fetchCryptoFor(ref) {
  try {
    const d = await getJSON(CG + '&ids=' + encodeURIComponent(ref.slice(3)));
    d.map(coin).forEach(c => { if (!S.cg[c.cg]) S.crypto.push(c); S.cg[c.cg] = c; });
    emit();
  } catch (e) { console.warn(e); }
}
function thin(arr, nPts) { if (arr.length <= nPts) return arr; const out = []; for (let i = 0; i < nPts; i++) out.push(arr[Math.round(i * (arr.length - 1) / (nPts - 1))]); return out; }

export async function searchCrypto(q) {
  const d = await getJSON('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(q));
  return (d.coins || []).slice(0, 12).map(c => ({ id: 'cg:' + c.id, cg: c.id, t: c.symbol, n: c.name, img: c.thumb, k: 'crypto' }));
}

export function fid(id) { return id.replace(/[^A-Za-z0-9]/g, '_'); }
// chart series: [{time, value}] for a ref and a range: 1D 1M 3M 6M 1A 2A, or 'D:YYYY-MM-DD' (since a date)
export const RANGE_DAYS = { '1M': 31, '3M': 92, '6M': 183, '1A': 366, '2A': 732 };
export function rangeFrom(range) {
  if (range.startsWith('D:')) return range.slice(2);
  return new Date(Date.now() - (RANGE_DAYS[range] || 366) * 864e5).toISOString().slice(0, 10);
}
const dayOf = t => typeof t === 'number' ? new Date(t * 1000).toISOString().slice(0, 10) : t;
export async function series(ref, range) {
  if (ref.startsWith('cg:')) {
    // one daily year per coin (CoinGecko's free limit) serves every range above 1 day, so switching periods costs no extra request
    const days = range === '1D' ? 1 : 365;
    const key = ref + ':' + days;
    if (!S.hist[key]) {
      try {
        const d = await getJSON(`https://api.coingecko.com/api/v3/coins/${ref.slice(3)}/market_chart?vs_currency=brl&days=${days}`);
        S.hist[key] = d.prices.map(([t, v]) => ({ time: Math.floor(t / 1000), value: v }));
      } catch (e) {
        // CoinGecko's free tier rate-limits bursts; Binance's public market data is the fallback (USDT pair converted to BRL)
        const c = S.cg[ref.slice(3)], usd = S.fx.USD || 5;
        if (!c) throw e;
        const k = await getJSON(`https://data-api.binance.vision/api/v3/klines?symbol=${c.t}USDT&interval=${days === 1 ? '5m' : '1d'}&limit=${days === 1 ? 288 : 365}`);
        S.hist[key] = k.map(r => ({ time: Math.floor(r[0] / 1000), value: +r[4] * usd }));
      }
    }
    let s = S.hist[key];
    if (days > 1) {
      const from = rangeFrom(range), seen = {};
      s = s.filter(p => { const day = dayOf(p.time); if (day < from || seen[day]) return false; seen[day] = 1; return true; });
    }
    return s;
  }
  const id = ref.slice(4);
  if (!S.hist[id]) S.hist[id] = await getJSON(BASE + 'data/hist/' + fid(id) + '.json?t=' + Math.floor(Date.now() / 600000));
  const h = S.hist[id];
  if (range === '1D') return (h.i || []).map(([t, v]) => ({ time: t, value: v }));
  const from = rangeFrom(range);
  const out = [];
  h.d.forEach((d, i) => { if (d >= from && h.c[i] != null) out.push({ time: d, value: h.c[i] }); });
  return out;
}

// ---------------- assets ----------------
export function asset(ref) {
  if (!ref) return null;
  if (ref.startsWith('cg:')) return S.cg[ref.slice(3)] || null;
  if (ref.startsWith('mkt:')) return S.byId[ref.slice(4)] || null;
  return null;
}
export function allAssets() { return (S.market ? S.market.assets : []).concat(S.crypto); }
export function refOf(a) { return a.k === 'crypto' ? a.id : 'mkt:' + a.id; }
export function toBRL(v, ccy) { if (v == null) return null; if (!ccy || ccy === 'BRL' || ccy === 'PTS') return v; const r = S.fx[ccy]; return r ? v * r : null; }
export function allRefs() { const r = new Set(store.watch); store.wallets.forEach(w => w.pos.forEach(p => p.ref && r.add(p.ref))); return [...r]; }
export function isDeal(a) {
  if (!a || a.sc == null || a.sc < 70) return false;
  if (a.k === 'fii') return a.pvp != null && a.pvp < 1;
  if (a.k === 'acao' || a.k === 'stock' || a.k === 'eu') return a.pl > 0 && (a.grUp == null || a.grUp > 0);
  return true;
}

// ---------------- fixed income ----------------
// rf: { index: 'CDI'|'SELIC'|'IPCA'|'PRE', rate, amount, start: 'YYYY-MM-DD' }
export function rfValue(rf, until) {
  const R = S.rates; if (!R || !rf.amount) return { value: rf.amount || 0, day: 0 };
  const start = rf.start || new Date().toISOString().slice(0, 10);
  const end = until || new Date().toISOString().slice(0, 10);
  const cdi = R.cdi_daily;
  let f = 1, du = 0, last = 1;
  let lastCdi = cdi.length ? cdi[cdi.length - 1] : null;
  for (const [d, v] of cdi) {
    if (d <= start || d > end) continue;
    du++;
    const step = rf.index === 'CDI' ? 1 + v / 100 * (rf.rate / 100) : rf.index === 'SELIC' ? 1 + v / 100 : 1;
    last = step; f *= step;
  }
  // business days after the last published CDI value
  if (lastCdi && end > lastCdi[0]) {
    let d = new Date(lastCdi[0] + 'T12:00:00Z');
    const e = new Date(end + 'T12:00:00Z');
    while (true) {
      d = new Date(d.getTime() + 864e5); if (d >= e) break;
      const wd = d.getUTCDay(); if (wd === 0 || wd === 6) continue;
      du++;
      const v = lastCdi[1], step = rf.index === 'CDI' ? 1 + v / 100 * (rf.rate / 100) : rf.index === 'SELIC' ? 1 + v / 100 : 1;
      last = step; f *= step;
    }
  }
  if (rf.index === 'PRE' || rf.index === 'SELIC' || rf.index === 'IPCA') {
    const spread = rf.index === 'PRE' ? rf.rate : rf.rate || 0;
    const daily = Math.pow(1 + spread / 100, 1 / 252);
    f *= Math.pow(daily, du); last *= daily;
  }
  if (rf.index === 'IPCA') {
    const sm = start.slice(0, 7);
    let ip = 1, lastIp = null;
    for (const [d, v] of R.ipca_monthly) { if (d.slice(0, 7) > sm && d <= end) { ip *= 1 + v / 100; lastIp = v; } }
    f *= ip;
  }
  const value = rf.amount * f;
  return { value, day: du ? value - value / last : 0 };
}

// ---------------- positions & wallets ----------------
// position: { id, ref:'mkt:..'|'cg:..'|null, type:'mkt'|'crypto'|'rf'|'cash', qty, avg, name, ccy, rf:{...}, amount }
export function posValue(p) {
  if (p.type === 'rf') {
    const r = rfValue(p.rf);
    return { value: r.value, day: r.day, cost: p.rf.amount, kind: 'rf', name: p.name || 'Renda fixa', ticker: p.rf.index, ok: !!S.rates };
  }
  if (p.type === 'cash') {
    const v = toBRL(+p.amount || 0, p.ccy || 'BRL');
    return { value: v || 0, day: 0, cost: p.cost != null ? p.cost : v || 0, kind: p.kind || 'cash', name: p.name || 'Caixa', ticker: p.kind === 'rf' ? 'RF' : p.ccy || 'BRL', ok: true };
  }
  const a = asset(p.ref);
  if (!a) return { value: 0, day: 0, cost: 0, kind: p.type === 'crypto' ? 'crypto' : 'acao', name: p.name || p.ref, ticker: (p.ref || '').split(':')[1], ok: false };
  const value = toBRL(a.p * p.qty, a.c) || 0;
  const prev = toBRL((a.pc || a.p) * p.qty, a.c) || 0;
  const cost = p.avg ? toBRL(p.avg * p.qty, a.c) || 0 : null;
  return { value, day: value - prev, cost, kind: a.k, name: a.n, ticker: a.t, a, ok: true };
}
export function walletSummary(w) {
  let value = 0, day = 0, cost = 0, costKnown = 0;
  const rows = w.pos.map(p => { const v = posValue(p); value += v.value; day += v.day; if (v.cost != null) { cost += v.cost; costKnown += v.value; } return { p, v }; });
  const dayPct = value - day ? day / (value - day) * 100 : 0;
  const pnl = costKnown - cost, pnlPct = cost ? pnl / cost * 100 : null;
  return { value, day, dayPct, cost, pnl, pnlPct, rows };
}
export function walletsInView() { return store.active === 'all' ? store.wallets : store.wallets.filter(w => w.id === store.active); }
export function viewSummary() {
  const ws = walletsInView(); const all = { value: 0, day: 0, cost: 0, pnl: 0, rows: [] };
  ws.forEach(w => { const s = walletSummary(w); all.value += s.value; all.day += s.day; all.cost += s.cost; all.pnl += s.pnl; s.rows.forEach(r => all.rows.push(Object.assign({ w }, r))); });
  all.dayPct = all.value - all.day ? all.day / (all.value - all.day) * 100 : 0;
  all.pnlPct = all.cost ? all.pnl / all.cost * 100 : null;
  return all;
}
export function allocation(rows) {
  const by = {};
  rows.forEach(r => { const c = CLASS[r.v.kind] || 'Outros'; by[c] = (by[c] || 0) + r.v.value; });
  return Object.entries(by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
}

// Approximate history of the current holdings (today's quantities, today's FX) for the evolution chart.
export async function portfolioSeries(range) {
  const rows = viewSummary().rows;
  if (!rows.length) return [];
  const days = { '1M': 31, '6M': 183, '1A': 366 }[range] || 183;
  const start = new Date(Date.now() - days * 864e5);
  const dates = []; for (let d = new Date(start); d <= new Date(); d = new Date(d.getTime() + 864e5)) dates.push(d.toISOString().slice(0, 10));
  const total = new Array(dates.length).fill(0);
  for (const { p, v } of rows) {
    if (p.type === 'cash') { total.forEach((_, i) => total[i] += v.value); continue; }
    if (p.type === 'rf') { dates.forEach((d, i) => { if (d >= (p.rf.start || '')) total[i] += rfValue(p.rf, d).value; }); continue; }
    if (!v.a) continue;
    let s = [];
    try { s = await series(p.ref, range === '1M' ? '1M' : range === '6M' ? '6M' : '1A'); } catch (e) { continue; }
    const map = {}; s.forEach(x => { const d = typeof x.time === 'number' ? new Date(x.time * 1000).toISOString().slice(0, 10) : x.time; map[d] = x.value; });
    let lastV = s.length ? s[0].value : v.a.p;
    dates.forEach((d, i) => { if (map[d] != null) lastV = map[d]; total[i] += toBRL(lastV * p.qty, v.a.c) || 0; });
  }
  total[total.length - 1] = viewSummary().value;
  return dates.map((d, i) => ({ time: d, value: total[i] }));
}

// ---------------- passive income (dividends / FII yields) ----------------
// Uses each asset's dividend events of the last 12 months; the next 12 months assume the same payments repeat.
export function income(rows) {
  const today = new Date().toISOString().slice(0, 10);
  const months = {}, next = [], byAsset = [];
  let year = 0;
  for (const { p, v } of rows) {
    const a = v.a; if (!a || !a.dv || !p.qty) continue;
    const per = ev => toBRL(ev[1] * p.qty, a.c) || 0;
    let total = 0;
    a.dv.forEach(ev => {
      const amt = per(ev); total += amt;
      const m = ev[0].slice(0, 7); months[m] = (months[m] || 0) + amt;
      const d = new Date(ev[0] + 'T12:00:00Z'); d.setUTCFullYear(d.getUTCFullYear() + 1);
      const nd = d.toISOString().slice(0, 10);
      if (nd > today) next.push({ date: nd, a, amt, per: ev[1] });
    });
    year += total;
    byAsset.push({ a, total, yoc: p.avg ? a.div / p.avg * 100 : null, dy: a.dy });
  }
  next.sort((x, y) => x.date.localeCompare(y.date));
  const hist = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i); const m = d.toISOString().slice(0, 7); hist.push([m, months[m] || 0]); }
  byAsset.sort((x, y) => y.total - x.total);
  return { year, month: year / 12, hist, next, byAsset };
}

// ---------------- benchmarks ----------------
// cumulative % series from `from` (YYYY-MM-DD) for CDI, IPCA and index tickers
export async function benchmark(name, from) {
  const R = S.rates;
  if (name === 'CDI' && R) {
    let f = 1; const out = [{ time: from, value: 0 }];
    R.cdi_daily.forEach(([d, v]) => { if (d > from) { f *= 1 + v / 100; out.push({ time: d, value: (f - 1) * 100 }); } });
    return out;
  }
  if (name === 'IPCA' && R) {
    let f = 1; const out = [{ time: from, value: 0 }];
    R.ipca_monthly.forEach(([d, v]) => {
      if (d.slice(0, 7) < from.slice(0, 7)) return;
      f *= 1 + v / 100;
      const end = new Date(d + 'T12:00:00Z'); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0);
      const t = end.toISOString().slice(0, 10);
      out.push({ time: t > new Date().toISOString().slice(0, 10) ? new Date().toISOString().slice(0, 10) : t, value: (f - 1) * 100 });
    });
    return out;
  }
  const ref = { Ibovespa: 'mkt:^BVSP', 'S&P 500': 'mkt:^GSPC', Dólar: 'mkt:USDBRL=X' }[name] || name;
  const s = (await series(ref, '2A')).filter(x => x.time >= from);
  if (!s.length) return [];
  return s.map(x => ({ time: x.time, value: (x.value / s[0].value - 1) * 100 }));
}
export function normalize(s) {
  const first = s.find(x => x.value > 0); if (!first) return [];
  return s.filter(x => x.time >= first.time).map(x => ({ time: x.time, value: (x.value / first.value - 1) * 100 }));
}

// ---------------- allocation targets ----------------
export function rebalance(rows, targets, amount) {
  const by = {}; let total = 0;
  rows.forEach(r => { const c = CLASS[r.v.kind] || 'Outros'; by[c] = (by[c] || 0) + r.v.value; total += r.v.value; });
  const classes = [...new Set(Object.keys(targets).filter(k => targets[k] > 0).concat(Object.keys(by)))];
  const after = total + (amount || 0);
  const res = classes.map(c => {
    const cur = by[c] || 0, tgt = (targets[c] || 0) / 100;
    return { c, cur, curPct: total ? cur / total * 100 : 0, tgtPct: tgt * 100, gap: tgt * after - cur };
  });
  // split the new money only among classes below target, proportionally to how far below they are
  const need = res.filter(r => r.gap > 0).reduce((s, r) => s + r.gap, 0);
  res.forEach(r => { r.put = amount && need ? Math.max(0, r.gap) / need * Math.min(amount, need) : 0; });
  if (amount > need && need >= 0) {
    const tsum = res.reduce((s, r) => s + r.tgtPct, 0) || 1;
    res.forEach(r => { r.put += (amount - need) * r.tgtPct / tsum; });
  }
  return res.sort((a, b) => b.tgtPct - a.tgtPct || b.cur - a.cur);
}

// ---------------- price alerts ----------------
export function checkAlerts(notify) {
  let changed = false;
  (store.alerts || []).forEach(al => {
    if (al.hit) return;
    const a = asset(al.ref); if (!a || a.p == null) return;
    if ((al.op === '>' && a.p >= al.price) || (al.op === '<' && a.p <= al.price)) { al.hit = new Date().toISOString(); changed = true; notify(al, a); }
  });
  if (changed) save();
}

// ---------------- valuation ----------------
// Brazil says P/VP and P/L; the US and Europe say P/B (price-to-book) and P/E (price-to-earnings). Same ratios.
export function ratioName(a, key) { const intl = a && (a.m === 'US' || a.m === 'EU'); return key === 'pvp' ? (intl ? 'P/B' : 'P/VP') : (intl ? 'P/E' : 'P/L'); }
export function mcapBRL(a) { return a ? (a.k === 'crypto' ? a.mcap : toBRL(a.mc, a.c)) : null; }
export function big(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v), [d, s] = a >= 1e12 ? [1e12, ' tri'] : a >= 1e9 ? [1e9, ' bi'] : a >= 1e6 ? [1e6, ' mi'] : [1e3, ' mil'];
  return 'R$ ' + NF(0, a / d >= 100 ? 0 : 1).format(v / d) + s;
}
// How far the price is from a reference value, and which one was used:
//  FIIs → book value (P/VP); BR stocks → Graham fair price (Bazin if Graham can't be computed);
//  US/EU stocks → analysts' mean price target (what investors there usually look at), Graham as fallback;
//  ETFs and crypto → distance from the 52-week high (they have no book value).
// disc = (1 − price / reference) × 100: positive = discount, negative = above the reference.
export function valuation(a) {
  if (!a || a.p == null) return null;
  const mk = (ref, basis, tol, kind) => {
    if (!ref || !(ref > 0)) return null;
    const disc = (1 - a.p / ref) * 100;
    return { ref, basis, disc, up: (ref / a.p - 1) * 100, kind, verdict: kind === 'high' ? null : disc >= tol ? 'desconto' : disc >= -tol ? 'justo' : 'caro' };
  };
  if (a.k === 'fii') return a.pvp > 0 ? mk(a.p / a.pvp, 'valor patrimonial (P/VP ' + n(a.pvp) + ')', 5, 'book') : null;
  if (a.k === 'acao' || a.k === 'stock' || a.k === 'eu') {
    const tg = a.tg && a.na ? mk(a.tg, `preço-alvo médio de ${a.na} analista${a.na > 1 ? 's' : ''}`, 10, 'target') : null;
    const gr = a.gr ? mk(a.gr, 'preço justo de Graham', 20, 'graham') : null;
    const bz = a.bz ? mk(a.bz, 'preço teto de Bazin (DY 6%)', 20, 'bazin') : null;
    return a.m === 'BR' ? (gr || bz || tg) : (tg || gr);
  }
  if (a.h52) return mk(a.h52, a.k === 'crypto' ? 'máxima histórica' : 'máxima de 52 semanas', 0, 'high');
  return null;
}
export const VERDICT = { desconto: ['Com desconto', 'up'], justo: ['Preço justo', 'gold'], caro: ['Acima do justo', 'down'] };

// ---------------- display currency: R$ or US$ per asset ----------------
// Crypto, US assets and commodities default to dollars; everything else to reais. The choice is saved per asset.
export function canSwitch(a) { return !!a && a.k !== 'indice' && a.k !== 'moeda' && a.c !== 'PTS'; }
export function viewCcy(a) {
  if (!canSwitch(a)) return a ? a.c : 'BRL';
  const v = store.ccyv && store.ccyv[refOf(a)]; if (v) return v;
  return a.k === 'crypto' || a.m === 'US' || a.k === 'commodity' ? 'USD' : 'BRL';
}
export function setViewCcy(ref, c) { store.ccyv = store.ccyv || {}; store.ccyv[ref] = c === 'USD' ? 'USD' : 'BRL'; save(); }
export function inCcy(v, from, to) {
  if (v == null || isNaN(v)) return null;
  if (from === to || to === 'PTS' || from === 'PTS') return v;
  const b = toBRL(v, from); if (b == null) return null;
  return to === 'BRL' ? b : S.fx[to] ? b / S.fx[to] : null;
}
// price-like value of an asset, formatted in its display currency
export function px(a, v) { const c = viewCcy(a); return money(inCcy(v === undefined ? a.p : v, a.c, c), c); }

// daily FX history (BRL per unit) from the published series, for converting charts day by day
const fxH = {};
export async function fxDaily(ccy) {
  if (!ccy || ccy === 'BRL' || ccy === 'PTS') return null;
  if (!fxH[ccy]) {
    fxH[ccy] = (async () => {
      const id = ccy + 'BRL=X';
      try {
        if (!S.hist[id]) S.hist[id] = await getJSON(BASE + 'data/hist/' + fid(id) + '.json?t=' + Math.floor(Date.now() / 600000));
        const h = S.hist[id], d = [], m = {};
        h.d.forEach((x, i) => { if (h.c[i] != null) { d.push(x); m[x] = h.c[i]; } });
        return { d, m };
      } catch (e) { return { d: [], m: {} }; }
    })();
  }
  return fxH[ccy];
}
export function rateOn(f, ccy, dayStr) {
  if (!ccy || ccy === 'BRL' || ccy === 'PTS') return 1;
  if (!f || !f.d.length) return S.fx[ccy] || null;
  if (f.m[dayStr] != null) return f.m[dayStr];
  let lo = 0, hi = f.d.length - 1;
  if (dayStr < f.d[0]) return f.m[f.d[0]];
  if (dayStr > f.d[hi]) return S.fx[ccy] || f.m[f.d[hi]];
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (f.d[mid] <= dayStr) lo = mid; else hi = mid - 1; }
  return f.m[f.d[lo]];
}
// chart series in another currency, using each day's exchange rate (intraday uses today's)
export async function seriesIn(ref, range, to) {
  const a = asset(ref), s = await series(ref, range);
  const from = a ? a.c : 'BRL';
  if (!a || from === to || from === 'PTS' || to === 'PTS') return s;
  if (range === '1D') return s.map(x => ({ time: x.time, value: inCcy(x.value, from, to) })).filter(x => x.value != null);
  const [ff, ft] = await Promise.all([fxDaily(from), fxDaily(to)]);
  return s.map(x => {
    const d = typeof x.time === 'number' ? new Date(x.time * 1000).toISOString().slice(0, 10) : x.time;
    const rf = rateOn(ff, from, d), rt = rateOn(ft, to, d);
    return { time: x.time, value: rf && rt ? x.value * rf / rt : null };
  }).filter(x => x.value != null);
}
