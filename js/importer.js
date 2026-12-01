// Reads broker exports in the browser (nothing is uploaded anywhere) and turns them into positions.
// Supported: B3 Área do Investidor (Negociação, Movimentação, Posição .xlsx), Binance (Transaction History
// .csv/.xlsx, Trade History), and any CSV/XLSX with date / ticker / buy-sell / quantity / price columns
// (Inter's US statement and other brokers) — columns are detected by name or chosen by the user.
import * as C from './core.js';
const { S } = C;

// ---------------- file reading ----------------
// .xlsx is a zip of XML files; DecompressionStream inflates it, so no library is needed.
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), out = {};
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip inválido');
  let p = dv.getUint32(e + 16, true);
  const n = dv.getUint16(e + 10, true), td = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (!/\.xml$|\.rels$/.test(name)) continue;
    const ds = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = u8.subarray(ds, ds + size);
    out[name] = method === 0 ? td.decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  return out;
}
const xmlDoc = s => new DOMParser().parseFromString(s, 'application/xml');
const colIdx = r => { let n = 0; for (const ch of r.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
async function readXlsx(buf) {
  const z = await unzip(buf);
  const ss = z['xl/sharedStrings.xml'] ? [...xmlDoc(z['xl/sharedStrings.xml']).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
  const wb = xmlDoc(z['xl/workbook.xml']), rels = z['xl/_rels/workbook.xml.rels'] ? xmlDoc(z['xl/_rels/workbook.xml.rels']) : null;
  const target = {}; if (rels) [...rels.getElementsByTagName('Relationship')].forEach(r => { target[r.getAttribute('Id')] = r.getAttribute('Target'); });
  return [...wb.getElementsByTagName('sheet')].map((sh, i) => {
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let path = target[rid] ? 'xl/' + target[rid].replace(/^\/?xl\//, '') : 'xl/worksheets/sheet' + (i + 1) + '.xml';
    const x = z[path]; if (!x) return { name: sh.getAttribute('name'), rows: [] };
    const rows = [...xmlDoc(x).getElementsByTagName('row')].map(r => {
      const row = [];
      [...r.getElementsByTagName('c')].forEach(c => {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        let val = t === 's' ? ss[+(v && v.textContent)] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(q => q.textContent).join('') : v ? v.textContent : '';
        if (t !== 's' && t !== 'inlineStr' && t !== 'str' && val !== '' && !isNaN(val)) val = +val;
        row[colIdx(c.getAttribute('r') || 'A')] = val;
      });
      return Array.from(row, x => x ?? '');
    });
    return { name: sh.getAttribute('name'), rows };
  });
}
function readCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/).find(l => l.trim()) || '';
  const delim = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return [{ name: 'csv', rows: rows.filter(r => r.some(x => String(x).trim())) }];
}
export async function readFile(file) {
  const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf);
  if (u8[0] === 0x50 && u8[1] === 0x4b) return readXlsx(buf);
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  return readCsv(text);
}

// ---------------- helpers ----------------
export const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
// numbers: 1.234,56 · 1,234.56 · "R$ 10,00" · "0.0012BTC" · Excel numbers
export function num(v) {
  if (typeof v === 'number') return v;
  let s = String(v ?? '').replace(/[^\d,.\-]/g, '');
  if (!s || s === '-') return NaN;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc > ld) s = s.replace(/\./g, '').replace(',', '.');
  else if (ld > lc && lc >= 0) s = s.replace(/,/g, '');
  else if (lc >= 0 && ld < 0) s = s.replace(',', '.');
  return parseFloat(s);
}
// dates: dd/mm/yyyy · yyyy-mm-dd[ hh:mm:ss] · mm/dd/yyyy (when the day is > 12 in the second slot) · Excel serial
export function date(v, usFirst) {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) {
    let [a, b, y] = [+m[1], +m[2], +m[3]]; if (y < 100) y += 2000;
    let d = a, mo = b; if ((usFirst && b <= 31 && a <= 12) || b > 12) { d = b; mo = a; }
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
function headerRow(rows, need) {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const h = rows[i].map(norm);
    if (need.every(k => h.some(x => x === k || x.includes(k)))) return i;
  }
  return -1;
}
const col = (h, ...keys) => { for (const k of keys) { const i = h.findIndex(x => x === k); if (i >= 0) return i; } for (const k of keys) { const i = h.findIndex(x => x.includes(k)); if (i >= 0) return i; } return -1; };

// ticker → site ref. B3 fractional tickers end in F (PETR4F). Unknown tickers keep a ref so the position still exists.
export function refFor(ticker, hint) {
  let t = String(ticker || '').toUpperCase().trim().replace(/\s.*$/, '');
  if (/^[A-Z]{4}\d{1,2}F$/.test(t)) t = t.slice(0, -1);
  if (!t) return null;
  const all = S.market ? S.market.assets : [];
  const br = all.find(a => a.id === t + '.SA'); if (br && hint !== 'US') return 'mkt:' + br.id;
  const ex = all.find(a => a.t === t && a.k !== 'indice'); if (ex) return 'mkt:' + ex.id;
  if (/^[A-Z]{4}\d{1,2}$/.test(t)) return 'mkt:' + t + '.SA';
  return 'mkt:' + t.replace('.', '-');
}
const STABLE = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'DAI', 'USD']);
export function cgFor(sym) {
  sym = String(sym || '').toUpperCase().replace(/^LD(?=[A-Z]{2,})/, '');
  const c = S.crypto.find(x => x.t === sym);
  return c ? c.id : null;
}

// ---------------- detection ----------------
// Each parser returns { kind, label, trades: [{d, ref, side:'C'|'V', q, px}], pos: [{ref, q, name?}], events, bn, rf, n }
export function detect(sheets, fname) {
  const out = [];
  for (const sh of sheets) {
    const rows = sh.rows; if (!rows.length) continue;
    let i;
    if ((i = headerRow(rows, ['data do negocio', 'codigo de negociacao'])) >= 0) out.push(b3Trades(rows, i));
    else if ((i = headerRow(rows, ['entrada/saida', 'movimentacao', 'produto'])) >= 0) out.push(b3Moves(rows, i));
    else if ((i = headerRow(rows, ['codigo de negociacao', 'quantidade'])) >= 0) out.push(b3Position(rows, i, sh.name));
    else if ((i = headerRow(rows, ['produto', 'valor atualizado'])) >= 0) out.push(b3Fixed(rows, i, sh.name));
    else if ((i = headerRow(rows, ['utc_time', 'operation', 'coin', 'change'])) >= 0) out.push(bnTx(rows, i));
    else if ((i = headerRow(rows, ['pair', 'side', 'executed'])) >= 0 || (i = headerRow(rows, ['pair', 'side', 'price', 'amount'])) >= 0) out.push(bnTrades(rows, i));
    else { const g = generic(rows); if (g) out.push(g); }
  }
  out.forEach(o => { o.file = fname; });
  return out;
}
function b3Trades(rows, hi) {
  const h = rows[hi].map(norm), cD = col(h, 'data do negocio'), cT = col(h, 'tipo de movimentacao'), cM = col(h, 'mercado'), cC = col(h, 'codigo de negociacao'), cQ = col(h, 'quantidade'), cP = col(h, 'preco');
  const trades = [];
  rows.slice(hi + 1).forEach(r => {
    const tk = r[cC], q = num(r[cQ]), px = num(r[cP]), d = date(r[cD]);
    const mk = norm(r[cM]); if (!tk || !d || !(q > 0) || (mk && !mk.includes('vista') && !mk.includes('fracion'))) return;
    trades.push({ d, ref: refFor(tk, 'BR'), t: String(tk).replace(/F$/, ''), side: norm(r[cT]).startsWith('v') ? 'V' : 'C', q, px });
  });
  return { kind: 'b3neg', label: 'B3 · Negociação', trades, n: trades.length };
}
function b3Moves(rows, hi) {
  const h = rows[hi].map(norm), cIO = col(h, 'entrada/saida'), cD = col(h, 'data'), cM = col(h, 'movimentacao'), cP = col(h, 'produto'), cQ = col(h, 'quantidade'), cU = col(h, 'preco unitario', 'preco'), cV = col(h, 'valor da operacao', 'valor');
  const trades = [], events = [], income = [];
  rows.slice(hi + 1).forEach(r => {
    const mv = norm(r[cM]), d = date(r[cD]), tk = String(r[cP] || '').split(' - ')[0].trim(), q = num(r[cQ]), inOut = norm(r[cIO]);
    if (!d || !/^[A-Z]{4}\d{1,2}F?$/i.test(tk)) return;
    const ref = refFor(tk, 'BR');
    if (mv.includes('liquidacao') && q > 0) trades.push({ d, ref, t: tk, side: inOut.startsWith('d') ? 'V' : 'C', q, px: num(r[cU]) || (num(r[cV]) / q) || 0 });
    else if ((mv.includes('desdobro') || mv.includes('bonificacao')) && q > 0 && inOut.startsWith('c')) events.push({ d, ref, t: tk, side: 'B', q, px: 0 });
    else if (mv.includes('grupamento') && q > 0) events.push({ d, ref, t: tk, side: 'G', q, px: 0 });
    else if (/dividendo|juros sobre capital|rendimento/.test(mv) && inOut.startsWith('c')) income.push({ d, ref, v: num(r[cV]) || 0, ty: mv.includes('juros sobre capital') ? 'jcp' : mv.includes('rendimento') ? 'rend' : 'div' });
  });
  return { kind: 'b3mov', label: 'B3 · Movimentação', trades, events, income, n: trades.length + events.length };
}
function b3Position(rows, hi, sheet) {
  const h = rows[hi].map(norm), cC = col(h, 'codigo de negociacao'), cQ = col(h, 'quantidade'), cN = col(h, 'produto'), cJ = col(h, 'cnpj');
  const pos = [];
  rows.slice(hi + 1).forEach(r => { const tk = r[cC], q = num(r[cQ]); if (tk && q > 0 && /^[A-Z0-9]{4,7}$/i.test(String(tk).trim())) { const cnpj = cJ >= 0 ? String(r[cJ] || '').replace(/[^\d./-]/g, '').slice(0, 18) : ''; pos.push({ ref: refFor(tk, 'BR'), t: String(tk).trim(), q, name: r[cN], cnpj }); } });
  // the same asset can be held at two brokers: add them up
  const by = {}; pos.forEach(p => { if (by[p.ref]) by[p.ref].q += p.q; else by[p.ref] = Object.assign({}, p); });
  return { kind: 'b3pos', label: 'B3 · Posição' + (sheet && sheet !== 'csv' ? ' (' + sheet + ')' : ''), pos: Object.values(by), n: Object.keys(by).length };
}
function b3Fixed(rows, hi, sheet) {
  const h = rows[hi].map(norm), cN = col(h, 'produto'), cV = col(h, 'valor atualizado'), cA = col(h, 'valor aplicado'), cI = col(h, 'instituicao');
  const rf = [];
  rows.slice(hi + 1).forEach(r => { const v = num(r[cV]); if (r[cN] && v > 0) rf.push({ name: String(r[cN]).trim() + (cI >= 0 && r[cI] ? ' · ' + String(r[cI]).split(/\s+/)[0] : ''), v, cost: cA >= 0 ? num(r[cA]) || null : null }); });
  return { kind: 'b3rf', label: 'B3 · ' + (sheet || 'Renda fixa'), rf, n: rf.length };
}
function bnTx(rows, hi) {
  const h = rows[hi].map(norm), cT = col(h, 'utc_time'), cA = col(h, 'account'), cO = col(h, 'operation'), cC = col(h, 'coin'), cX = col(h, 'change');
  const bn = rows.slice(hi + 1).map(r => [String(r[cT]), String(r[cA] || ''), String(r[cO] || ''), String(r[cC] || '').toUpperCase(), num(r[cX])]).filter(r => r[0] && r[3] && isFinite(r[4]));
  return { kind: 'bntx', label: 'Binance · Histórico de transações', bn, n: bn.length };
}
function bnTrades(rows, hi) {
  const h = rows[hi].map(norm), cD = col(h, 'date(utc)', 'date', 'time'), cP = col(h, 'pair', 'symbol'), cS = col(h, 'side'), cX = col(h, 'executed', 'filled'), cPr = col(h, 'average price', 'price'), cAm = col(h, 'amount', 'trading total', 'total');
  const trades = [];
  rows.slice(hi + 1).forEach(r => {
    const pair = String(r[cP] || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), d = date(r[cD]); if (!pair || !d) return;
    const quote = ['BRL', 'USDT', 'FDUSD', 'USDC', 'BUSD', 'TUSD', 'BTC', 'ETH', 'BNB'].find(q => pair.endsWith(q) && pair.length > q.length); if (!quote) return;
    const base = pair.slice(0, -quote.length), q = num(r[cX]), total = num(r[cAm]);
    let px = num(r[cPr]); if (!(px > 0) && total > 0 && q > 0) px = total / q;
    if (!(q > 0) || !(px > 0)) return;
    trades.push({ d, cg: base, quote, side: norm(r[cS]).startsWith('s') ? 'V' : 'C', q, px });
  });
  return { kind: 'bntrade', label: 'Binance · Histórico de negociações', trades, n: trades.length };
}
// Inter (US statement) and other brokers: find the columns by name; if that fails the UI asks for them.
export const GEN_FIELDS = [['d', 'Data'], ['t', 'Ativo / ticker'], ['s', 'Compra ou venda'], ['q', 'Quantidade'], ['p', 'Preço'], ['v', 'Valor total']];
const GEN_KEYS = {
  d: ['data do negocio', 'trade date', 'data', 'date', 'settlement date', 'dia'],
  t: ['ticker', 'symbol', 'simbolo', 'ativo', 'codigo', 'papel', 'instrumento', 'produto', 'security', 'asset'],
  s: ['tipo de operacao', 'operacao', 'tipo', 'side', 'c/v', 'natureza', 'action', 'transaction type', 'type', 'descricao', 'description'],
  q: ['quantidade', 'qtd', 'quantity', 'shares', 'qty', 'cotas'],
  p: ['preco unitario', 'preco medio', 'preco', 'price', 'unit price', 'valor unitario'],
  v: ['valor total', 'valor liquido', 'total', 'amount', 'net amount', 'valor']
};
export function generic(rows, map) {
  let hi = -1, m = map;
  if (!m) {
    for (let i = 0; i < Math.min(rows.length, 15) && hi < 0; i++) {
      const h = rows[i].map(norm), mm = {}, used = new Set();
      for (const [k] of GEN_FIELDS) { const keys = GEN_KEYS[k]; let c = -1; for (const key of keys) { c = h.findIndex((x, j) => !used.has(j) && x === key); if (c >= 0) break; } if (c < 0) for (const key of keys) { c = h.findIndex((x, j) => !used.has(j) && x.includes(key)); if (c >= 0) break; } if (c >= 0) { mm[k] = c; used.add(c); } }
      if (mm.t != null && mm.q != null && (mm.p != null || mm.v != null)) { hi = i; m = mm; }
    }
    if (hi < 0) return { kind: 'unknown', label: 'Formato não reconhecido', rows, n: 0 };
  } else hi = m.hi;
  const trades = [];
  const usDates = rows.slice(hi + 1, hi + 60).some(r => { const s = String(r[m.d] ?? ''); const x = s.match(/^(\d{1,2})\/(\d{1,2})\//); return x && +x[2] > 12; });
  rows.slice(hi + 1).forEach(r => {
    const tk = String(r[m.t] ?? '').trim(); let q = num(r[m.q]); const d = m.d != null ? date(r[m.d], usDates) : new Date().toISOString().slice(0, 10);
    if (!tk || !isFinite(q) || q === 0 || !d) return;
    const sideTxt = m.s != null ? norm(r[m.s]) : '';
    if (sideTxt && /dividend|rendiment|juros|tax|imposto|fee|taxa|deposit|withdraw|transfer|saque|deposito/.test(sideTxt) && !/buy|sell|compra|venda/.test(sideTxt)) return;
    let side = /sell|venda|^v$|^s$|sold|vend/.test(sideTxt) ? 'V' : /buy|compra|^c$|^b$|bought/.test(sideTxt) ? 'C' : q < 0 ? 'V' : 'C';
    q = Math.abs(q);
    let px = m.p != null ? Math.abs(num(r[m.p])) : NaN; if (!(px > 0) && m.v != null) px = Math.abs(num(r[m.v])) / q;
    if (!(px > 0)) return;
    const sym = tk.toUpperCase().match(/[A-Z][A-Z0-9.\-]{0,9}/); if (!sym) return;
    trades.push({ d, ref: refFor(sym[0]), t: sym[0], side, q, px });
  });
  return { kind: 'gen', label: 'Planilha de negociações', trades, n: trades.length, map: Object.assign({ hi }, m), header: rows[hi] };
}

// ---------------- building positions ----------------
const key = t => [t.d, t.ref || t.cg, t.side, +(+t.q).toFixed(8), +(+t.px).toFixed(6)].join('|');
// Merge new trades into the stored list (re-importing the same months never duplicates).
// Identical trades in the same file (two equal fills on one day) are kept by numbering them.
export function mergeTrades(stored, incoming) {
  const have = {}; stored.forEach(t => { const k = t.k; have[k] = (have[k] || 0) + 1; });
  const seen = {}, out = stored.slice();
  incoming.forEach(t => { const b = key(t); seen[b] = (seen[b] || 0) + 1; const k = b + '#' + seen[b]; if (!have[k]) { out.push(Object.assign({ k }, t)); have[k] = 1; } });
  return out;
}
export function mergeRows(stored, incoming) { const s = new Set(stored.map(r => r.join('|'))); return stored.concat(incoming.filter(r => { const k = r.join('|'); if (s.has(k)) return false; s.add(k); return true; })); }
// quantity and average price per ref from trades + split/bonus events (B3: total cost stays the same)
export function fromTrades(list) {
  const by = {};
  list.slice().sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : (a.side === 'C' ? -1 : 1))).forEach(t => {
    const r = t.ref; if (!r) return;
    const s = by[r] || (by[r] = { ref: r, t: t.t, q: 0, avg: null, n: 0 });
    s.n++;
    if (t.side === 'C') { s.avg = ((s.avg || 0) * s.q + t.q * t.px) / (s.q + t.q); s.q += t.q; }
    else if (t.side === 'V') { s.q = Math.max(0, s.q - t.q); if (s.q < 1e-9) { s.q = 0; s.avg = null; } }
    else if (t.side === 'A') s.q += t.q;   // received without a known cost (transfer in): quantity only
    else if (t.side === 'B') { if (s.q > 0) { s.avg = s.avg * s.q / (s.q + t.q); s.q += t.q; } }
    else if (t.side === 'G') { if (s.q > 0 && t.q < s.q) { s.avg = s.avg * s.q / t.q; s.q = t.q; } }
  });
  return by;
}
// Binance transaction history: balance per coin = sum of changes; average cost from trades grouped by timestamp
export function fromBinance(rows, usd) {
  const bal = {}, groups = {};
  rows.forEach(([t, acc, op, coin, ch]) => {
    const c = coin.replace(/^LD(?=[A-Z]{2,})/, '');
    bal[c] = (bal[c] || 0) + ch;
    const o = norm(op);
    if (/buy|sell|spend|sold|revenue|convert|transaction related|otc|small assets|fee/.test(o)) (groups[t] || (groups[t] = [])).push([c, ch, o]);
  });
  const cost = {};
  Object.keys(groups).sort().forEach(t => {
    const g = groups[t];
    const qc = (g.find(([c, , o]) => (c === 'BRL' || STABLE.has(c)) && !o.includes('fee')) || [])[0];
    if (!qc) return;
    const qv = qc === 'BRL' ? 1 : usd, qsum = g.filter(([c, , o]) => c === qc && !o.includes('fee')).reduce((s, x) => s + x[1], 0);
    const bought = {}; g.filter(([c, , o]) => c !== qc && !o.includes('fee')).forEach(([c, ch]) => { bought[c] = (bought[c] || 0) + ch; });
    const coins = Object.keys(bought);
    coins.forEach(c => {
      const ch = bought[c], s = cost[c] || (cost[c] = { q: 0, avg: null });
      if (ch > 0 && qsum < 0 && coins.length === 1) { const brl = -qsum * qv; s.avg = ((s.avg || 0) * s.q + brl) / (s.q + ch); s.q += ch; }
      else if (ch < 0) s.q = Math.max(0, s.q + ch);
    });
  });
  return Object.entries(bal).filter(([, v]) => v > 1e-8).map(([c, q]) => ({ coin: c, q, avg: cost[c] && cost[c].avg ? cost[c].avg : null }));
}
