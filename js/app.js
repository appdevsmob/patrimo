import * as C from './core.js';
import * as I from './importer.js';
import * as IR from './ir.js';
import * as Auth from './auth.js';
import { spark, donut, area, areaPush, lines, bars, cardChart, treemap } from './charts.js';

const { S, store } = C;
// this page must not run inside another site's frame (clickjacking): a meta CSP cannot say frame-ancestors
if (window.top !== window.self) { let same = false; try { same = window.top.location.origin === location.origin; } catch (e) { } if (!same) { document.documentElement.innerHTML = ''; throw new Error('framed'); } }
await Auth.boot();
const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const TABS = ['painel', 'mercado', 'oportunidades', 'carteiras', 'proventos', 'ferramentas', 'ir', 'widgets'];
const REF_OK = /^(mkt|cg):[A-Za-z0-9.^=\-_]{1,40}$/;
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('ativo/')) { const r = h.slice(6); return { tab: null, ref: REF_OK.test(r) ? r : null }; }
  return { tab: TABS.includes(h.split('?')[0]) ? h.split('?')[0] : 'painel', ref: null };
}
let tab = route().tab || 'painel', pendingRef = route().ref;
const assetURL = ref => location.pathname + '#ativo/' + encodeURIComponent(ref);
const openTab = ref => window.open(assetURL(ref), '_blank', 'noopener');

// ---------------- helpers ----------------
function icon(a) {
  if (a && a.img) return `<span class="ic"><img src="${C.esc(a.img)}" alt="" loading="lazy"></span>`;
  const col = { acao: '#c8f560', fii: '#2dd4bf', etf: '#60a5fa', bdr: '#c084fc', stock: '#a78bfa', etf_us: '#818cf8', eu: '#f472b6', etf_eu: '#fb7185', indice: '#94a3b8', moeda: '#f5c451', commodity: '#f59e0b', rf: '#94a3b8', cash: '#64748b' }[a && a.k] || '#8b8b98';
  const t = ((a && a.t) || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 4);
  return `<span class="ic" style="color:${col}">${C.esc(t)}</span>`;
}
function assetCell(a, sub) {
  return `<div class="asset">${icon(a)}<div style="min-width:0"><b>${C.esc(a.t)}${C.isDeal(a) ? '<span class="tag deal">DESCONTO</span>' : ''}</b><small>${C.esc(sub ?? a.n)}</small></div></div>`;
}
function starBtn(ref) {
  const on = store.watch.includes(ref);
  return `<button class="star ${on ? 'on' : ''}" data-star="${C.esc(ref)}" title="Acompanhar"><svg viewBox="0 0 24 24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg></button>`;
}
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
function money(v, d) { return `<span class="money">${C.brl(v, d)}</span>`; }
function scoreColor(sc) { return sc >= 70 ? ['rgba(200,245,96,.14)', '#c8f560'] : sc >= 40 ? ['rgba(245,196,81,.12)', '#f5c451'] : ['#16161c', '#8b8b98']; }
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';

// ---------------- tabs ----------------
function setTab(t) {
  tab = t; closeModal();
  if (location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t);
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  view.innerHTML = '';
  ({ painel: renderPainel, mercado: renderMercado, oportunidades: renderOpps, carteiras: renderCarteiras, proventos: renderProventos, ferramentas: renderFerramentas, ir: renderIR, widgets: renderWidgets }[t] || renderPainel)();
  window.scrollTo(0, 0);
}
document.addEventListener('click', e => {
  const tb = e.target.closest('[data-tab]'); if (tb) { setTab(tb.dataset.tab); return; }
  const st = e.target.closest('[data-star]');
  if (st) { e.stopPropagation(); const r = st.dataset.star, i = store.watch.indexOf(r); i >= 0 ? store.watch.splice(i, 1) : store.watch.push(r); C.save(); toast(i >= 0 ? 'Removido de acompanhando' : 'Acompanhando'); if (r.startsWith('cg:') && !S.cg[r.slice(3)]) C.fetchCrypto(); return; }
  const add = e.target.closest('[data-add]'); if (add) { e.stopPropagation(); openAdd({ ref: add.dataset.add }); return; }
  const cc = e.target.closest('[data-ccy]'); if (cc) { e.stopPropagation(); e.preventDefault(); const [r, c] = cc.dataset.ccy.split('|'); C.setViewCcy(r, c); return; }
  const op = e.target.closest('[data-open]');
  if (op) { e.preventDefault(); if (e.ctrlKey || e.metaKey || e.shiftKey) openTab(op.dataset.open); else openAsset(op.dataset.open); return; }
});
// right click (mouse) or middle click on an asset opens it in a new tab
document.addEventListener('contextmenu', e => {
  const op = e.target.closest('[data-open]'); if (!op || !matchMedia('(pointer: fine)').matches) return;
  e.preventDefault(); openTab(op.dataset.open);
});
document.addEventListener('auxclick', e => { const op = e.button === 1 && e.target.closest('[data-open]'); if (op) { e.preventDefault(); openTab(op.dataset.open); } });
window.addEventListener('hashchange', () => { const r = route(); if (r.ref) openAsset(r.ref); else if (r.tab !== tab) setTab(r.tab); });

// ---------------- header: status, tape, search, privacy ----------------
function renderStatus() {
  const el = $('#status'); if (!S.marketAt) return;
  const mins = (Date.now() - S.marketAt) / 60000;
  el.classList.toggle('stale', mins > 45);
  const t = Math.max(S.marketAt, S.b3At || 0);
  el.classList.toggle('stale', (Date.now() - t) / 60000 > 45);
  el.querySelector('span').textContent = (S.b3At ? 'B3 ' : 'Cotações de ') + new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + (S.cryptoAt ? ' · cripto ao vivo' : '');
  el.title = 'Bolsa brasileira: direto da B3, lida a cada minuto (a própria B3 libera com 15 min de atraso, como no Google e no Status Invest). EUA/Europa: Yahoo Finance. Cripto: ao vivo.';
}
function renderTape() {
  const ids = ['mkt:^BVSP', 'mkt:^GSPC', 'mkt:^IXIC', 'mkt:^STOXX50E', 'mkt:USDBRL=X', 'mkt:EURBRL=X', 'cg:bitcoin', 'cg:ethereum', 'mkt:GC=F', 'mkt:CL=F'];
  const html = ids.map(r => { const a = C.asset(r); if (!a) return ''; return `<span data-open="${r}"><b>${C.esc(a.k === 'crypto' ? a.t : a.n)}</b>${a.k === 'moeda' ? 'R$ ' + C.n(a.p, 4) : a.k === 'crypto' ? C.px(a) : C.price(a.p)} <em class="${C.cls(a.ch)}" style="font-style:normal">${C.pct(a.ch)}</em></span>`; }).join('');
  if (html) $('#tape').innerHTML = html + html;
}
$('#eye').onclick = () => { store.hide = !store.hide; C.save(); };
function applyHide() { document.body.classList.toggle('blur', !!store.hide); }
// search: a pop-up with the results below the field (computer and phone)
const q = $('#q');
function matches(term, limit = 8, kinds) {
  const t = term.trim().toUpperCase(), tp = t.replace(/[^A-Z0-9]/g, '');
  const all = C.allAssets().filter(a => !kinds || kinds(a));
  if (!t) return [];
  const score = a => { const tk = a.t.toUpperCase(), nm = (a.n || '').toUpperCase(); return tk === t || tk.replace(/[^A-Z0-9]/g, '') === tp ? 0 : tk.startsWith(t) ? 1 : nm.startsWith(t) ? 2 : nm.includes(t) ? 3 : tk.includes(t) ? 4 : 9; };
  return all.map(a => [score(a), a]).filter(x => x[0] < 9).sort((x, y) => x[0] - y[0] || (C.mcapBRL(y[1]) || 0) - (C.mcapBRL(x[1]) || 0)).slice(0, limit).map(x => x[1]);
}
const S_KINDS = [['all', 'Todos', null], ['acao', 'Ações BR', a => a.k === 'acao'], ['fii', 'FIIs', a => a.k === 'fii'], ['stock', 'EUA', a => a.k === 'stock' || a.k === 'etf_us'], ['etf', 'ETFs', a => a.k.startsWith('etf')], ['bdr', 'BDRs', a => a.k === 'bdr'], ['eu', 'Europa', a => a.k === 'eu' || a.k === 'etf_eu'], ['crypto', 'Cripto', a => a.k === 'crypto'], ['idx', 'Índices e moedas', a => OUTROS.has(a.k)]];
const recent = () => { try { return JSON.parse(localStorage.getItem('patrimo:recent') || '[]').filter(r => REF_OK.test(r)); } catch (e) { return []; } };
function pushRecent(ref) { try { localStorage.setItem('patrimo:recent', JSON.stringify([ref].concat(recent().filter(r => r !== ref)).slice(0, 8))); } catch (e) { } }
function searchRow(a, ref) {
  ref = ref || C.refOf(a);
  return `<a class="srow" href="${C.esc(assetURL(ref))}" data-open="${C.esc(ref)}">${assetCell(a, (C.KIND[a.k] || '') + (a.n ? ' · ' + a.n : ''))}
    <span class="sp"><b class="num">${a.p != null ? (OUTROS.has(a.k) && a.c === 'PTS' ? C.n(a.p, 0) + ' pts' : C.px(a)) : ''}</b><small class="num ${C.cls(a.ch)}">${a.ch != null ? C.pct(a.ch) : ''}</small></span></a>`;
}
function openSearch(initial = '') {
  const box = openModal(`<div class="sbar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="sq" placeholder="Buscar ação, FII, ETF, BDR, cripto, índice…" autocomplete="off" spellcheck="false" aria-label="Buscar ativo" value="${C.esc(initial)}"></div>
    <div class="chips sch" id="sch">${S_KINDS.map(([k, l], i) => `<button data-k="${k}" class="${i ? '' : 'on'}">${l}</button>`).join('')}</div><div class="slist" id="slist"></div>`);
  box.classList.add('searchbox');
  const qi = box.querySelector('#sq'), list = box.querySelector('#slist'); let kind = 'all', seq = 0, sel = -1;
  const draw = async () => {
    const term = qi.value, my = ++seq, f = S_KINDS.find(x => x[0] === kind)[2];
    sel = -1;
    if (!term.trim()) {
      const rec = recent().map(r => C.asset(r)).filter(Boolean).filter(a => !f || f(a));
      const pop = C.allAssets().filter(a => (!f || f(a)) && !OUTROS.has(a.k) || (f && f(a))).sort((x, y) => (C.mcapBRL(y) || 0) - (C.mcapBRL(x) || 0)).slice(0, 12);
      list.innerHTML = (rec.length ? '<div class="sh">Vistos recentemente</div>' + rec.map(a => searchRow(a)).join('') : '') + '<div class="sh">' + (f ? 'Maiores' : 'Mais negociados') + '</div>' + pop.map(a => searchRow(a)).join('');
      return;
    }
    const res = matches(term, 40, f);
    list.innerHTML = res.map(a => searchRow(a)).join('') || '<div class="sh">Procurando…</div>';
    if ((kind === 'all' || kind === 'crypto') && res.length < 6 && term.trim().length >= 2) {
      let extra = []; try { extra = (await C.searchCrypto(term)).filter(c => !res.some(r => C.refOf(r) === c.id)); } catch (e) { }
      if (my !== seq) return;
      list.innerHTML = res.map(a => searchRow(a)).join('') + extra.slice(0, 8).map(c => searchRow(c, c.id)).join('') || '<div class="sh">Nada encontrado. Tente o ticker (PETR4, AAPL, BTC) ou o nome.</div>';
    }
  };
  qi.oninput = draw;
  qi.onkeydown = e => {
    const rows = [...list.querySelectorAll('.srow')];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(rows.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); rows.forEach((r, i) => r.classList.toggle('on', i === sel)); rows[sel]?.scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter') { const r = rows[sel >= 0 ? sel : 0]; if (r) openAsset(r.dataset.open); }
  };
  box.querySelector('#sch').onclick = e => { const b = e.target.closest('button'); if (!b) return; kind = b.dataset.k; box.querySelectorAll('#sch button').forEach(x => x.classList.toggle('on', x === b)); draw(); qi.focus(); };
  draw(); setTimeout(() => { qi.focus(); qi.setSelectionRange(qi.value.length, qi.value.length); }, 40);
}
q.readOnly = true;
q.addEventListener('click', () => openSearch());
q.addEventListener('focus', () => { q.blur(); openSearch(); });
document.addEventListener('keydown', e => { if ((e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); openSearch(); } });

// ---------------- PAINEL ----------------
let pRange = '6M', pSig = '';
const BENCH = [['CDI', '#94a3b8'], ['IPCA', '#f5c451'], ['Ibovespa', '#60a5fa'], ['S&P 500', '#f472b6']];
const pBench = new Set(JSON.parse(localStorage.getItem('patrimo:bench') || '[]'));
function renderPainel() {
  const opts = ['<option value="all">Todas as carteiras</option>'].concat(store.wallets.map(w => `<option value="${w.id}">${C.esc(w.name)}</option>`)).join('');
  view.innerHTML = `
  <div class="head"><div><h1>Painel</h1><p class="sub">Mostrando <select id="wsel" class="input" style="padding:4px 8px">${opts}</select></p></div>
    <button class="btn pri" data-add="">${PLUS}Adicionar ativo</button></div>
  <div class="macro" id="macro"></div>
  <div id="pbody"></div>
  <div class="card" style="margin-top:14px"><div class="cardhead"><h2>Acompanhando</h2><button class="btn sm ghost" data-tab="mercado">Adicionar</button></div><div class="watch" id="watch"></div></div>`;
  $('#wsel').value = store.active; $('#wsel').onchange = e => { store.active = e.target.value; C.save(); pSig = ''; updatePainel(); };
  pSig = '';
  updatePainel();
}
function macroHTML() {
  const R = S.rates, usd = C.asset('mkt:USDBRL=X'), btc = C.asset('cg:bitcoin'), ibov = C.asset('mkt:^BVSP');
  const it = (l, v, sub, ref) => `<div class="mi"${ref ? ` data-open="${ref}"` : ''}><small>${l}</small><b class="num">${v}</b>${sub ? `<span class="num ${sub[1] || 'dim'}">${sub[0]}</span>` : ''}</div>`;
  return [
    it('Selic', R ? C.n(R.selic) + '% a.a.' : '…', ['meta do Copom']),
    it('CDI', R ? C.n(R.cdi_year) + '% a.a.' : '…', ['anualizado']),
    it('IPCA', R ? C.n(R.ipca_12m) + '%' : '…', ['últimos 12 meses']),
    it('Juro real', R ? C.n(((1 + R.selic / 100) / (1 + R.ipca_12m / 100) - 1) * 100) + '%' : '…', ['Selic − IPCA']),
    usd ? it('Dólar', 'R$ ' + C.n(S.fx.USD || usd.p, 3), [C.pct(usd.ch), C.cls(usd.ch)], 'mkt:USDBRL=X') : '',
    ibov ? it('Ibovespa', C.n(ibov.p, 0) + ' pts', [C.pct(ibov.ch), C.cls(ibov.ch)], 'mkt:^BVSP') : '',
    btc ? it('Bitcoin', C.px(btc), [C.pct(btc.ch), C.cls(btc.ch)], 'cg:bitcoin') : ''
  ].join('');
}
function updatePainel() {
  if (tab !== 'painel') return;
  const mc = $('#macro'); if (mc) mc.innerHTML = macroHTML();
  const sum = C.viewSummary(), body = $('#pbody');
  if (!sum.rows.length) {
    body.innerHTML = `<div class="card emptystate"><h2>Monte sua carteira</h2><p>Adicione ações, FIIs, ETFs, ativos dos EUA e da Europa, criptomoedas, renda fixa e caixa. Tudo fica salvo só neste navegador.</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap"><button class="btn pri" id="esync">Importar da B3, Binance ou Inter</button><button class="btn" data-add="">${PLUS}Adicionar ativo</button><button class="btn" id="demo">Ver carteira de exemplo</button></div></div>`;
    $('#demo').onclick = loadDemo; $('#esync').onclick = () => openSync(store.wallets[0].id);
  } else {
    if (!$('#pchart')) {
      body.innerHTML = `<div class="grid g2">
        <div class="card hero"><div class="label">Patrimônio total</div><div class="total num" id="ptotal"></div><div id="pdelta"></div>
          <div class="seg" id="prange" style="margin-top:12px">${['1M', '6M', '1A'].map(r => `<button data-r="${r}" class="${r === pRange ? 'on' : ''}">${r}</button>`).join('')}</div>
          <div class="bench" id="pbench">${BENCH.map(([k, c]) => `<label class="${pBench.has(k) ? 'on' : ''}"><input type="checkbox" value="${k}" ${pBench.has(k) ? 'checked' : ''}><i style="background:${c}"></i>${k}</label>`).join('')}</div>
          <div class="chart" id="pchart"></div><div class="dim" style="font-size:11.5px">Evolução aproximada com as quantidades atuais e o câmbio de hoje. Marque um índice para comparar em %.</div></div>
        <div class="card"><div class="cardhead"><h2>Alocação</h2><span class="muted" id="pcount"></span></div><div class="alloc" id="alloc"></div>
          <div class="cardhead" style="margin:18px 0 8px"><h2>Renda passiva</h2><button class="btn sm ghost" data-tab="proventos">Ver proventos</button></div><div id="pincome"></div>
          <div class="cardhead" style="margin:18px 0 8px"><h2>Destaques do dia</h2></div><div id="movers"></div></div></div>
        <div class="card" style="margin-top:14px"><div class="cardhead"><h2>Posições</h2><button class="btn sm ghost" data-tab="carteiras">Gerenciar</button></div><div style="overflow-x:auto"><table class="table" id="ptable"></table></div></div>`;
      $('#pbench').onchange = e => { const k = e.target.value; e.target.checked ? pBench.add(k) : pBench.delete(k); e.target.parentNode.classList.toggle('on', e.target.checked); localStorage.setItem('patrimo:bench', JSON.stringify([...pBench])); pSig = ''; drawPortfolioChart(); };
      $('#prange').onclick = e => { const b = e.target.closest('button'); if (!b) return; pRange = b.dataset.r; $('#prange').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); pSig = ''; drawPortfolioChart(); };
    }
    $('#ptotal').innerHTML = money(sum.value);
    $('#pdelta').innerHTML = `<span class="pill ${C.cls(sum.day)}"><span class="money">${C.brl(sum.day)}</span> · ${C.pct(sum.dayPct)} hoje</span>` +
      (sum.pnlPct != null ? ` <span class="pill ${C.cls(sum.pnl)}" title="Comparado ao preço médio informado">Rentab. <span class="money">${C.brl(sum.pnl)}</span> · ${C.pct(sum.pnlPct)}</span>` : '');
    const parts = C.allocation(sum.rows);
    $('#alloc').innerHTML = donut(parts, C.CLASS_COLOR) + '<div class="legend">' + parts.map(([k, v]) => `<div><i style="background:${C.CLASS_COLOR[k]}"></i><span>${k}</span><b class="num">${C.n(v / sum.value * 100, 1)}%</b></div>`).join('') + '</div>';
    $('#pcount').textContent = sum.rows.length + ' ativos';
    const inc = C.income(sum.rows);
    $('#pincome').innerHTML = `<div style="display:flex;justify-content:space-between;align-items:baseline"><span class="muted">Média projetada por mês</span><b class="num money" style="font-size:18px">${C.brl(inc.month)}</b></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:4px"><span class="muted">Próximos 12 meses</span><span class="num money">${C.brl(inc.year)}</span></div>`;
    const mv = sum.rows.filter(r => r.v.a && r.v.a.ch != null).sort((a, b) => Math.abs(b.v.a.ch) - Math.abs(a.v.a.ch)).slice(0, 4);
    $('#movers').innerHTML = mv.length ? mv.map(r => `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;cursor:pointer" data-open="${r.p.ref}">${assetCell(r.v.a)}<span class="num ${C.cls(r.v.a.ch)}">${C.pct(r.v.a.ch)}</span></div>`).join('') : '<p class="muted">Sem variação ainda.</p>';
    const rows = sum.rows.slice().sort((a, b) => b.v.value - a.v.value);
    $('#ptable').innerHTML = `<tr><th>Ativo</th><th class="r hide-m">Preço</th><th class="r">Hoje</th><th class="r">Valor</th><th class="r hide-m" title="Sobre o preço médio, na moeda do ativo">Rentab.</th><th class="r hide-m">Peso</th></tr>` + rows.map(({ p, v, w }) => {
      const a = v.a || { t: v.ticker, n: v.name, k: v.kind };
      const sub = (v.a ? C.KIND[a.k] : C.KIND[p.type]) + (store.active === 'all' && store.wallets.length > 1 ? ' · ' + w.name : '') + (v.ok ? '' : ' · sem cotação');
      const dayPct = v.a ? v.a.ch : (v.value - v.day ? v.day / (v.value - v.day) * 100 : 0);
      const pnl = v.cost != null && v.cost ? (v.value / v.cost - 1) * 100 : null;
      return `<tr class="click" ${p.ref ? `data-open="${p.ref}"` : `data-edit="${w.id}:${p.id}"`}>
        <td>${assetCell(Object.assign({}, a, { n: p.type === 'rf' || p.type === 'cash' ? v.name : a.n }), sub)}</td>
        <td class="r num hide-m">${v.a ? C.px(v.a) : '—'}</td>
        <td class="r num ${C.cls(dayPct)}">${C.pct(dayPct)}</td>
        <td class="r num">${money(v.value)}</td>
        <td class="r num hide-m ${C.cls(pnl)}">${C.pct(pnl)}</td>
        <td class="r num hide-m muted">${C.n(v.value / sum.value * 100, 1)}%</td></tr>`;
    }).join('');
    $('#ptable').onclick = e => { const tr = e.target.closest('[data-edit]'); if (tr) { const [wid, pid] = tr.dataset.edit.split(':'); editPos(wid, pid); } };
    drawPortfolioChart();
  }
  const w = $('#watch');
  if (w) w.innerHTML = store.watch.map(r => { const a = C.asset(r); if (!a) return ''; return `<div class="wcard" data-open="${r}"><div class="row"><b>${C.esc(a.k === 'indice' || a.k === 'moeda' || a.k === 'commodity' ? a.n : a.t)}</b><span class="num ${C.cls(a.ch)}">${C.pct(a.ch)}</span></div><div class="px num">${C.canSwitch(a) ? C.px(a) : C.money(a.p, a.c)}</div>${spark(a.sp)}</div>`; }).join('') || '<p class="muted">Clique na estrela ☆ de qualquer ativo para acompanhar aqui.</p>';
}
async function drawPortfolioChart() {
  const el = $('#pchart'); if (!el) return;
  const sig = pRange + [...pBench].join() + JSON.stringify(C.walletsInView().map(w => w.pos)) + (S.rates ? 1 : 0) + (S.crypto.length ? 1 : 0);
  if (sig === pSig) return; pSig = sig;
  const data = (await C.portfolioSeries(pRange)).filter(d => d.value > 0);
  if ($('#pchart') !== el || pSig !== sig) return;
  if (!pBench.size) { area(el, data, { fmt: v => 'R$ ' + v.toLocaleString('pt-BR', { maximumFractionDigits: 0 }) }); return; }
  const mine = C.normalize(data), from = mine.length ? mine[0].time : new Date().toISOString().slice(0, 10);
  const list = [{ name: 'Carteira', color: '#c8f560', data: mine, width: 3 }];
  for (const [k, c] of BENCH) if (pBench.has(k)) { try { list.push({ name: k, color: c, data: await C.benchmark(k, from) }); } catch (e) { } }
  if ($('#pchart') === el && pSig === sig) lines(el, list);
}
function loadDemo() {
  const w = { id: C.uid(), name: 'Carteira exemplo', pos: [
    { id: C.uid(), type: 'mkt', ref: 'mkt:PETR4.SA', qty: 200, avg: 36 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:ITUB4.SA', qty: 150, avg: 31 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:HGLG11.SA', qty: 30, avg: 155 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:MXRF11.SA', qty: 400, avg: 10.2 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:IVVB11.SA', qty: 15, avg: 320 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:AAPL', qty: 8, avg: 190 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:VOO', qty: 4, avg: 480 },
    { id: C.uid(), type: 'mkt', ref: 'mkt:ASML.AS', qty: 2, avg: 650 },
    { id: C.uid(), type: 'crypto', ref: 'cg:bitcoin', qty: 0.03, avg: 300000 },
    { id: C.uid(), type: 'crypto', ref: 'cg:ethereum', qty: 0.5, avg: 14000 },
    { id: C.uid(), type: 'rf', name: 'CDB Banco X 110% CDI', rf: { index: 'CDI', rate: 110, amount: 20000, start: '2025-03-10' } },
    { id: C.uid(), type: 'rf', name: 'Tesouro IPCA+ 2035', rf: { index: 'IPCA', rate: 6.5, amount: 10000, start: '2025-06-02' } },
    { id: C.uid(), type: 'cash', name: 'Reserva em dólar', ccy: 'USD', amount: 800 }
  ] };
  store.wallets.push(w); store.active = 'all'; C.save(); C.fetchCrypto(); toast('Carteira de exemplo criada');
}

// ---------------- MERCADO ----------------
// country × type filters, "only at a discount", "only the biggest" and a ranking by discount score
const MK_REG = [['all', 'Todos'], ['BR', 'Brasil'], ['US', 'EUA'], ['EU', 'Europa']];
const MK_TYPES = [['all', 'Todos'], ['acao', 'Ações e BDRs'], ['fii', 'FIIs'], ['etf', 'ETFs'], ['crypto', 'Cripto'], ['outros', 'Índices, moedas e commodities']];
const SORTS = [['rank', 'Ranking: melhores (nota de desconto)'], ['disc', 'Maior desconto (%)'], ['mc', 'Maior valor de mercado'], ['pvp', 'Menor P/VP · P/B'], ['pl', 'Menor P/L · P/E'], ['dy', 'Maior dividend yield'], ['chd', 'Maior alta hoje'], ['cha', 'Maior queda hoje'], ['off', 'Mais abaixo da máxima (52s)'], ['pa', 'Menor preço'], ['pd', 'Maior preço'], ['az', 'A–Z']];
const SIZES = [[0, 'Todos os tamanhos'], [10, '10 maiores'], [20, '20 maiores'], [50, '50 maiores'], [100, '100 maiores']];
const mk = { reg: 'all', type: 'acao', q: '', sort: 'rank', size: 0, deal: true, limit: 120 };
const OUTROS = new Set(['indice', 'moeda', 'commodity']);
// indices: country and the ETFs that replicate them (an index itself can't be bought)
const IDX_INFO = {
  '^BVSP': ['BR', ['BOVA11.SA', 'BOVV11.SA', 'XBOV11.SA']],
  '^GSPC': ['US', ['IVVB11.SA', 'SPXI11.SA', 'VOO', 'SPY', 'CSPX.L', 'SXR8.DE', 'VUAA.DE', 'VUSA.L']],
  '^IXIC': ['US', ['NASD11.SA', 'QQQ', 'EQQQ.DE']],
  '^DJI': ['US', ['DIA']],
  '^STOXX50E': ['EU', []], '^GDAXI': ['EU', []], '^FTSE': ['EU', []], '^N225': ['GL', []]
};
const TRACKS = {}; Object.entries(IDX_INFO).forEach(([i, [, etfs]]) => etfs.forEach(e => { TRACKS[e] = i; }));
const idxName = id => (C.asset('mkt:' + id) || {}).n || id;
const plain = x => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function mkMatch(a) {
  const ty = mk.type;
  const okType = ty === 'all' ? !OUTROS.has(a.k) : ty === 'acao' ? (a.k === 'acao' || a.k === 'stock' || a.k === 'eu' || a.k === 'bdr') : ty === 'etf' ? a.k.startsWith('etf') : ty === 'outros' ? OUTROS.has(a.k) : a.k === ty;
  if (!okType) return false;
  if (a.k === 'indice') return mk.reg === 'all' || (IDX_INFO[a.id] || [])[0] === mk.reg;
  return mk.reg === 'all' || a.k === 'crypto' || OUTROS.has(a.k) || a.m === mk.reg;
}
function discOf(a) { const v = C.valuation(a); return v ? v.disc : null; }
function isDisc(a) { const v = C.valuation(a); return !!v && (v.kind === 'high' ? v.disc >= 15 : v.verdict === 'desconto'); }
function sorter(s) {
  const f = (get, dir) => (a, b) => { const x = get(a), y = get(b); return ((x ?? (dir > 0 ? Infinity : -Infinity)) - (y ?? (dir > 0 ? Infinity : -Infinity))) * dir; };
  const toB = a => C.toBRL(a.p, a.c) ?? a.p;
  const pos = k => a => (a[k] > 0 ? a[k] : null);
  const sc = a => (a.k === 'crypto' ? null : a.sc) ?? -1;
  return {
    rank: (a, b) => sc(b) - sc(a) || (discOf(b) ?? -1e9) - (discOf(a) ?? -1e9),
    disc: f(discOf, -1), mc: f(C.mcapBRL, -1), pvp: f(pos('pvp'), 1), pl: f(pos('pl'), 1),
    chd: f(a => a.ch, -1), cha: f(a => a.ch, 1), dy: f(a => a.dy, -1), off: f(a => a.off, 1), pa: (a, b) => toB(a) - toB(b), pd: (a, b) => toB(b) - toB(a), az: (a, b) => a.t.localeCompare(b.t)
  }[s];
}
function renderMercado() {
  view.innerHTML = `<div class="head"><div><h1>Mercado</h1><p class="sub">Ações, FIIs e ETFs do Brasil, EUA e Europa, criptomoedas, índices e moedas. Monte um ranking por país, tamanho e desconto.</p></div></div>
    <div class="toolbar"><div class="seg" id="mkr" role="group" aria-label="País">${MK_REG.map(([k, l]) => `<button data-r="${k}">${l}</button>`).join('')}</div></div>
    <div class="toolbar"><div class="chips" id="mkc">${MK_TYPES.map(([k, l]) => `<button data-c="${k}">${l}</button>`).join('')}</div></div>
    <div class="toolbar"><input class="input" id="mkq" placeholder="Filtrar por nome ou ticker" value="${C.esc(mk.q)}" style="flex:1;min-width:180px">
      <select id="mksz" aria-label="Tamanho">${SIZES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <select id="mks" aria-label="Ordenar">${SORTS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <label class="switch"><input type="checkbox" id="mkd"><span></span>Só com desconto</label></div>
    <div id="mkinfo" class="dim" style="font-size:12.5px;margin:-4px 2px 10px"></div>
    <div class="idxstrip" id="mkidx"></div>
    <div class="card" style="padding:8px 8px 4px"><div style="overflow-x:auto"><table class="table" id="mkt"></table></div><div id="mkmore" style="text-align:center;padding:10px"></div></div>
    <p class="note" style="margin-top:14px">Desconto = quanto o preço está abaixo de uma referência: FIIs → valor patrimonial (P/VP); ações do Brasil → preço justo de Graham (ou Bazin); ações dos EUA e da Europa → preço-alvo médio dos analistas (lá se usa P/B e P/E no lugar de P/VP e P/L); ETFs e cripto → distância da máxima. A <b>nota</b> (0–100) compara cada ativo com os pares da mesma classe. Ranking e filtros são educativos, não recomendação de compra.</p>`;
  const sync = () => {
    $('#mkr').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.r === mk.reg));
    $('#mkc').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === mk.type));
    $('#mks').value = mk.sort; $('#mksz').value = mk.size; $('#mkd').checked = mk.deal;
  };
  $('#mkr').onclick = e => { const b = e.target.closest('button'); if (!b) return; mk.reg = b.dataset.r; mk.limit = 120; sync(); updateMercado(); };
  $('#mkc').onclick = e => { const b = e.target.closest('button'); if (!b) return; mk.type = b.dataset.c; mk.limit = 120; sync(); updateMercado(); };
  $('#mkq').oninput = e => { mk.q = e.target.value; updateMercado(); };
  $('#mks').onchange = e => { mk.sort = e.target.value; updateMercado(); };
  $('#mksz').onchange = e => { mk.size = +e.target.value; updateMercado(); };
  $('#mkd').onchange = e => { mk.deal = e.target.checked; updateMercado(); };
  sync();
  updateMercado();
}
function updateMercado() {
  if (tab !== 'mercado') return;
  const t = mk.q.trim().toUpperCase();
  // typing a name searches everything: country, type, size and the discount switch are ignored
  let list = t ? matches(t, 200) : C.allAssets().filter(mkMatch);
  if (mk.size && !t) list = list.filter(a => C.mcapBRL(a) > 0).sort((a, b) => C.mcapBRL(b) - C.mcapBRL(a)).slice(0, mk.size);
  const before = list.length;
  const dealOn = mk.deal && mk.type !== 'outros' && !t;
  if (dealOn) list = list.filter(isDisc);
  if (!t) list.sort(sorter(mk.sort));
  const total = list.length; list = list.slice(0, mk.limit);
  const reg = mk.reg === 'all' ? 'todos os países' : MK_REG.find(r => r[0] === mk.reg)[1], ty = MK_TYPES.find(r => r[0] === mk.type)[1];
  $('#mkinfo').textContent = !S.market ? '' : t ? `Buscando "${mk.q.trim()}" em todos os ativos · ${total} encontrados` : `${ty} · ${reg}${mk.size ? ' · ' + mk.size + ' maiores por valor de mercado' : ''}${dealOn ? ` · ${total} de ${before} com desconto` : ` · ${total} ativos`}`;
  const idx = Object.keys(IDX_INFO).filter(id => mk.reg === 'all' || IDX_INFO[id][0] === mk.reg).map(id => C.asset('mkt:' + id)).filter(Boolean);
  $('#mkidx').innerHTML = idx.map(a => `<div class="wcard idx" data-open="mkt:${a.id}"><div class="row"><b>${C.esc(a.n)}</b><span class="num ${C.cls(a.ch)}">${C.pct(a.ch)}</span></div>
    <div class="px num">${C.n(a.p, 0)} <small class="dim">pts</small></div>${spark(a.sp)}<div class="dim" style="font-size:11px;margin-top:4px">${C.pct(a.off, 1)} da máxima${IDX_INFO[a.id][1].length ? ' · ETF: ' + IDX_INFO[a.id][1].slice(0, 2).map(e => e.replace('.SA', '')).join(', ') : ''}</div></div>`).join('');
  const ranked = mk.sort === 'rank';
  $('#mkt').innerHTML = `<tr><th></th>${ranked ? '<th class="r">#</th>' : ''}<th>Ativo</th><th class="r">Preço</th><th class="r">Hoje</th><th class="r hide-m" title="P/VP no Brasil, P/B (price-to-book) nos EUA e Europa">P/VP · P/B</th><th class="r" title="Quanto o preço está abaixo da referência (passe o mouse no valor)">Desconto</th><th class="r hide-m">Nota</th><th class="r hide-m">Valor de mercado</th><th class="hide-m">30 dias</th><th></th></tr>` + list.map((a, i) => {
    const ref = C.refOf(a), val = C.valuation(a);
    const disc = !val ? '<span class="dim">—</span>' : val.kind === 'high'
      ? `<span class="muted" title="${C.esc('Abaixo da ' + val.basis + ': ' + C.money(val.ref, a.c))}">${C.n(val.disc, 1)}% da máx.</span>`
      : `<span class="${C.VERDICT[val.verdict][1]}" title="${C.esc(`${C.VERDICT[val.verdict][0]} · ${val.basis}: ${C.money(val.ref, a.c)} (potencial ${C.pct(val.up, 1)})`)}">${val.disc < 0 ? '−' : ''}${C.n(Math.abs(val.disc), 1)}%</span>`;
    return `<tr class="click" data-open="${ref}"><td style="width:30px">${starBtn(ref)}</td>${ranked ? `<td class="r num dim">${i + 1}</td>` : ''}<td>${assetCell(a, OUTROS.has(a.k) ? C.KIND[a.k] : C.KIND[a.k] + ' · ' + a.n)}</td>
      <td class="r num">${C.canSwitch(a) ? C.px(a) : C.money(a.p, a.c)}</td><td class="r num ${C.cls(a.ch)}">${C.pct(a.ch)}</td>
      <td class="r num hide-m ${a.pvp > 0 && a.pvp < 1 ? 'up' : ''}">${a.pvp != null ? C.n(a.pvp) : '<span class="dim">—</span>'}</td>
      <td class="r num">${disc}</td>
      <td class="r hide-m">${a.sc != null && a.k !== 'crypto' ? `<span class="tag" style="color:${scoreColor(a.sc)[1]}">${a.sc}</span>` : '<span class="dim">—</span>'}</td>
      <td class="r num hide-m muted">${C.mcapBRL(a) ? C.big(C.mcapBRL(a)) : '—'}</td><td class="hide-m">${spark(a.sp)}</td>
      <td class="r">${a.k !== 'indice' ? `<button class="iconbtn" data-add="${ref}" title="Adicionar à carteira" style="width:30px;height:30px">${PLUS}</button>` : ''}</td></tr>`;
  }).join('') + (list.length ? '' : `<tr><td colspan="11" class="muted" style="text-align:center;padding:30px">${S.market ? (dealOn ? 'Nenhum ativo com desconto nesse filtro. Desmarque "Só com desconto" para ver todos.' : 'Nada encontrado') : 'Carregando cotações…'}</td></tr>`);
  $('#mkmore').innerHTML = total > list.length ? `<button class="btn sm" id="more">Mostrar mais (${total - list.length})</button>` : '';
  const m = $('#more'); if (m) m.onclick = () => { mk.limit += 150; updateMercado(); };
}

// ---------------- OPORTUNIDADES ----------------
const OP_CLASSES = [['acao', 'Ações BR'], ['fii', 'FIIs'], ['stock', 'Ações EUA'], ['eu', 'Ações Europa'], ['etf', 'ETFs BR'], ['etf_us', 'ETFs EUA'], ['crypto', 'Cripto']];
const op = { cls: 'acao', sort: 'sc', onlyUp: false, minDy: 0, pvp1: false };
function renderOpps() {
  view.innerHTML = `<div class="head"><div><h1>Oportunidades</h1><p class="sub">Ativos que parecem mais baratos agora segundo indicadores clássicos de valor.</p></div></div>
  <div class="toolbar"><div class="chips" id="opc">${OP_CLASSES.map(([k, l]) => `<button data-c="${k}" class="${k === op.cls ? 'on' : ''}">${l}</button>`).join('')}</div></div>
  <div class="toolbar">
    <select id="ops"><option value="sc">Ordenar: nota de desconto</option><option value="up">Maior potencial (preço justo)</option><option value="dy">Maior dividend yield</option><option value="pvp">Menor P/VP</option><option value="pl">Menor P/L</option><option value="off">Mais abaixo da máxima</option><option value="pa">Menor preço</option><option value="pd">Maior preço</option></select>
    <label class="muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="opup"> Só com potencial positivo</label>
    <label class="muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="oppvp"> P/VP abaixo de 1</label>
    <label class="muted" style="display:flex;gap:6px;align-items:center">DY mínimo <input class="input" id="opdy" type="number" min="0" step="0.5" value="${op.minDy}" style="width:70px;padding:5px 8px">%</label>
  </div>
  <div class="opps" id="opl"></div>
  <p class="note" style="margin-top:16px"><b>Como a nota é calculada:</b> para cada classe comparamos os ativos entre si. Em ações: potencial até o preço justo de Graham (√(22,5 × LPA × VPA)), P/VP e P/L baixos, dividend yield e distância da máxima de 52 semanas. Em FIIs: P/VP, dividend yield dos últimos 12 meses e distância da máxima. Em ETFs e cripto: quanto o preço está abaixo da máxima. Nota alta = mais barato em relação aos pares, <b>não</b> garantia de bom investimento. Preço teto de Bazin = dividendos de 12 meses ÷ 6%. Isto não é recomendação de compra.</p>`;
  $('#opc').onclick = e => { const b = e.target.closest('button'); if (!b) return; op.cls = b.dataset.c; $('#opc').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); updateOpps(); };
  $('#ops').value = op.sort; $('#ops').onchange = e => { op.sort = e.target.value; updateOpps(); };
  $('#opup').checked = op.onlyUp; $('#opup').onchange = e => { op.onlyUp = e.target.checked; updateOpps(); };
  $('#oppvp').checked = op.pvp1; $('#oppvp').onchange = e => { op.pvp1 = e.target.checked; updateOpps(); };
  $('#opdy').oninput = e => { op.minDy = +e.target.value || 0; updateOpps(); };
  updateOpps();
}
function upside(a) { return a.k === 'fii' ? (a.pvp ? (1 / a.pvp - 1) * 100 : a.bzUp) : a.k === 'acao' ? (a.grUp ?? a.bzUp) : a.grUp; }
function updateOpps() {
  if (tab !== 'oportunidades') return;
  let list = C.allAssets().filter(a => a.k === op.cls || (op.cls === 'eu' && a.k === 'eu'));
  if (op.cls === 'crypto') list.forEach(a => { a.sc = a.off != null ? Math.round(Math.max(0, Math.min(100, -a.off))) : null; });
  if (op.onlyUp) list = list.filter(a => (upside(a) ?? -1) > 0);
  if (op.pvp1) list = list.filter(a => a.pvp != null && a.pvp > 0 && a.pvp < 1);
  if (op.minDy) list = list.filter(a => (a.dy || 0) >= op.minDy);
  const key = { sc: a => -(a.sc ?? -1), up: a => -(upside(a) ?? -1e9), dy: a => -(a.dy ?? -1), pvp: a => (a.pvp > 0 ? a.pvp : 1e9), pl: a => (a.pl > 0 ? a.pl : 1e9), off: a => (a.off ?? 1e9), pa: a => C.toBRL(a.p, a.c), pd: a => -C.toBRL(a.p, a.c) }[op.sort];
  list.sort((a, b) => key(a) - key(b));
  list = list.slice(0, 60);
  $('#opl').innerHTML = list.map(a => {
    const [bg, fg] = scoreColor(a.sc ?? 0), up = upside(a), ref = C.refOf(a);
    const m = a.k === 'crypto' ? [['Da máxima', C.pct(a.off, 1)], ['24h', C.pct(a.ch)], ['Rank', '#' + (a.rank || '—')]]
      : a.k === 'fii' ? [['P/VP', C.n(a.pvp)], ['DY 12m', a.dy != null ? C.n(a.dy) + '%' : '—'], ['Da máxima', C.pct(a.off, 1)]]
      : a.k.startsWith('etf') ? [['Da máxima', C.pct(a.off, 1)], ['Hoje', C.pct(a.ch)], ['DY', a.dy != null ? C.n(a.dy) + '%' : '—']]
      : [['P/L', C.n(a.pl, 1)], ['P/VP', C.n(a.pvp)], ['DY', a.dy != null ? C.n(a.dy) + '%' : '—']];
    const fair = a.k === 'fii' ? (a.pvp ? ['Valor patrimonial', a.p / a.pvp] : null) : a.gr ? ['Preço justo (Graham)', a.gr] : a.bz ? ['Preço teto (Bazin)', a.bz] : null;
    return `<div class="opp" data-open="${ref}"><div class="top">${assetCell(a, a.n)}<div class="score" style="background:${bg};color:${fg}" title="Nota de desconto">${a.sc ?? '—'}</div></div>
      <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="num" style="font-size:18px;font-weight:700">${C.px(a)}</span><span class="num ${C.cls(a.ch)}">${C.pct(a.ch)} hoje</span></div>
      ${fair ? `<div class="muted" style="font-size:12.5px">${fair[0]}: <b class="num" style="color:var(--text)">${C.px(a, fair[1])}</b> <span class="num ${C.cls(up)}">(${C.pct(up, 1)})</span></div>` : ''}
      <div class="metrics">${m.map(([k, v]) => `<div><small>${k}</small><b class="num">${v}</b></div>`).join('')}</div></div>`;
  }).join('') || `<p class="muted">${S.market ? 'Nenhum ativo com esses filtros.' : 'Carregando…'}</p>`;
}

// ---------------- CARTEIRAS ----------------
// layouts: lista (table), cards (chart per position), compacto (tiles), mapa (treemap sized by weight, coloured by result)
const LAYOUTS = [
  ['lista', 'Lista', '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>'],
  ['cards', 'Cards', '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>'],
  ['compacto', 'Compacto', '<rect x="3" y="4" width="5" height="5" rx="1"/><rect x="9.5" y="4" width="5" height="5" rx="1"/><rect x="16" y="4" width="5" height="5" rx="1"/><rect x="3" y="15" width="5" height="5" rx="1"/><rect x="9.5" y="15" width="5" height="5" rx="1"/><rect x="16" y="15" width="5" height="5" rx="1"/>'],
  ['mapa', 'Mapa', '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M12 11h9M3 14h9M16.5 11v10"/>']
];
const PERIODS = [['1D', '1D'], ['1M', '1M'], ['3M', '3M'], ['6M', '6M'], ['1A', '12M']];
const CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const WV0 = { layout: 'cards', range: '1M', sort: 'value', ind: ['pvp', 'desc'], mapc: 'res' };
// valuation indicators the user can switch on for every layout
const IND = [['pvp', 'P/VP · P/B'], ['desc', 'Desconto'], ['pl', 'P/L · P/E'], ['dy', 'Dividend yield'], ['sc', 'Nota de desconto'], ['pm', 'Preço × seu preço médio']];
function indCells(p, v) {
  const a = v.a; if (!a) return [];
  const out = [], on = new Set(wv.ind);
  if (on.has('pvp') && a.pvp != null) out.push({ k: 'pvp', l: C.ratioName(a, 'pvp'), h: C.n(a.pvp), c: a.pvp > 0 && a.pvp < 1 ? 'up' : a.k === 'fii' && a.pvp > 1.05 ? 'down' : '', t: (a.m === 'BR' ? 'Preço ÷ valor patrimonial por cota/ação' : 'Price-to-book: preço ÷ valor patrimonial por ação (o P/VP dos EUA e da Europa)') + '. Abaixo de 1 = negociado abaixo do patrimônio.' });
  if (on.has('desc')) {
    const val = C.valuation(a);
    if (val && val.kind === 'high') out.push({ k: 'desc', l: 'Da máxima', h: '−' + C.n(val.disc, 1) + '%', c: '', t: `Preço ${C.money(a.p, a.c)} vs ${val.basis} ${C.money(val.ref, a.c)}. ETFs e cripto não têm valor patrimonial.` });
    else if (val) out.push({ k: 'desc', l: val.disc >= 0 ? 'Desconto' : 'Ágio', h: C.n(Math.abs(val.disc), 1) + '%', c: C.VERDICT[val.verdict][1], v: val.verdict, t: `Preço ${C.money(a.p, a.c)} vs ${val.basis}: ${C.money(val.ref, a.c)} (potencial ${C.pct(val.up, 1)}). ${C.VERDICT[val.verdict][0]}. Não é recomendação.` });
  }
  if (on.has('pl') && a.pl != null) out.push({ k: 'pl', l: C.ratioName(a, 'pl'), h: a.pl > 0 ? C.n(a.pl, 1) : 'prejuízo', c: a.pl <= 0 ? 'down' : '', t: a.m === 'BR' ? 'Preço ÷ lucro por ação dos últimos 12 meses (anos de lucro para pagar o preço)' : 'Price-to-earnings: preço ÷ lucro por ação (o P/L dos EUA e da Europa)' });
  if (on.has('dy') && a.dy != null) out.push({ k: 'dy', l: 'DY 12m', h: C.n(a.dy) + '%', c: '', t: 'Proventos pagos nos últimos 12 meses ÷ preço atual' });
  if (on.has('sc') && a.sc != null && a.k !== 'crypto') out.push({ k: 'sc', l: 'Nota', h: a.sc + '/100', c: a.sc >= 70 ? 'up' : a.sc < 40 ? 'dim' : 'gold', t: 'Nota de desconto: quanto o ativo parece barato comparado aos pares da mesma classe (0 a 100)' });
  if (on.has('pm') && p.avg && a.p) { const d = (a.p / p.avg - 1) * 100; out.push({ k: 'pm', l: 'vs. seu PM', h: C.pct(d, 1), c: d < 0 ? 'up' : '', t: `Preço atual ${C.money(a.p, a.c)} vs seu preço médio ${C.money(p.avg, a.c)}. Abaixo do PM, comprar mais reduz o seu preço médio.` }); }
  return out;
}
const indHTML = cells => cells.length ? `<div class="pind">${cells.map(x => `<div class="${x.v ? "wide" : ""}" title="${C.esc(x.t)}"><small>${x.l}</small><b class="num ${x.c}">${x.h}</b>${x.v ? `<i class="vd ${C.VERDICT[x.v][1]}">${C.VERDICT[x.v][0]}</i>` : ''}</div>`).join('')}</div>` : '';
const wv = (() => { try { return Object.assign({}, WV0, JSON.parse(localStorage.getItem('patrimo:wview') || '{}')); } catch (e) { return Object.assign({}, WV0); } })();
const saveWv = () => { try { localStorage.setItem('patrimo:wview', JSON.stringify(wv)); } catch (e) { } };
const cardRange = {};            // period picked on a card itself (overrides the bar until the bar changes)
const perCache = new Map();      // 'ref|range' → [{time, value}] | 'loading' | 'err'
let pickerUntil = 0, perTimer = 0, cardPts = [];
const today = () => new Date().toISOString().slice(0, 10);
const fmtDay = d => d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(2, 4);
function rangeLabel(r) { return r.startsWith('D:') ? 'desde ' + fmtDay(r.slice(2)) : { '1D': 'hoje', '1M': 'em 1 mês', '3M': 'em 3 meses', '6M': 'em 6 meses', '1A': 'em 12 meses' }[r] || r; }
function timeLabel(t) { return typeof t === 'number' ? new Date(t * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : fmtDay(t); }

function priceSeries(ref, range) {
  const key = ref + '|' + range;
  const c = perCache.get(key); if (c) return c;
  perCache.set(key, 'loading');
  C.series(ref, range).then(s => perCache.set(key, s), () => perCache.set(key, 'err')).finally(() => {
    clearTimeout(perTimer); perTimer = setTimeout(() => { if (tab === 'carteiras') updateCarteiras(); }, 80);
  });
  return 'loading';
}
// one position over a period, in BRL with today's quantity and FX: { t:[time], v:[value], start, end, pct }
function posPeriod(p, v, range) {
  const end = v.value;
  if (p.type === 'rf') {
    if (!S.rates) return 'loading';
    const key = 'rf|' + JSON.stringify(p.rf) + '|' + range + '|' + today();
    let c = perCache.get(key);
    if (!c) {
      if (range === '1D') c = { t: [], v: [end - v.day, end] };
      else {
        const rs = C.rangeFrom(range), from = rs > (p.rf.start || '') ? rs : p.rf.start, t = [], vals = [];
        const days = Math.max(1, Math.round((Date.now() - new Date(from + 'T12:00:00Z')) / 864e5)), step = Math.max(1, Math.ceil(days / 120));
        for (let d = new Date(from + 'T12:00:00Z'); d.getTime() < Date.now() - 864e5; d = new Date(d.getTime() + step * 864e5)) { const ds = d.toISOString().slice(0, 10); t.push(ds); vals.push(C.rfValue(p.rf, ds).value); }
        t.push(today()); vals.push(end); c = { t, v: vals };
      }
      perCache.set(key, c);
    }
    return Object.assign({ start: c.v[0], end, pct: c.v[0] ? (end / c.v[0] - 1) * 100 : null }, c);
  }
  if (p.type === 'cash') {
    const fx = p.ccy && p.ccy !== 'BRL' ? 'mkt:' + p.ccy + 'BRL=X' : null;
    if (!fx || !C.asset(fx)) return { t: [], v: [end, end], start: end, end, pct: 0 };
    const s = priceSeries(fx, range); if (!Array.isArray(s)) return s;
    const amt = +p.amount || 0, vals = s.map(x => x.value * amt).concat(end), t = s.map(x => x.time);
    const start = range === '1D' && C.asset(fx).pc ? C.asset(fx).pc * amt : vals[0];
    return { t, v: vals, start, end, pct: start ? (end / start - 1) * 100 : null };
  }
  const a = v.a; if (!a || !a.p) return 'err';
  const s = priceSeries(p.ref, range); if (!Array.isArray(s)) return s;
  const k = end / a.p;  // quantity × today's FX
  let prices = s.map(x => x.value), t = s.map(x => x.time);
  if (range === '1D' && prices.length < 2 && a.pc) { prices = [a.pc]; t = [null]; }
  prices = prices.concat(a.p);
  const p0 = range === '1D' && a.pc ? a.pc : prices[0];
  return { t, v: prices.map(x => x * k), start: p0 * k, end, pct: p0 ? (a.p / p0 - 1) * 100 : null };
}

function renderCarteiras() {
  view.innerHTML = `<div class="head"><div><h1>Carteiras</h1><p class="sub">Crie quantas carteiras quiser e veja todas juntas ou separadas.</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="exp">Exportar backup</button><button class="btn pri" id="sync">Importar da B3 / corretora</button><button class="btn" id="implist">Colar lista</button><label class="btn">Importar backup<input type="file" id="imp" accept=".json" hidden></label><button class="btn" data-add="">${PLUS}Adicionar ativo</button></div></div>
    <div class="wallets" id="wl"></div>
    <div class="wvbar" id="wvbar">
      <div class="seg lay" id="wlay" role="group" aria-label="Layout">${LAYOUTS.map(([k, l, ic]) => `<button data-l="${k}" title="Ver em ${l.toLowerCase()}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${ic}</svg><span>${l}</span></button>`).join('')}</div>
      <div class="seg" id="wper" role="group" aria-label="Período">${PERIODS.map(([k, l]) => `<button data-r="${k}">${l}</button>`).join('')}</div>
      <label class="datein" title="Desde uma data">${CAL}<input type="date" id="wdate" max="${today()}" aria-label="Desde a data"></label>
      <select id="wsort" aria-label="Ordenar"><option value="value">Maior valor</option><option value="up">Maior alta no período</option><option value="down">Maior queda no período</option><option value="desc">Maior desconto</option><option value="az">A–Z</option></select>
    </div>
    <div class="indbar"><span class="muted">Mostrar:</span><div class="bench" id="wind">${IND.map(([k, l]) => `<label><input type="checkbox" value="${k}">${l}</label>`).join('')}</div>
      <div class="seg" id="wmapc" role="group" aria-label="Cor do mapa"><button data-c="res">Cor: resultado</button><button data-c="desc">Cor: desconto</button></div></div>
    <details class="note howto"><summary>Como ler P/VP, P/B e o desconto</summary>
      <p><b>P/VP</b> (no Brasil) e <b>P/B</b>, <i>price-to-book</i> (nos EUA e na Europa), são a mesma conta: preço ÷ valor patrimonial por ação/cota. Abaixo de 1, o mercado paga menos do que o patrimônio contábil. <b>P/L</b> e <b>P/E</b>, <i>price-to-earnings</i>, também são iguais: preço ÷ lucro por ação.</p>
      <p><b>Desconto</b> = quanto o preço está abaixo de um valor de referência, que muda conforme o ativo: <b>FIIs</b> → valor patrimonial da cota (1 − P/VP); <b>ações do Brasil</b> → preço justo de Graham (√22,5 × LPA × VPA), ou preço teto de Bazin quando Graham não dá para calcular; <b>ações dos EUA e da Europa</b> → preço-alvo médio dos analistas, que é a referência mais usada lá (Graham costuma marcar empresas de crescimento como caras); <b>ETFs e cripto</b> → distância da máxima. <b>Ágio</b> é o contrário do desconto: preço acima da referência. "Com desconto", "Preço justo" e "Acima do justo" são só a leitura desses números, não recomendação de compra. "vs. seu PM" compara o preço de hoje com o <b>seu preço médio</b>.</p></details>
    <div id="wdetail"></div>`;
  $('#sync').onclick = () => openSync(store.active !== 'all' ? store.active : store.wallets[0].id);
  $('#implist').onclick = () => openImportList(store.active !== 'all' ? store.active : store.wallets[0].id);
  $('#exp').onclick = () => { const b = new Blob([JSON.stringify(store, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'patrimo-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); };
  $('#imp').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const d = JSON.parse(await f.text()); if (!Array.isArray(d.wallets)) throw 0; if (!confirm('Substituir suas carteiras pelas do arquivo?')) return; C.replaceStore(d); toast('Backup importado'); renderCarteiras(); } catch (err) { alert('Arquivo inválido'); }
  };
  const syncBar = () => {
    $('#wlay').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.l === wv.layout));
    $('#wper').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.r === wv.range));
    $('#wdate').value = wv.range.startsWith('D:') ? wv.range.slice(2) : '';
    $('#wdate').parentNode.classList.toggle('on', wv.range.startsWith('D:'));
    $('#wsort').value = wv.sort;
    $('#wind').querySelectorAll('input').forEach(i => { i.checked = wv.ind.includes(i.value); i.parentNode.classList.toggle('on', i.checked); });
    $('#wmapc').classList.toggle('hidden', wv.layout !== 'mapa');
    $('#wmapc').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.c === wv.mapc));
  };
  $('#wind').onchange = () => { wv.ind = [...$('#wind').querySelectorAll('input:checked')].map(i => i.value); saveWv(); syncBar(); updateCarteiras(); };
  $('#wmapc').onclick = e => { const b = e.target.closest('button'); if (!b) return; wv.mapc = b.dataset.c; saveWv(); syncBar(); updateCarteiras(); };
  const setRange = r => { wv.range = r; for (const k in cardRange) delete cardRange[k]; saveWv(); syncBar(); updateCarteiras(); };
  $('#wlay').onclick = e => { const b = e.target.closest('button'); if (!b) return; wv.layout = b.dataset.l; saveWv(); syncBar(); updateCarteiras(); };
  $('#wper').onclick = e => { const b = e.target.closest('button'); if (b) setRange(b.dataset.r); };
  $('#wdate').onchange = e => { if (e.target.value) setRange('D:' + e.target.value); };
  $('#wdate').parentNode.onclick = e => { if (e.target.id !== 'wdate') { try { $('#wdate').showPicker(); } catch (err) { $('#wdate').focus(); } } };
  $('#wsort').onchange = e => { wv.sort = e.target.value; saveWv(); updateCarteiras(); };
  syncBar();
  updateCarteiras();
}

function walletRows(w) {
  const s = C.walletSummary(w);
  const rows = s.rows.map(r => { const range = cardRange[r.p.id] || wv.range; return Object.assign({ range, per: posPeriod(r.p, r.v, range) }, r); });
  const pc = r => (typeof r.per === 'object' && r.per.pct != null ? r.per.pct : null);
  const name = r => String(r.v.ticker || r.v.name || '');
  const dsc = r => { const val = C.valuation(r.v.a); return val && val.kind !== 'high' ? val.disc : null; };
  const by = { value: (x, y) => y.v.value - x.v.value, up: (x, y) => (pc(y) ?? -1e9) - (pc(x) ?? -1e9), down: (x, y) => (pc(x) ?? 1e9) - (pc(y) ?? 1e9), desc: (x, y) => (dsc(y) ?? -1e9) - (dsc(x) ?? -1e9), az: (x, y) => name(x).localeCompare(name(y)) }[wv.sort] || ((x, y) => y.v.value - x.v.value);
  rows.sort(by);
  // whole-wallet result for the bar's period, once every position has its data
  let st = 0, en = 0, ready = true;
  rows.forEach(r => { const per = r.range === wv.range ? r.per : posPeriod(r.p, r.v, wv.range); if (typeof per !== 'object') { if (per !== 'err') ready = false; return; } st += per.start; en += per.end; });
  return { s, rows, tot: ready && st ? { delta: en - st, pct: (en / st - 1) * 100 } : null };
}
// wallet sections, in this order; the 4th field marks the ones always shown (even empty) so "+" is always there
const GROUPS = [
  ['fii', 'Fundos imobiliários', { kinds: ['fii'] }, true],
  ['acao', 'Ações brasileiras', { kinds: ['acao'] }, true],
  ['stock', 'Ações americanas', { kinds: ['stock'] }, true],
  ['etf', 'ETFs brasileiros', { kinds: ['etf'] }],
  ['etfx', 'ETFs no exterior', { kinds: ['etf_us', 'etf_eu'] }],
  ['bdr', 'BDRs', { kinds: ['bdr'] }],
  ['eu', 'Ações europeias', { kinds: ['eu'] }],
  ['crypto', 'Criptomoedas', { type: 'crypto' }, true],
  ['rf', 'Renda fixa', { type: 'rf' }, true],
  ['cash', 'Caixa e moedas', { type: 'cash' }],
  ['outros', 'Outros', { kinds: ['commodity', 'moeda'] }]
];
function groupOf(r) {
  const k = r.v.a ? r.v.a.k : r.p.type === 'rf' || r.p.kind === 'rf' ? 'rf' : r.p.type === 'cash' ? 'cash' : r.p.type === 'crypto' ? 'crypto' : (r.p.ref || '').endsWith('.SA') ? 'acao' : 'stock';
  if (k === 'etf_us' || k === 'etf_eu') return 'etfx';
  if (k === 'commodity' || k === 'moeda' || k === 'indice') return 'outros';
  return GROUPS.some(g => g[0] === k) ? k : 'outros';
}
function posMeta(p, v, wid) {
  const a = v.a || { t: p.kind === 'rf' ? v.name : v.ticker, n: v.name, k: v.kind };
  return { a: Object.assign({}, a, { n: v.name }), sub: C.KIND[p.type === 'mkt' ? a.k : (p.kind || p.type)] || C.KIND[a.k] || '', attr: p.ref ? `data-open="${p.ref}"` : `data-edit="${wid}:${p.id}"` };
}
function updateCarteiras() {
  if (tab !== 'carteiras' || Date.now() < pickerUntil) return;
  const cards = [{ id: 'all', name: 'Todas', s: (() => { const o = store.active; store.active = 'all'; const s = C.viewSummary(); store.active = o; return s; })() }]
    .concat(store.wallets.map(w => ({ id: w.id, name: w.name, s: C.walletSummary(w), n: w.pos.length })));
  $('#wl').innerHTML = cards.map(c => `<div class="wallet ${store.active === c.id ? 'on' : ''}" data-w="${c.id}"><div class="muted" style="font-size:13px;font-weight:600">${C.esc(c.name)}${c.n != null ? ` · ${c.n} ativos` : ''}</div>
    <div class="v num">${money(c.s.value)}</div><span class="num ${C.cls(c.s.day)}" style="font-size:13px"><span class="money">${C.brl(c.s.day)}</span> · ${C.pct(c.s.dayPct)} hoje</span></div>`).join('') + `<div class="wallet add" id="neww">${PLUS.replace('<svg', '<svg width="22"')}<span>Nova carteira</span></div>`;
  $('#wl').onclick = e => {
    if (e.target.closest('#neww')) { const name = prompt('Nome da nova carteira:', 'Carteira ' + (store.wallets.length + 1)); if (!name) return; const w = { id: C.uid(), name: name.slice(0, 40), pos: [] }; store.wallets.push(w); store.active = w.id; C.save(); return; }
    const w = e.target.closest('[data-w]'); if (w) { store.active = w.dataset.w; C.save(); }
  };
  cardPts = [];
  const width = Math.max(300, $('#wdetail').clientWidth || 900);
  $('#wdetail').innerHTML = C.walletsInView().map(w => {
    const { s, rows, tot } = walletRows(w);
    const head = `<div class="whead"><div style="min-width:0"><h2>${C.esc(w.name)}</h2><div class="wsum"><b class="num money">${C.brl(s.value)}</b>
        ${tot ? `<span class="pill ${C.cls(tot.delta)}"><span class="money">${tot.delta > 0 ? '+' : ''}${C.brl(tot.delta)}</span> · ${C.pct(tot.pct)}</span><span class="muted">${rangeLabel(wv.range)}</span>` : rows.length ? '<span class="dim">calculando o período…</span>' : ''}</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" data-add="" data-wallet="${w.id}">${PLUS}Ativo</button><button class="btn sm ghost" data-ren="${w.id}">Renomear</button>${store.wallets.length > 1 ? `<button class="btn sm ghost danger" data-del="${w.id}">Excluir</button>` : ''}</div></div>`;
    rows.forEach(r => { r.m = posMeta(r.p, r.v, w.id); });
    if (wv.layout === 'mapa' && rows.length) return `<section class="wsec">${head}${layoutMap(rows, s, width)}</section>`;
    const body = (rs, g) => !rs.length ? `<button class="gempty" data-addg="${w.id}|${g[0]}">${PLUS}Adicionar ${g[1].toLowerCase()}</button>`
      : wv.layout === 'lista' ? layoutList(w, rs) : wv.layout === 'compacto' ? layoutTiles(rs) : layoutCards(rs, w);
    const used = GROUPS.map(g => [g, rows.filter(r => groupOf(r) === g[0])]);
    const secs = used.filter(([g, rs]) => rs.length || g[3]).map(([g, rs]) => {
      const tot = rs.reduce((t, r) => t + r.v.value, 0);
      return `<div class="gsec"><div class="ghead"><h3>${g[1]}${rs.length ? ` <span class="dim">${rs.length}</span>` : ''}</h3>
        ${rs.length ? `<span class="gsum num"><span class="money">${C.brl(tot)}</span> <span class="dim">· ${C.n(s.value ? tot / s.value * 100 : 0, 1)}%</span></span>` : ''}
        <button class="gadd" data-addg="${w.id}|${g[0]}" title="Adicionar em ${g[1]}" aria-label="Adicionar em ${g[1]}">${PLUS}</button></div>${body(rs, g)}</div>`;
    }).join('');
    const more = used.filter(([g, rs]) => !rs.length && !g[3]);
    return `<section class="wsec">${head}${secs}${more.length ? `<div class="gmore"><span class="dim">Adicionar outro tipo:</span>${more.map(([g]) => `<button class="chipbtn" data-addg="${w.id}|${g[0]}">${PLUS}${g[1]}</button>`).join('')}</div>` : ''}</section>`;
  }).join('');
  const wd = $('#wdetail');
  wd.onclick = e => {
    const ch = e.target.closest('.pseg button[data-r]'); if (ch) { e.stopPropagation(); cardRange[ch.dataset.pid] = ch.dataset.r; updateCarteiras(); return; }
    const cal = e.target.closest('.pcal'); if (cal) { e.stopPropagation(); const inp = cal.querySelector('input'); pickerUntil = Date.now() + 60000; if (e.target !== inp) { try { inp.showPicker(); } catch (err) { inp.focus(); } } return; }
    if (e.target.closest('.pseg')) { e.stopPropagation(); return; }
    const ed = e.target.closest('[data-edit]'); if (ed) { e.stopPropagation(); const [wid, pid] = ed.dataset.edit.split(':'); editPos(wid, pid); return; }
    const ad = e.target.closest('[data-wallet]'); if (ad) { e.stopPropagation(); openAdd({ wallet: ad.dataset.wallet }); return; }
    const ag = e.target.closest('[data-addg]'); if (ag) { e.stopPropagation(); const [wid, g] = ag.dataset.addg.split('|'); openAdd({ wallet: wid, group: g }); return; }
    const rn = e.target.closest('[data-ren]'); if (rn) { const w = store.wallets.find(x => x.id === rn.dataset.ren); const n2 = prompt('Novo nome:', w.name); if (n2) { w.name = n2.slice(0, 40); C.save(); } return; }
    const dl = e.target.closest('[data-del]'); if (dl) { const w = store.wallets.find(x => x.id === dl.dataset.del); if (confirm(`Excluir a carteira "${w.name}" e suas ${w.pos.length} posições? Não dá para desfazer (a menos que você tenha um backup).`)) { store.wallets = store.wallets.filter(x => x !== w); store.active = 'all'; C.save(); } }
  };
  wd.onchange = e => { const inp = e.target.closest('.pcal input'); if (inp && inp.value) { pickerUntil = 0; cardRange[inp.dataset.pid] = 'D:' + inp.value; updateCarteiras(); } };
  wd.onfocusout = e => { if (e.target.closest('.pcal input')) setTimeout(() => { if (pickerUntil) { pickerUntil = 0; updateCarteiras(); } }, 500); };
  wd.onpointermove = e => {
    const el = e.target.closest('.cchart[data-k]'); if (!el) return;
    const d = cardPts[+el.dataset.k]; if (!d || d.v.length < 2) return;
    const r = el.getBoundingClientRect(), i = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (d.v.length - 1));
    const tip = el.querySelector('.ctip'), ln = el.querySelector('.cx');
    ln.style.left = (i / (d.v.length - 1) * 100) + '%'; ln.hidden = false; tip.hidden = false;
    const when = i === d.v.length - 1 ? 'agora' : d.t[i] != null ? timeLabel(d.t[i]) : 'início';
    tip.innerHTML = `${when} · <b class="money">${C.brl(d.v[i])}</b>`;
  };
  wd.onpointerleave = () => wd.querySelectorAll('.ctip, .cx').forEach(x => { x.hidden = true; });
}
function perBadge(per) {
  if (per === 'loading') return '<span class="pill dim">…</span>';
  if (typeof per !== 'object' || per.pct == null) return '<span class="pill dim">—</span>';
  return `<span class="pill ${C.cls(per.pct)}">${C.pct(per.pct)}</span>`;
}
function qtyText(p) {
  return p.type === 'rf' ? (p.rf.index === 'CDI' ? C.n(p.rf.rate, 0) + '% CDI' : p.rf.index === 'PRE' ? C.n(p.rf.rate) + '% a.a.' : p.rf.index + ' + ' + C.n(p.rf.rate) + '%') : p.type === 'cash' ? p.ccy : (p.qty % 1 ? C.n(p.qty, 8).replace(/0+$/, '').replace(/,$/, '') : C.n(p.qty, 0));
}
// card body: the asset's own price in focus, then what the user holds (quantity and value) and the period result
const UNIT = { fii: ['cota', 'cotas'], etf: ['cota', 'cotas'], etf_us: ['cota', 'cotas'], etf_eu: ['cota', 'cotas'], acao: ['ação', 'ações'], bdr: ['BDR', 'BDRs'], stock: ['ação', 'ações'], eu: ['ação', 'ações'] };
function holdHTML(p, v, delta, range) {
  const a = v.a;
  const dl = delta != null ? `<span class="num ${C.cls(delta)}"><span class="money">${delta > 0 ? '+' : ''}${C.brl(delta)}</span> <span class="dim">${rangeLabel(range)}</span></span>` : '';
  if (!a) return `<div class="pprice"><b class="num money">${C.brl(v.value)}</b><small>${p.type === 'rf' || p.kind === 'rf' ? 'valor atual' : 'saldo'}</small></div><div class="phold">${dl}</div>`;
  const u = a.k === 'crypto' ? [a.t, a.t] : UNIT[a.k] || ['un.', 'un.'];
  const vc = C.viewCcy(a), alt = vc === 'USD' ? C.toBRL(a.p, a.c) : C.inCcy(a.p, a.c, 'USD');
  return `<div class="pprice"><b class="num">${C.px(a)}</b><small>por ${u[0]}${alt ? ` · ≈ ${vc === 'USD' ? C.brl(alt) : C.money(alt, 'USD')}` : ''}</small>${ccyToggle(a, true)}<span class="num ${C.cls(a.ch)}">${C.pct(a.ch)} ${a.k === 'crypto' ? '24h' : 'hoje'}</span></div>
    <div class="phold"><span class="muted">Você tem</span> <b class="num">${qtyText(p)} ${p.qty === 1 ? u[0] : u[1]}</b> <span class="dim">·</span> <b class="num money">${C.brl(v.value)}</b></div>
    ${dl ? `<div class="phold">${dl}</div>` : ''}`;
}
function layoutCards(rows, w) {
  return `<div class="pcards">${rows.map(({ p, v, per, range, m }) => {
    const k = cardPts.push(typeof per === 'object' ? per : { t: [], v: [] }) - 1;
    const chart = per === 'loading' ? '<div class="cempty"><span class="spin"></span></div>' : per === 'err' ? '<div class="cempty">Sem histórico</div>' : cardChart(per.v);
    const delta = typeof per === 'object' ? per.end - per.start : null;
    const custom = range.startsWith('D:');
    return `<div class="pcard" ${m.attr}>
      <div class="ptop">${assetCell(m.a, m.sub)}<div class="pact">${perBadge(per)}<button class="pedit" data-edit="${w.id}:${p.id}" title="Editar posição" aria-label="Editar posição"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg></button></div></div>
      ${holdHTML(p, v, delta, range)}
      ${indHTML(indCells(p, v))}
      <div class="cchart" data-k="${k}">${chart}<i class="cx" hidden></i><div class="ctip" hidden></div></div>
      <div class="pseg">${PERIODS.map(([r, l]) => `<button data-r="${r}" data-pid="${p.id}" class="${r === range ? 'on' : ''}">${l}</button>`).join('')}
        <label class="pcal ${custom ? 'on' : ''}" title="Desde uma data">${CAL}${custom ? `<span>${fmtDay(range.slice(2)).slice(0, 5)}</span>` : ''}<input type="date" data-pid="${p.id}" max="${today()}" value="${custom ? range.slice(2) : ''}" aria-label="Período desde a data"></label></div>
    </div>`;
  }).join('')}</div>`;
}
function layoutTiles(rows) {
  return `<div class="ptiles">${rows.map(({ p, v, per, m }) => { const ic = indCells(p, v); return `<div class="ptile" ${m.attr}>
      <div class="row"><b>${C.esc(m.a.t || m.a.n)}</b>${perBadge(per)}</div>
      <div class="num money pv">${C.brl(v.value)}</div>
      ${ic.length ? `<div class="pmini">${ic.map(x => `<span title="${C.esc(x.t)}">${x.l} <b class="num ${x.c}">${x.h}</b></span>`).join('')}</div>` : ''}
      ${typeof per === 'object' && per.v.length > 1 ? spark(per.v) : '<svg class="spark"></svg>'}</div>`; }).join('')}</div>`;
}
function layoutMap(rows, s, width) {
  const W = width, H = width > 700 ? 440 : Math.round(width * 1.15);
  const items = rows.filter(r => r.v.value > 0).map(r => ({ a: r.v.value, r }));
  const lim = wv.range === '1D' ? 4 : 20;
  return `<div class="tmap" style="height:${H}px">${treemap(items, W, H).map(({ o, x, y, w, h }) => {
    const { r } = o, per = r.per, byDisc = wv.mapc === 'desc';
    const val = byDisc ? C.valuation(r.v.a) : null;
    const pc = byDisc ? (val && val.kind !== 'high' ? val.disc : null) : typeof per === 'object' ? per.pct : null;
    const t = pc == null ? 0 : Math.min(1, Math.abs(pc) / (byDisc ? 30 : lim));
    const bg = pc == null ? '#16161c' : pc >= 0 ? `rgba(34,197,94,${(0.14 + t * 0.6).toFixed(2)})` : `rgba(240,68,68,${(0.14 + t * 0.6).toFixed(2)})`;
    const big = w > 110 && h > 70, small = w < 56 || h < 34;
    const label = r.m.a.t || r.m.a.n;
    return `<div class="tile" ${r.m.attr} style="left:${x / W * 100}%;top:${y / H * 100}%;width:${w / W * 100}%;height:${h / H * 100}%;background:${bg}" title="${C.esc(label)} · ${C.esc(r.v.name || '')}: ${C.brl(r.v.value)} (${C.n(r.v.value / s.value * 100, 1)}% da carteira) · ${byDisc ? (val && pc != null ? (pc >= 0 ? 'desconto ' : 'ágio ') + C.n(Math.abs(pc), 1) + '% vs ' + val.basis : 'sem referência de preço justo') : (pc == null ? '—' : C.pct(pc)) + ' ' + rangeLabel(r.range)}">
      ${small ? '' : `<b>${C.esc(label)}</b><span class="num">${pc == null ? (byDisc ? '—' : '…') : byDisc ? (pc >= 0 ? '−' : '+') + C.n(Math.abs(pc), 1) + '%' : C.pct(pc)}</span>${big ? `<small class="num"><span class="money">${C.brl(r.v.value, 0)}</span> · ${C.n(r.v.value / s.value * 100, 1)}%</small>` : ''}`}</div>`;
  }).join('')}</div><p class="dim" style="font-size:12px;margin:8px 2px 0">Tamanho = peso na carteira · ${wv.mapc === 'desc' ? 'verde = com desconto (−% abaixo do preço de referência), vermelho = acima dele' : 'cor = resultado ' + rangeLabel(wv.range)}. Clique em um bloco para abrir o ativo.</p>`;
}
function layoutList(w, rows) {
  const lbl = rangeLabel(wv.range).replace(/^em /, '');
  return `<div class="card"><div style="overflow-x:auto"><table class="table"><tr><th>Ativo</th><th class="r">Qtd.</th><th class="r hide-m">Preço médio</th><th class="r hide-m">Atual</th><th class="r">Valor</th><th class="r">${C.esc(lbl.charAt(0).toUpperCase() + lbl.slice(1))}</th><th class="r hide-m">Rentab.</th>${IND.filter(([k]) => wv.ind.includes(k)).map(([k, l]) => `<th class="r">${l.replace('Preço × seu preço médio', 'vs. PM').replace('Dividend yield', 'DY').replace('Nota de desconto', 'Nota')}</th>`).join('')}<th></th></tr>` +
    rows.map(({ p, v, per, m }) => {
      const pnl = v.cost ? (v.value / v.cost - 1) * 100 : null;
      const ic = {}; indCells(p, v).forEach(x => { ic[x.k] = x; });
      const icTd = IND.filter(([k]) => wv.ind.includes(k)).map(([k]) => { const x = ic[k]; return x ? `<td class="r num ${x.c}" title="${C.esc(x.t)}">${x.k === 'desc' && x.l === 'Ágio' ? '−' : ''}${x.h}${x.v ? `<i class="vd ${C.VERDICT[x.v][1]}">${C.VERDICT[x.v][0]}</i>` : ''}</td>` : '<td class="r dim">—</td>'; }).join('');
      const pp = typeof per === 'object' ? per.pct : null;
      return `<tr class="click" ${m.attr}><td>${assetCell(m.a, m.sub)}</td><td class="r num">${qtyText(p)}</td>
        <td class="r num hide-m">${p.type === 'rf' ? '<span class="money">' + C.brl(p.rf.amount) + '</span>' : p.avg ? C.money(p.avg, v.a ? v.a.c : 'BRL') : '—'}</td>
        <td class="r num hide-m">${v.a ? C.px(v.a) : '—'}</td><td class="r num">${money(v.value)}</td><td class="r num ${C.cls(pp)}">${per === 'loading' ? '…' : C.pct(pp)}</td><td class="r num hide-m ${C.cls(pnl)}">${C.pct(pnl)}</td>${icTd}
        <td class="r"><button class="btn sm ghost" data-edit="${w.id}:${p.id}">Editar</button></td></tr>`;
    }).join('') + '</table></div></div>';
}

// ---------------- modals ----------------
const modal = $('#modal');
function openModal(html, narrow) {
  modal.innerHTML = `<div class="modal"><div class="box ${narrow ? 'narrow' : ''}" role="dialog" aria-modal="true"><button class="iconbtn x" data-close aria-label="Fechar">✕</button>${html}</div></div>`;
  setTimeout(() => modal.querySelector('input:not([type=hidden]), [data-close]')?.focus(), 30);
  modal.querySelector('.modal').addEventListener('mousedown', e => { if (e.target.classList.contains('modal')) closeModal(); });
  modal.querySelector('[data-close]').onclick = closeModal;
  return modal.querySelector('.box');
}
function closeModal() {
  modal.innerHTML = ''; detailRef = null; stopLive();
  if (location.hash.startsWith('#ativo/')) history.replaceState(null, '', '#' + tab);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && modal.innerHTML) closeModal(); });

let detailRef = null, detailRange = '1M';
async function openAsset(ref) {
  closeModal();
  let a = C.asset(ref);
  if (!a && ref.startsWith('cg:')) { await C.fetchCryptoFor(ref); a = C.asset(ref); }
  if (!a) { toast('Cotação ainda não carregada'); return; }
  detailRef = ref; detailRange = a.k === 'moeda' || a.k === 'crypto' ? '1M' : '1A';
  pushRecent(ref);
  if (decodeURIComponent(location.hash.slice(1)) !== 'ativo/' + ref) history.replaceState(null, '', assetURL(ref));
  const ranges = a.k === 'crypto' ? ['1D', '1M', '6M', '1A'] : ['1D', '1M', '6M', '1A', '2A'];
  const box = openModal(`<div id="dhead"></div>
    <div class="seg" id="drange" style="margin-top:14px">${ranges.map(r => `<button data-r="${r}" class="${r === detailRange ? 'on' : ''}">${r}</button>`).join('')}</div>
    <div class="chart" id="dchart"></div><div class="stats" id="dstats"></div>
    <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap">${a.k !== 'indice' ? `<button class="btn pri" data-add="${ref}">${PLUS}Adicionar à carteira</button>` : (IDX_INFO[a.id] || [, []])[1].filter(e => C.asset('mkt:' + e)).slice(0, 3).map((e, i) => `<button class="btn ${i ? '' : 'pri'}" data-add="mkt:${e}" title="ETF que replica o ${C.esc(a.n)}">${PLUS}Investir via ${e.replace('.SA', '')}</button>`).join('')}<span id="dstar"></span><button class="btn" id="dalert">🔔 Criar alerta</button><button class="btn" id="dcmp">Comparar</button></div>`);
  box.querySelector('#dalert').onclick = () => openAlert(ref);
  box.querySelector('#dcmp').onclick = () => { addCompare(ref); setTab('ferramentas'); setTimeout(() => $('#cmpchart')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300); };
  box.querySelector('#drange').onclick = e => { const b = e.target.closest('button'); if (!b) return; detailRange = b.dataset.r; box.querySelectorAll('#drange button').forEach(x => x.classList.toggle('on', x === b)); drawDetail(); };
  box.querySelector('#dchart').insertAdjacentHTML('beforebegin', '<div id="dlive" class="live hidden"><i></i>ao vivo · Binance</div>');
  updateDetail(); drawDetail();
  if (C.isB3(ref) && (C.b3Open() || !(S.b3[a.id]))) C.fetchB3([ref]);
}
function updateDetail() {
  if (!detailRef || !$('#dhead')) return;
  const a = C.asset(detailRef); if (!a) return;
  if (detailSig && detailSig !== detailRef + detailRange + C.viewCcy(a)) drawDetail();
  $('#dhead').innerHTML = `${assetCell(a, (C.KIND[a.k] || '') + ' · ' + a.n + (a.sec ? ' · ' + a.sec : ''))}
    <div style="display:flex;align-items:baseline;gap:12px;margin-top:12px;flex-wrap:wrap"><span class="num" id="dprice" style="font-size:30px;font-weight:700;letter-spacing:-.03em">${C.px(a)}</span>${ccyToggle(a)}
    <span class="pill ${C.cls(a.ch)} num">${C.pct(a.ch)} ${a.k === 'crypto' ? '24h' : 'hoje'}</span><span class="dim" style="font-size:12px">${a.k === 'crypto' || a.live ? 'ao vivo' : a.b3 ? 'B3 · lida às ' + new Date(a.b3).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' (a bolsa libera com 15 min de atraso)' : 'cotação de ' + new Date(S.marketAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' (atraso de até ~20 min)'}</span>${C.canSwitch(a) ? `<span class="muted num">≈ ${C.viewCcy(a) === 'USD' ? C.brl(C.toBRL(a.p, a.c)) : C.money(C.inCcy(a.p, a.c, 'USD'), 'USD')}</span>` : ''}</div>`;
  const st = [['Máx. 52 sem.', C.px(a, a.h52)], ['Mín. 52 sem.', C.px(a, a.l52)], ['Da máxima', C.pct(a.off, 1)]];
  if (a.k === 'crypto') { st.length = 0; st.push(['Máx. histórica', C.px(a, a.h52)], ['Da máxima', C.pct(a.off, 1)], ['Valor de mercado', C.brl(a.mcap, 0)], ['Ranking', '#' + (a.rank || '—')]); }
  const val = C.valuation(a);
  if (val && val.kind !== 'high') st.unshift([val.disc >= 0 ? 'Desconto' : 'Ágio (acima da referência)', `<span class="${C.VERDICT[val.verdict][1]}" title="${C.esc(val.basis)}">${C.n(Math.abs(val.disc), 1)}% · ${C.VERDICT[val.verdict][0]}</span>`]);
  if (a.pl != null) st.push([C.ratioName(a, 'pl'), a.pl > 0 ? C.n(a.pl, 1) : 'prejuízo']);
  if (a.pvp != null) st.push([C.ratioName(a, 'pvp'), C.n(a.pvp)]);
  if (a.tg != null) st.push([`Preço-alvo (${a.na} analista${a.na > 1 ? 's' : ''})`, C.px(a, a.tg) + ` <span class="${C.cls(a.tgUp)}">${C.pct(a.tgUp, 0)}</span>`]);
  if (a.mc) st.push(['Valor de mercado', C.big(C.mcapBRL(a))]);
  if (a.dy != null) st.push(['Dividend yield 12m', C.n(a.dy) + '%']);
  if (a.roe != null) st.push(['ROE', C.n(a.roe, 1) + '%']);
  if (a.gr != null) st.push(['Preço justo Graham', C.px(a, a.gr) + ` <span class="${C.cls(a.grUp)}">${C.pct(a.grUp, 0)}</span>`]);
  if (a.bz != null) st.push(['Preço teto Bazin', C.px(a, a.bz) + ` <span class="${C.cls(a.bzUp)}">${C.pct(a.bzUp, 0)}</span>`]);
  if (a.sc != null && a.k !== 'crypto') st.push(['Nota de desconto', a.sc + '/100']);
  $('#dstats').innerHTML = st.map(([k, v]) => `<div><small>${k}</small><b class="num">${v}</b></div>`).join('');
  $('#dstar').innerHTML = `<button class="btn" data-star="${detailRef}">${store.watch.includes(detailRef) ? '★ Acompanhando' : '☆ Acompanhar'}</button>`;
}
// R$ / US$ switch shown on assets that can be priced in either currency
function ccyToggle(a, small) {
  if (!C.canSwitch(a)) return '';
  const r = C.refOf(a), c = C.viewCcy(a);
  return `<span class="ccyt ${small ? 'sm' : ''}" role="group" aria-label="Moeda">${[['BRL', 'R$'], ['USD', 'US$']].map(([k, l]) => `<button type="button" data-ccy="${C.esc(r)}|${k}" class="${c === k ? 'on' : ''}" aria-pressed="${c === k}">${l}</button>`).join('')}</span>`;
}
let detailSig = '';
async function drawDetail() {
  const ref = detailRef, range = detailRange, el = $('#dchart'); if (!el) return;
  const a = C.asset(ref), ccy = C.viewCcy(a);
  detailSig = ref + range + ccy;
  stopLive();
  try {
    const d = await C.seriesIn(ref, range, ccy);
    if (detailRef === ref && detailRange === range && $('#dchart') === el) {
      area(el, d, { fmt: v => C.price(v) });
      if (a.k === 'crypto' && range === '1D') startLive(a, el, ccy);
    }
  } catch (e) { area(el, []); }
}
// live crypto: Binance trade stream (USDT pair) updates the price and the 1-day chart every second
let liveWS = null;
function stopLive() { if (liveWS) { try { liveWS.close(); } catch (e) { } liveWS = null; } $('#dlive')?.classList.add('hidden'); }
function startLive(a, el, ccy) {
  const sym = (a.t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!sym || sym === 'usdt' || sym === 'usdc') return;
  try { liveWS = new WebSocket(`wss://stream.binance.com:9443/ws/${sym}usdt@miniTicker`); } catch (e) { return; }
  const ws = liveWS; let last = 0;
  ws.onmessage = m => {
    if (ws !== liveWS || !document.body.contains(el)) { ws.close(); return; }
    let d; try { d = JSON.parse(m.data); } catch (e) { return; }
    const usd = +d.c; if (!(usd > 0)) return;
    const v = ccy === 'USD' ? usd : usd * (S.fx.USD || 0); if (!(v > 0)) return;
    $('#dlive')?.classList.remove('hidden');
    const pe = $('#dprice'); if (pe) pe.textContent = C.money(v, ccy);
    const now = Math.floor(Date.now() / 1000); if (now - last >= 5) { last = now; areaPush(el, { time: now, value: v }); }
  };
  ws.onerror = () => stopLive();
}

// add / edit position
function openAdd(opt = {}) {
  const pre = opt.ref ? C.asset(opt.ref) : null;
  const grp = opt.group ? GROUPS.find(g => g[0] === opt.group) : null;
  let kinds = grp && grp[2].kinds ? grp[2].kinds : null;
  const start = pre ? (pre.k === 'crypto' ? 'crypto' : 'mkt') : grp && grp[2].type ? grp[2].type : 'mkt';
  const wid = opt.wallet || (store.active !== 'all' ? store.active : store.wallets[0].id);
  const box = openModal(`<h2 style="font-size:18px;margin-bottom:14px">Adicionar ${grp ? '· ' + grp[1] : 'à carteira'}</h2>
    <div class="seg" id="atype" style="margin-bottom:16px"><button data-t="mkt">Bolsa</button><button data-t="crypto">Cripto</button><button data-t="rf">Renda fixa</button><button data-t="cash">Caixa / moeda</button></div>
    <form class="form" id="aform"></form>`, true);
  const sel = { ref: opt.ref || null, type: start };
  const wsel = `<label>Carteira<select name="w">${store.wallets.map(w => `<option value="${w.id}" ${w.id === wid ? 'selected' : ''}>${C.esc(w.name)}</option>`).join('')}</select></label>`;
  function form() {
    box.querySelectorAll('#atype button').forEach(b => b.classList.toggle('on', b.dataset.t === sel.type));
    const f = box.querySelector('#aform');
    if (sel.type === 'mkt' || sel.type === 'crypto') {
      const a = sel.ref ? C.asset(sel.ref) : null;
      f.innerHTML = `<label>Ativo<input class="input" name="q" placeholder="${sel.type === 'crypto' ? 'Bitcoin, ETH, Solana…' : 'PETR4, HGLG11, AAPL, VOO, ASML…'}" value="${a ? C.esc(a.t + ' · ' + a.n) : ''}" autocomplete="off"></label>
        <div class="pick" id="apick"></div>
        <div class="row2"><label>Quantidade<input class="input" name="qty" type="number" step="any" min="0" required></label>
        <label>Preço médio ${a ? '(' + (a.c === 'PTS' ? '' : a.c) + ')' : ''}<input class="input" name="avg" type="number" step="any" min="0" value="${a ? +a.p.toFixed(a.p < 1 ? 6 : 2) : ''}"></label></div>
        ${wsel}<button class="btn pri" type="submit">Salvar</button>`;
      const qi = f.querySelector('[name=q]'), pick = f.querySelector('#apick');
      const show = async () => {
        const term = qi.value.trim().toUpperCase();
        let list = C.allAssets().filter(x => (sel.type === 'crypto' ? x.k === 'crypto' : x.k !== 'crypto' && x.k !== 'indice') && (!kinds || kinds.includes(x.k)) && (!term || x.t.toUpperCase().includes(term) || (x.n || '').toUpperCase().includes(term)));
        if (!term) list.sort((x, y) => (C.mcapBRL(y) || 0) - (C.mcapBRL(x) || 0));
        if (sel.type !== 'crypto' && plain(term).length >= 2) {
          const etfs = Object.entries(IDX_INFO).filter(([i]) => plain(idxName(i)).includes(plain(term)) || plain(i).includes(plain(term))).flatMap(([, [, e]]) => e).map(e => C.asset('mkt:' + e)).filter(Boolean);
          list = etfs.concat(list.filter(x => !etfs.includes(x)));
        }
        list = list.slice(0, 40);
        if (sel.type === 'crypto' && term.length >= 2 && list.length < 5) { try { const r = await C.searchCrypto(term); r.forEach(c => { if (!list.some(x => x.id === c.id)) list.push(c); }); } catch (e) { } }
        pick.innerHTML = list.map(x => `<div data-ref="${C.refOf(x)}" class="${C.refOf(x) === sel.ref ? 'on' : ''}"><span><b>${C.esc(x.t)}</b> <span class="muted">${C.esc(x.n)}${TRACKS[x.id] ? ' · replica o ' + C.esc(idxName(TRACKS[x.id])) : ''}</span></span><span class="num muted">${x.p != null ? C.money(x.p, x.c) : ''}</span></div>`).join('') || '<div class="muted">Nada encontrado</div>';
      };
      qi.oninput = () => { sel.ref = null; pick.classList.remove('hidden'); show(); };
      pick.onclick = async e => {
        const d = e.target.closest('[data-ref]'); if (!d) return;
        sel.ref = d.dataset.ref;
        if (sel.ref.startsWith('cg:') && !C.asset(sel.ref)) await C.fetchCryptoFor(sel.ref);
        const keep = { qty: f.qty.value }; form(); f.qty.value = keep.qty; f.qty.focus();
      };
      if (!sel.ref) show(); else pick.classList.add('hidden');
    } else if (sel.type === 'rf') {
      f.innerHTML = `<label>Nome<input class="input" name="name" placeholder="CDB Banco X, Tesouro IPCA+ 2035, LCI…" required></label>
        <div class="row2"><label>Rentabilidade<select name="index"><option value="CDI">% do CDI</option><option value="SELIC">Selic + taxa</option><option value="IPCA">IPCA + taxa</option><option value="PRE">Prefixado</option></select></label>
        <label id="ratel">Taxa (% do CDI)<input class="input" name="rate" type="number" step="any" value="100" required></label></div>
        <div class="row2"><label>Valor aplicado (R$)<input class="input" name="amount" type="number" step="any" min="0" required></label>
        <label>Data da aplicação<input class="input" name="start" type="date" required value="${new Date().toISOString().slice(0, 10)}"></label></div>
        ${wsel}<p class="dim" style="margin:0;font-size:12px">Valor bruto (sem IR) calculado com CDI e IPCA oficiais do Banco Central.</p><button class="btn pri" type="submit">Salvar</button>`;
      f.index.onchange = () => { const t = { CDI: 'Taxa (% do CDI)', SELIC: 'Taxa acima da Selic (% a.a.)', IPCA: 'Taxa acima do IPCA (% a.a.)', PRE: 'Taxa (% a.a.)' }[f.index.value]; f.querySelector('#ratel').firstChild.textContent = t; if (f.index.value !== 'CDI' && f.rate.value === '100') f.rate.value = f.index.value === 'SELIC' ? '0.1' : '6'; };
    } else {
      f.innerHTML = `<label>Nome<input class="input" name="name" placeholder="Conta corrente, reserva em dólar…" required></label>
        <div class="row2"><label>Moeda<select name="ccy"><option>BRL</option><option>USD</option><option>EUR</option><option>GBP</option><option>CHF</option></select></label>
        <label>Valor<input class="input" name="amount" type="number" step="any" required></label></div>${wsel}<button class="btn pri" type="submit">Salvar</button>`;
    }
    f.onsubmit = e => {
      e.preventDefault();
      const w = store.wallets.find(x => x.id === f.w.value) || store.wallets[0];
      let p = { id: C.uid(), type: sel.type };
      if (sel.type === 'mkt' || sel.type === 'crypto') {
        if (!sel.ref) { toast('Escolha um ativo da lista'); return; }
        const qty = +f.qty.value; if (!(qty > 0)) { toast('Informe a quantidade'); return; }
        Object.assign(p, { ref: sel.ref, qty, avg: +f.avg.value || null });
      } else if (sel.type === 'rf') {
        Object.assign(p, { name: f.name.value.trim(), rf: { index: f.index.value, rate: +f.rate.value, amount: +f.amount.value, start: f.start.value } });
      } else Object.assign(p, { name: f.name.value.trim(), ccy: f.ccy.value, amount: +f.amount.value });
      w.pos.push(p); C.save(); closeModal(); toast('Adicionado em ' + w.name);
      if (p.ref && p.ref.startsWith('cg:')) C.fetchCrypto();
    };
  }
  box.querySelector('#atype').onclick = e => { const b = e.target.closest('button'); if (!b) return; sel.type = b.dataset.t; sel.ref = null; kinds = null; form(); };
  form();
}
function editPos(wid, pid) {
  const w = store.wallets.find(x => x.id === wid), p = w && w.pos.find(x => x.id === pid); if (!p) return;
  const v = C.posValue(p);
  let fields;
  if (p.type === 'rf') fields = `<label>Nome<input class="input" name="name" value="${C.esc(p.name)}"></label><div class="row2"><label>Taxa<input class="input" name="rate" type="number" step="any" value="${p.rf.rate}"></label><label>Valor aplicado<input class="input" name="amount" type="number" step="any" value="${p.rf.amount}"></label></div><label>Data<input class="input" name="start" type="date" value="${p.rf.start}"></label>`;
  else if (p.type === 'cash') fields = `<label>Nome<input class="input" name="name" value="${C.esc(p.name)}"></label><label>Valor (${p.ccy})<input class="input" name="amount" type="number" step="any" value="${p.amount}"></label>`;
  else fields = `<div class="row2"><label>Quantidade<input class="input" name="qty" type="number" step="any" value="${p.qty}"></label><label>Preço médio<input class="input" name="avg" type="number" step="any" value="${p.avg ?? ''}"></label></div>`;
  const box = openModal(`<h2 style="font-size:18px;margin-bottom:6px">${C.esc(v.name)}</h2><p class="muted" style="margin:0 0 14px">${C.esc(w.name)} · valor atual <span class="money">${C.brl(v.value)}</span></p>
    <form class="form" id="eform">${fields}<label>Carteira<select name="w">${store.wallets.map(x => `<option value="${x.id}" ${x.id === wid ? 'selected' : ''}>${C.esc(x.name)}</option>`).join('')}</select></label>
    <div style="display:flex;gap:8px;justify-content:space-between"><button type="button" class="btn danger" id="rm">Remover</button><button class="btn pri">Salvar</button></div></form>`, true);
  const f = box.querySelector('#eform');
  f.onsubmit = e => {
    e.preventDefault();
    if (p.type === 'rf') { p.name = f.name.value; p.rf.rate = +f.rate.value; p.rf.amount = +f.amount.value; p.rf.start = f.start.value; }
    else if (p.type === 'cash') { p.name = f.name.value; p.amount = +f.amount.value; }
    else { p.qty = +f.qty.value; p.avg = +f.avg.value || null; }
    if (f.w.value !== wid) { w.pos = w.pos.filter(x => x !== p); store.wallets.find(x => x.id === f.w.value).pos.push(p); }
    C.save(); closeModal();
  };
  box.querySelector('#rm').onclick = () => { if (confirm('Remover esta posição?')) { w.pos = w.pos.filter(x => x !== p); C.save(); closeModal(); } };
}

// ---------------- WIDGETS ----------------
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'widgets') renderWidgets(); });
const wsel2 = new Set(JSON.parse(localStorage.getItem('patrimo:wsel') || '["total","mkt:USDBRL=X","cg:bitcoin","mkt:^BVSP"]'));
function widgetURL() {
  const items = [...wsel2];
  const hash = new URLSearchParams({ i: items.join(',') });
  const pos = items.filter(x => x === 'total' || x.startsWith('w:'));
  if (pos.length) {
    // the positions travel inside the link so the widget also works where storage is separate (iPhone home screen)
    const ws = items.includes('total') ? store.wallets : store.wallets.filter(w => items.includes('w:' + w.id));
    hash.set('p', btoa(unescape(encodeURIComponent(JSON.stringify(ws.map(w => ({ id: w.id, name: w.name, pos: w.pos })))))));
  }
  return new URL('widget.html#' + hash.toString(), location.href).href;
}
const NAMES = { 'mkt:USDBRL=X': 'Dólar', 'mkt:EURBRL=X': 'Euro', 'cg:bitcoin': 'Bitcoin', 'cg:ethereum': 'Ethereum', 'mkt:^BVSP': 'Ibovespa', 'mkt:^GSPC': 'S&P 500', 'mkt:GC=F': 'Ouro' };
function refLabel(r) {
  const a = C.asset(r);
  if (a) return a.k === 'indice' || a.k === 'moeda' || a.k === 'commodity' ? a.n : a.t + ' · ' + a.n;
  return NAMES[r] || r.split(':')[1].replace('.SA', '');
}
function updateWidgetLabels() {
  document.querySelectorAll('#wck input').forEach(i => { if (i.value.includes(':') && !i.value.startsWith('w:')) i.nextSibling.textContent = ' ' + refLabel(i.value); });
}
function renderWidgets() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches;
  const pipOk = 'documentPictureInPicture' in window;
  const choices = [['total', 'Patrimônio total']].concat(store.wallets.map(w => ['w:' + w.id, 'Carteira: ' + w.name]))
    .concat(['mkt:USDBRL=X', 'mkt:EURBRL=X', 'cg:bitcoin', 'cg:ethereum', 'mkt:^BVSP', 'mkt:^GSPC', 'mkt:GC=F'].concat(store.watch).filter((v, i, arr) => arr.indexOf(v) === i).map(r => [r, refLabel(r)]));
  view.innerHTML = `<div class="head"><div><h1>Widgets</h1><p class="sub">Acompanhe patrimônio, dólar, bitcoin ou qualquer ativo sem abrir o site inteiro.</p></div></div>
  <div class="grid g2"><div class="card"><div class="cardhead"><h2>1. Escolha o que mostrar</h2></div><div class="checks" id="wck">${choices.map(([k, l]) => `<label><input type="checkbox" value="${C.esc(k)}" ${wsel2.has(k) ? 'checked' : ''}> ${C.esc(l)}</label>`).join('')}</div>
    <p class="dim" style="font-size:12px;margin:10px 0 0">Para mais opções, marque ativos com a estrela ☆ no Mercado.</p></div>
    <div class="card"><div class="cardhead"><h2>Prévia</h2></div><iframe id="wprev" style="width:100%;height:330px;border:0;border-radius:12px;background:#000"></iframe></div></div>
  <div class="wopts" style="margin-top:14px">
    <div class="card wopt"><div class="ic2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="3"/><path d="M11 18h2"/></svg></div><h2>Na tela inicial do celular</h2>
      <p>${ios ? 'No iPhone: abra o widget, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.' : 'No Android: abra o widget e use o menu ⋮ do Chrome → <b>Adicionar à tela inicial</b>.'} Vira um ícone que abre direto nos seus números, atualizados sozinhos.</p>
      <button class="btn pri" id="wopen">Abrir widget</button> <button class="btn" id="wcopy">Copiar link</button></div>
    <div class="card wopt"><div class="ic2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"/><rect x="12" y="10" width="8" height="6" rx="1" fill="currentColor"/></svg></div><h2>Flutuante no computador</h2>
      <p>Uma janelinha que fica sempre por cima das outras, com seus números ao vivo. ${pipOk ? 'Funciona no Chrome e no Edge.' : 'Seu navegador não suporta janela fixa; abriremos uma janela pequena.'}</p>
      <button class="btn pri" id="wpip">Abrir flutuante</button></div>
    <div class="card wopt"><div class="ic2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg></div><h2>Instalar o app</h2>
      <p>${standalone ? 'Você já está usando o app instalado. ✓' : installEvt ? 'Instale o Patrimo como aplicativo no computador ou celular, com ícone próprio e tela cheia.' : ios ? 'No Safari: <b>Compartilhar → Adicionar à Tela de Início</b> nesta página.' : 'Use o ícone de instalar na barra de endereço do Chrome/Edge, ou o menu ⋮ → <b>Instalar app</b>.'}</p>
      ${installEvt && !standalone ? '<button class="btn pri" id="winst">Instalar</button>' : ''}</div></div>
  <p class="note" style="margin-top:14px">Widgets nativos da tela inicial (aqueles que ficam ao lado do relógio) só existem em aplicativos da loja; um site não consegue criá-los. Os atalhos acima são o mais perto disso que funciona de graça em qualquer celular e computador.</p>`;
  const refresh = () => { localStorage.setItem('patrimo:wsel', JSON.stringify([...wsel2])); $('#wprev').src = widgetURL(); };
  $('#wck').onchange = e => { const c = e.target; c.checked ? wsel2.add(c.value) : wsel2.delete(c.value); refresh(); };
  $('#wopen').onclick = () => window.open(widgetURL(), '_blank');
  $('#wcopy').onclick = async () => { try { await navigator.clipboard.writeText(widgetURL()); toast('Link copiado'); } catch (e) { prompt('Copie o link:', widgetURL()); } };
  $('#wpip').onclick = async () => {
    const url = widgetURL();
    if (pipOk) {
      try {
        const pip = await documentPictureInPicture.requestWindow({ width: 320, height: 380 });
        pip.document.body.style.cssText = 'margin:0;background:#000';
        pip.document.body.innerHTML = `<iframe src="${url}" style="border:0;width:100vw;height:100vh"></iframe>`;
        return;
      } catch (e) { console.warn(e); }
    }
    window.open(url, 'patrimo-widget', 'width=340,height=420');
  };
  const ib = $('#winst'); if (ib) ib.onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; renderWidgets(); };
  refresh();
}

// ---------------- PROVENTOS ----------------
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function renderProventos() {
  view.innerHTML = `<div class="head"><div><h1>Proventos</h1><p class="sub">Dividendos, JCP e rendimentos de FIIs da sua carteira. Projeção baseada no que cada ativo pagou nos últimos 12 meses.</p></div></div><div id="pv"></div>`;
  updateProventos();
}
function updateProventos() {
  if (tab !== 'proventos') return;
  const sum = C.viewSummary(), inc = C.income(sum.rows), el = $('#pv');
  if (!sum.rows.length) { el.innerHTML = `<div class="card emptystate"><h2>Sem ativos ainda</h2><p>Adicione ações, FIIs ou ETFs que pagam dividendos para ver sua renda passiva.</p><button class="btn pri" data-add="">${PLUS}Adicionar ativo</button></div>`; return; }
  const payers = sum.rows.filter(r => r.v.a && r.v.a.dv).reduce((s, r) => s + r.v.value, 0);
  const cost = sum.rows.filter(r => r.v.a && r.v.a.dv && r.v.cost).reduce((s, r) => s + r.v.cost, 0);
  const in60 = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const soon = inc.next.filter(x => x.date <= in60);
  const real = C.walletsInView().flatMap(w => (w.imp && w.imp.inc) || []);
  let realHTML = '';
  if (real.length) {
    const since = new Date(); since.setUTCDate(1); since.setUTCMonth(since.getUTCMonth() - 11); const from = since.toISOString().slice(0, 7);
    const by = {}; let tot = 0; real.forEach(x => { const m = x.d.slice(0, 7); if (m >= from) { by[m] = (by[m] || 0) + x.v; tot += x.v; } });
    const ms = []; for (let i = 11; i >= 0; i--) { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i); const m = d.toISOString().slice(0, 7); ms.push([MESES[+m.slice(5) - 1], by[m] || 0]); }
    const last = real.slice().sort((a, b) => b.d.localeCompare(a.d)).slice(0, 8);
    realHTML = `<div class="card" style="margin-bottom:14px"><div class="cardhead"><h2>Recebido (extrato B3)</h2><span class="muted">últimos 12 meses: <b class="num money up">${C.brl(tot)}</b> · média <span class="num money">${C.brl(tot / 12)}</span>/mês</span></div>
      <div class="grid g2"><div>${bars(ms, v => C.brl(v))}</div><div>${last.map(x => { const a = C.asset(x.ref); return `<div style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)"><span><b>${C.esc(a ? a.t : x.ref.split(':')[1])}</b> <span class="dim">${new Date(x.d + 'T12:00:00Z').toLocaleDateString('pt-BR')}</span></span><b class="num money up">${C.brl(x.v)}</b></div>`; }).join('')}</div></div></div>`;
  }
  el.innerHTML = realHTML + `<div class="kpis">
      <div class="kpi"><small>Renda projetada (12 meses)</small><b class="num money">${C.brl(inc.year)}</b></div>
      <div class="kpi"><small>Média por mês</small><b class="num money">${C.brl(inc.month)}</b></div>
      <div class="kpi"><small>Dividend yield da carteira</small><b class="num">${sum.value ? C.n(inc.year / sum.value * 100) + '%' : '—'}</b></div>
      <div class="kpi"><small>Yield sobre o custo</small><b class="num">${cost ? C.n(inc.year / cost * 100) + '%' : '—'}</b></div></div>
    <div class="grid g2"><div class="card"><div class="cardhead"><h2>Recebido por mês (últimos 12 meses)</h2><span class="dim" style="font-size:12px">com as quantidades atuais</span></div>
      ${C.income ? bars(inc.hist.map(([m, v]) => [MESES[+m.slice(5) - 1], v]), v => C.brl(v)) : ''}</div>
      <div class="card"><div class="cardhead"><h2>Próximos 60 dias (estimativa)</h2></div>
      ${soon.length ? soon.slice(0, 12).map(x => `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-top:1px solid var(--line)" data-open="${C.refOf(x.a)}">${assetCell(x.a, new Date(x.date + 'T12:00:00Z').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) + ' · ' + C.money(x.per, x.a.c) + ' por cota')}<b class="num up money">${C.brl(x.amt)}</b></div>`).join('') : '<p class="muted">Nenhum pagamento previsto nos próximos 60 dias.</p>'}
      <p class="dim" style="font-size:11.5px;margin:10px 0 0">Datas estimadas repetindo o calendário do último ano (data com). Valores podem mudar.</p></div></div>
    <div class="card" style="margin-top:14px"><div class="cardhead"><h2>Por ativo</h2><span class="muted">${C.n(payers / sum.value * 100, 0)}% da carteira paga proventos</span></div>
      <div style="overflow-x:auto"><table class="table"><tr><th>Ativo</th><th class="r">Renda 12m</th><th class="r hide-m">Por mês</th><th class="r">DY</th><th class="r hide-m">Yield s/ custo</th><th class="r hide-m">Pagamentos</th></tr>
      ${inc.byAsset.map(x => `<tr class="click" data-open="${C.refOf(x.a)}"><td>${assetCell(x.a)}</td><td class="r num money">${C.brl(x.total)}</td><td class="r num hide-m money">${C.brl(x.total / 12)}</td><td class="r num">${x.dy != null ? C.n(x.dy) + '%' : '—'}</td><td class="r num hide-m">${x.yoc != null ? C.n(x.yoc) + '%' : '—'}</td><td class="r num hide-m muted">${x.a.dv.length}x/ano</td></tr>`).join('')}</table></div></div>`;
}

// ---------------- FERRAMENTAS ----------------
const cmp = { refs: [], range: '1A' };
function renderFerramentas() {
  view.innerHTML = `<div class="head"><div><h1>Ferramentas</h1><p class="sub">Metas de alocação, aporte inteligente, comparação de ativos, alertas de preço e simulador.</p></div></div>
  <div class="tools">
    <div class="card" id="t-reb"></div>
    <div class="card"><div class="cardhead"><h2>Alertas de preço</h2><button class="btn sm" id="newal">${PLUS}Novo alerta</button></div><div id="t-al"></div>
      <p class="dim" style="font-size:11.5px;margin:10px 0 0">Os alertas são verificados enquanto o site ou o widget estiverem abertos (inclusive minimizados). ${'Notification' in window && Notification.permission !== 'granted' ? '<a href="#" id="allowntf">Ativar notificações</a>' : ''}</p></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="cardhead"><h2>Comparar ativos</h2><div class="seg" id="cmpr">${['1M', '6M', '1A', '2A'].map(r => `<button data-r="${r}" class="${r === cmp.range ? 'on' : ''}">${r}</button>`).join('')}</div></div>
    <div class="toolbar" style="margin:0"><div style="position:relative;flex:1;min-width:200px"><input class="input" id="cmpq" placeholder="Adicionar ativo à comparação (até 4)" style="width:100%" autocomplete="off"><div class="results hidden" id="cmpres" style="position:absolute;top:42px;left:0;right:0;z-index:5;background:var(--panel);border:1px solid var(--line2);border-radius:12px"></div></div><div class="chips" id="cmpchips"></div></div>
    <div class="chart" id="cmpchart"></div><div style="overflow-x:auto"><table class="table" id="cmptable"></table></div></div>
  <div class="card" style="margin-top:14px" id="t-sim"></div>`;
  renderRebalance(); renderAlerts(); renderCompare(); renderSim();
  $('#newal').onclick = () => openAlert();
  const an = $('#allowntf'); if (an) an.onclick = e => { e.preventDefault(); Notification.requestPermission().then(() => renderFerramentas()); };
  $('#cmpr').onclick = e => { const b = e.target.closest('button'); if (!b) return; cmp.range = b.dataset.r; $('#cmpr').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); drawCompare(); };
  const cq = $('#cmpq'), cr = $('#cmpres');
  cq.oninput = () => { const m = matches(cq.value, 8); cr.innerHTML = m.map(a => `<div class="item" data-cmp="${C.refOf(a)}">${assetCell(a, C.KIND[a.k] + ' · ' + a.n)}</div>`).join(''); cr.classList.toggle('hidden', !m.length); };
  cr.onclick = e => { const d = e.target.closest('[data-cmp]'); if (!d) return; e.stopPropagation(); addCompare(d.dataset.cmp); cq.value = ''; cr.classList.add('hidden'); };
}
function addCompare(ref) { if (!cmp.refs.includes(ref)) { cmp.refs.push(ref); if (cmp.refs.length > 4) cmp.refs.shift(); } if (tab === 'ferramentas') renderCompare(); }

// allocation targets + where to put the next contribution
function renderRebalance() {
  const el = $('#t-reb'); if (!el) return;
  const sum = C.viewSummary(), t = store.targets;
  const amount = +(el.dataset.amount || 0);
  const res = C.rebalance(sum.rows, t, amount);
  const all = Object.keys(C.CLASS_COLOR).filter(c => c !== 'Outros');
  const classes = [...new Set(res.map(r => r.c).concat(all))];
  const tsum = classes.reduce((s, c) => s + (+t[c] || 0), 0);
  el.innerHTML = `<div class="cardhead"><h2>Metas de alocação e aporte</h2><span class="num ${Math.abs(tsum - 100) < 0.01 ? 'up' : 'muted'}" style="font-size:12.5px">metas somam ${C.n(tsum, 0)}%</span></div>
    <div class="tgt" style="border:0;color:var(--dim);font-size:11.5px;text-transform:uppercase;letter-spacing:.05em"><span>Classe</span><span>Meta %</span><span>Atual</span><span class="hide-m">Atual × meta</span></div>
    ${classes.map(c => { const r = res.find(x => x.c === c) || { curPct: 0, put: 0 }; return `<div class="tgt"><span><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${C.CLASS_COLOR[c] || '#555'};margin-right:7px"></i>${c}</span>
      <input class="input num" data-tgt="${c}" type="number" min="0" max="100" step="1" value="${t[c] ?? ''}" placeholder="0"><span class="num muted">${C.n(r.curPct, 1)}%</span>
      <span class="meter"><b style="width:${Math.min(100, r.curPct)}%;background:${C.CLASS_COLOR[c] || '#555'}"></b>${t[c] ? `<i style="left:${Math.min(100, t[c])}%"></i>` : ''}</span></div>`; }).join('')}
    <div style="display:flex;gap:10px;align-items:center;margin-top:14px;flex-wrap:wrap"><label class="muted" style="font-weight:600">Quanto vai aportar?</label><input class="input num" id="aporte" type="number" min="0" step="100" placeholder="R$ 1.000" value="${amount || ''}" style="width:140px"></div>
    <div id="aporteres" style="margin-top:10px">${amount && tsum > 0 ? res.filter(r => r.put > 0.5).map(r => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)"><span>${r.c}</span><b class="num up">${C.brl(r.put)}</b></div>`).join('') || '<p class="muted">Sua carteira já está nas metas.</p>' : `<p class="dim" style="font-size:12px;margin:0">${tsum ? 'Informe o valor do aporte para ver quanto colocar em cada classe.' : 'Defina a meta (%) de cada classe para comparar com a carteira atual.'}</p>`}</div>`;
  el.querySelectorAll('[data-tgt]').forEach(i => i.onchange = () => { const v = +i.value; if (v > 0) store.targets[i.dataset.tgt] = v; else delete store.targets[i.dataset.tgt]; C.save(); renderRebalance(); });
  $('#aporte').onchange = e => { el.dataset.amount = +e.target.value || 0; renderRebalance(); };
}

function renderAlerts() {
  const el = $('#t-al'); if (!el) return;
  const al = store.alerts;
  el.innerHTML = al.length ? al.map(x => { const a = C.asset(x.ref); return `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line)">
    ${a ? assetCell(a, (x.op === '>' ? 'Subir até ' : 'Cair até ') + C.money(x.price, a.c) + ' · agora ' + C.money(a.p, a.c)) : C.esc(x.ref)}
    <span style="display:flex;gap:6px;align-items:center">${x.hit ? '<span class="tag deal">DISPAROU</span>' : '<span class="tag">ATIVO</span>'}<button class="btn sm ghost danger" data-rmal="${x.id}">✕</button></span></div>`; }).join('')
    : '<p class="muted">Nenhum alerta. Crie um para ser avisado quando um ativo chegar ao preço que você quer.</p>';
  el.onclick = e => { const b = e.target.closest('[data-rmal]'); if (!b) return; store.alerts = store.alerts.filter(x => x.id !== b.dataset.rmal); C.save(); renderAlerts(); };
}
function openAlert(ref) {
  const a = ref ? C.asset(ref) : null;
  const box = openModal(`<h2 style="font-size:18px;margin-bottom:14px">Novo alerta de preço</h2><form class="form" id="alf">
    <label>Ativo<input class="input" name="q" value="${a ? C.esc(a.t + ' · ' + a.n) : ''}" placeholder="PETR4, BTC, dólar…" autocomplete="off"></label><div class="pick ${a ? 'hidden' : ''}" id="alpick"></div>
    <div class="row2"><label>Avisar quando<select name="op"><option value="<">cair até</option><option value=">">subir até</option></select></label>
    <label>Preço${a ? ' (' + a.c + ')' : ''}<input class="input" name="price" type="number" step="any" required value="${a ? +(a.p * 0.95).toPrecision(4) : ''}"></label></div>
    <button class="btn pri">Criar alerta</button></form>`, true);
  let sel = ref || null; const f = box.querySelector('#alf'), pick = box.querySelector('#alpick');
  f.q.oninput = () => { sel = null; pick.classList.remove('hidden'); pick.innerHTML = matches(f.q.value, 10).map(x => `<div data-ref="${C.refOf(x)}"><span><b>${C.esc(x.t)}</b> <span class="muted">${C.esc(x.n)}</span></span><span class="num muted">${C.money(x.p, x.c)}</span></div>`).join(''); };
  pick.onclick = e => { const d = e.target.closest('[data-ref]'); if (!d) return; sel = d.dataset.ref; const x = C.asset(sel); f.q.value = x.t + ' · ' + x.n; f.price.value = +(x.p * 0.95).toPrecision(4); pick.classList.add('hidden'); };
  f.onsubmit = e => {
    e.preventDefault(); if (!sel) { toast('Escolha um ativo da lista'); return; }
    const cur = C.asset(sel), price = +f.price.value;
    store.alerts.push({ id: C.uid(), ref: sel, op: cur && cur.p != null ? (price >= cur.p ? '>' : '<') : f.op.value, price }); C.save(); closeModal(); toast('Alerta criado');
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    if (tab === 'ferramentas') renderAlerts();
  };
}
function alertFired(al, a) {
  const msg = `${a.t}: ${C.money(a.p, a.c)} (${al.op === '>' ? 'subiu até' : 'caiu até'} ${C.money(al.price, a.c)})`;
  toast('🔔 ' + msg);
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Patrimo · alerta de preço', { body: msg, icon: 'icons/icon-192.png' }); } catch (e) { }
}

const CMP_COLORS = ['#c8f560', '#60a5fa', '#f472b6', '#f5c451'];
function renderCompare() {
  const chips = $('#cmpchips'); if (!chips) return;
  chips.innerHTML = cmp.refs.map((r, i) => { const a = C.asset(r); return `<button class="on" data-rmcmp="${r}" style="background:${CMP_COLORS[i]};border-color:${CMP_COLORS[i]}">${C.esc(a ? a.t : r)} ✕</button>`; }).join('');
  chips.onclick = e => { const b = e.target.closest('[data-rmcmp]'); if (!b) return; cmp.refs = cmp.refs.filter(x => x !== b.dataset.rmcmp); renderCompare(); };
  const as = cmp.refs.map(C.asset).filter(Boolean);
  const rows = [['Preço', a => C.px(a)], ['Hoje', a => `<span class="${C.cls(a.ch)}">${C.pct(a.ch)}</span>`], ['P/L', a => C.n(a.pl, 1)], ['P/VP', a => C.n(a.pvp)], ['DY 12m', a => a.dy != null ? C.n(a.dy) + '%' : '—'], ['ROE', a => a.roe != null ? C.n(a.roe, 1) + '%' : '—'], ['Da máxima 52s', a => C.pct(a.off, 1)], ['Nota de desconto', a => a.sc ?? '—']];
  $('#cmptable').innerHTML = as.length ? `<tr><th></th>${as.map((a, i) => `<th class="r" style="color:${CMP_COLORS[i]}">${C.esc(a.t)}</th>`).join('')}</tr>` + rows.map(([k, f]) => `<tr><td class="muted">${k}</td>${as.map(a => `<td class="r num">${f(a)}</td>`).join('')}</tr>`).join('') : '';
  drawCompare();
}
async function drawCompare() {
  const el = $('#cmpchart'); if (!el) return;
  if (!cmp.refs.length) { el.innerHTML = '<div class="empty">Escolha ativos acima para comparar a rentabilidade no período</div>'; return; }
  const list = [];
  for (let i = 0; i < cmp.refs.length; i++) {
    const r = cmp.refs[i], a = C.asset(r);
    try { list.push({ name: a ? a.t : r, color: CMP_COLORS[i], data: C.normalize(await C.series(r, cmp.range)) }); } catch (e) { }
  }
  if ($('#cmpchart') === el) lines(el, list);
}

function renderSim() {
  const el = $('#t-sim'); if (!el) return;
  const d = Object.assign({ ini: 10000, men: 1000, taxa: 10, anos: 15, renda: 5000 }, JSON.parse(localStorage.getItem('patrimo:sim') || '{}'));
  el.innerHTML = `<div class="cardhead"><h2>Simulador de juros compostos e independência financeira</h2></div>
    <div class="toolbar" id="simf">
      <label class="muted">Valor inicial <input class="input num" name="ini" type="number" value="${d.ini}" style="width:110px"></label>
      <label class="muted">Aporte mensal <input class="input num" name="men" type="number" value="${d.men}" style="width:100px"></label>
      <label class="muted">Rentabilidade % a.a. <input class="input num" name="taxa" type="number" step="0.1" value="${d.taxa}" style="width:80px"></label>
      <label class="muted">Anos <input class="input num" name="anos" type="number" value="${d.anos}" style="width:70px"></label>
      <label class="muted">Renda desejada/mês <input class="input num" name="renda" type="number" value="${d.renda}" style="width:100px"></label></div>
    <div class="kpis" id="simk"></div><div class="chart small" id="simchart"></div>
    <p class="dim" style="font-size:11.5px">Valores nominais, sem impostos e sem inflação. Para pensar em termos reais, use uma taxa já descontada da inflação (ex.: IPCA + 6% → 6%). A renda considera retirar 0,5% ao mês do patrimônio.</p>`;
  const calc = () => {
    const f = {}; el.querySelectorAll('#simf input').forEach(i => f[i.name] = +i.value || 0);
    localStorage.setItem('patrimo:sim', JSON.stringify(f));
    const r = Math.pow(1 + f.taxa / 100, 1 / 12) - 1, months = Math.round(f.anos * 12);
    let v = f.ini, inv = f.ini; const data = [], invd = [];
    const start = new Date();
    for (let m = 0; m <= months; m++) {
      if (m) { v = v * (1 + r) + f.men; inv += f.men; }
      if (m % 3 === 0 || m === months) { const t = new Date(start.getFullYear(), start.getMonth() + m, 1).toISOString().slice(0, 10); data.push({ time: t, value: v }); invd.push({ time: t, value: inv }); }
    }
    const need = f.renda / 0.005;
    let mm = 0, vv = f.ini; while (vv < need && mm < 1200) { vv = vv * (1 + r) + f.men; mm++; }
    $('#simk').innerHTML = `<div class="kpi"><small>Patrimônio em ${f.anos} anos</small><b class="num">${C.brl(v, 0)}</b></div><div class="kpi"><small>Total investido</small><b class="num">${C.brl(inv, 0)}</b></div>
      <div class="kpi"><small>Ganho com juros</small><b class="num up">${C.brl(v - inv, 0)}</b></div><div class="kpi"><small>Renda de ${C.brl(f.renda, 0)}/mês em</small><b class="num">${mm >= 1200 ? 'mais de 100 anos' : Math.floor(mm / 12) + ' anos e ' + (mm % 12) + ' meses'}</b></div>`;
    lines($('#simchart'), [{ name: 'Patrimônio', color: '#c8f560', data }, { name: 'Investido', color: '#5c5c68', data: invd, width: 1 }], { fmt: v => 'R$ ' + Math.round(v).toLocaleString('pt-BR') });
  };
  el.querySelector('#simf').oninput = calc; calc();
}

// paste a list: "PETR4 100 35,50" per line
function openImportList(wid) {
  const box = openModal(`<h2 style="font-size:18px;margin-bottom:6px">Importar lista de ativos</h2><p class="muted" style="margin:0 0 12px">Uma linha por ativo: <b>ticker quantidade preço-médio</b>. Ex.: <span class="num">PETR4 100 35,50</span> · <span class="num">AAPL 5 180</span> · <span class="num">BTC 0,01 300000</span></p>
    <form class="form" id="impf"><textarea class="input num" name="txt" rows="8" placeholder="PETR4 100 35,50&#10;HGLG11 20 150&#10;IVVB11 10 310&#10;BTC 0,02 320000"></textarea>
    <label>Carteira<select name="w">${store.wallets.map(w => `<option value="${w.id}" ${w.id === wid ? 'selected' : ''}>${C.esc(w.name)}</option>`).join('')}</select></label>
    <div id="impres" class="muted" style="font-size:12.5px"></div><button class="btn pri">Importar</button></form>`, true);
  const f = box.querySelector('#impf');
  const parse = () => f.txt.value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [tk, q, avg] = l.split(/[\s;\t]+/); const T = (tk || '').toUpperCase();
    const num = s => { if (!s) return null; if (s.includes(',')) return +s.replace(/\./g, '').replace(',', '.'); if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(s)) return +s.replace(/\./g, ''); return +s; };
    const a = C.allAssets().find(x => x.t.toUpperCase() === T && x.k !== 'indice') || C.allAssets().find(x => x.id.toUpperCase() === T);
    return { line: l, a, qty: num(q), avg: num(avg) };
  });
  f.txt.oninput = () => { const r = parse(); $('#impres').innerHTML = r.length ? `${r.filter(x => x.a && x.qty > 0).length} de ${r.length} reconhecidos` + (r.some(x => !x.a) ? ' · não encontrados: ' + r.filter(x => !x.a).map(x => C.esc(x.line.split(/\s/)[0])).join(', ') : '') : ''; };
  f.onsubmit = e => {
    e.preventDefault(); const w = store.wallets.find(x => x.id === f.w.value); let n = 0;
    parse().forEach(x => { if (x.a && x.qty > 0) { w.pos.push({ id: C.uid(), type: x.a.k === 'crypto' ? 'crypto' : 'mkt', ref: C.refOf(x.a), qty: x.qty, avg: x.avg || null }); n++; } });
    C.save(); closeModal(); toast(n + ' ativos importados');
  };
}

// ---------------- IMPOSTO DE RENDA ----------------
let irYear = new Date().getFullYear() - (new Date().getMonth() < 6 ? 1 : 0);
function renderIR() {
  const years = []; for (let y = new Date().getFullYear(); y >= 2019; y--) years.push(y);
  view.innerHTML = `<div class="head"><div><h1>Imposto de Renda</h1><p class="sub">Ajuda para preencher a sua declaração com os dados das <b>suas</b> carteiras e dos extratos importados.</p></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><label class="muted">Ano-calendário <select id="iry">${years.map(y => `<option value="${y}">${y} (declaração ${y + 1})</option>`).join('')}</select></label><button class="btn" id="irprint">Imprimir / salvar PDF</button></div></div>
    <p class="note">Isto é uma ajuda para conferência, não substitui um contador. Os códigos seguem os guias da declaração de 2026; confira no programa da Receita antes de enviar. Para valores exatos, importe a <b>Negociação</b>, a <b>Posição</b> e a <b>Movimentação</b> da B3 em Carteiras → Importar.</p>
    <div id="irbody"><p class="muted">Calculando…</p></div>`;
  $('#iry').value = irYear;
  $('#iry').onchange = e => { irYear = +e.target.value; updateIR(); };
  $('#irprint').onclick = () => window.print();
  updateIR();
}
let irSeq = 0;
async function updateIR() {
  if (tab !== 'ir') return;
  const my = ++irSeq, y = irYear, ws = C.walletsInView();
  let r; try { r = await IR.report(ws, y); } catch (e) { console.error(e); $('#irbody').innerHTML = '<p class="down">Não consegui calcular. Recarregue a página.</p>'; return; }
  if (my !== irSeq || tab !== 'ir') return;
  const copyBtn = t => `<button class="btn sm ghost" data-copy="${C.esc(t)}" title="Copiar">Copiar</button>`;
  const bens = r.bens.slice().sort((a, b) => (a.code[0] + a.code[1]).localeCompare(b.code[0] + b.code[1]) || b.cur - a.cur);
  const totPrev = bens.reduce((t, b) => t + (b.prev || 0), 0), totCur = bens.reduce((t, b) => t + (b.cur || 0), 0);
  const isentos = r.incomes.filter(x => x.ty !== 'jcp'), jcp = r.incomes.filter(x => x.ty === 'jcp');
  const isentoAcoes = r.months.filter(m => m.isento).reduce((t, m) => t + m.lAcoes, 0);
  $('#irbody').innerHTML = `
    <div class="kpis">
      <div class="kpi"><small>Bens em 31/12/${y}</small><b class="num money">${C.brl(totCur)}</b></div>
      <div class="kpi"><small>Proventos isentos</small><b class="num money">${C.brl(isentos.reduce((t, x) => t + x.v, 0))}</b></div>
      <div class="kpi"><small>JCP (tributação exclusiva)</small><b class="num money">${C.brl(jcp.reduce((t, x) => t + x.v, 0))}</b></div>
      <div class="kpi"><small>Imposto de renda variável (DARF)</small><b class="num money">${C.brl(r.months.reduce((t, m) => t + m.imposto, 0))}</b></div></div>

    <div class="card irsec"><div class="cardhead"><h2>1. Bens e Direitos</h2><span class="muted">uma linha por ativo · valores pelo custo de compra, não pelo valor de mercado</span></div>
      ${bens.length ? `<div style="overflow-x:auto"><table class="table irt"><tr><th>Grupo · código</th><th>Ativo e discriminação</th><th class="r">31/12/${y - 1}</th><th class="r">31/12/${y}</th></tr>
      ${bens.map(b => `<tr><td class="num"><b>${b.code[0]} · ${b.code[1]}</b><small class="muted">${C.esc(b.code[2])}</small></td>
        <td><b>${C.esc(b.tk || b.name)}</b>${b.cnpj ? ` <span class="dim">CNPJ ${C.esc(b.cnpj)}</span>` : ''}${b.exact ? '' : ' <span class="tag warn">conferir</span>'}<div class="irdisc">${C.esc(b.disc)} ${copyBtn(b.disc)}</div></td>
        <td class="r num">${b.prev == null ? '<span class="dim">—</span>' : `<span class="money">${C.brl(b.prev)}</span>`}</td><td class="r num"><span class="money">${C.brl(b.cur)}</span></td></tr>`).join('')}
      <tr class="tot"><td colspan="2"><b>Total</b></td><td class="r num money">${C.brl(totPrev)}</td><td class="r num money">${C.brl(totCur)}</td></tr></table></div>` : '<p class="muted">Nenhum bem encontrado. Adicione ativos ou importe os extratos.</p>'}</div>

    <div class="card irsec"><div class="cardhead"><h2>2. Rendimentos isentos e não tributáveis</h2></div>
      ${isentos.length || isentoAcoes ? `<table class="table"><tr><th>Linha</th><th>Fonte pagadora</th><th class="r">Valor em ${y}</th></tr>
        ${isentos.map(x => `<tr><td>${x.ty === 'rend' ? '99 · Outros (rendimentos de FII)' : '09 · Lucros e dividendos recebidos'}</td><td><b>${C.esc(x.tk)}</b> <span class="dim">${C.esc(x.name)}${x.cnpj ? ' · CNPJ ' + C.esc(x.cnpj) : ''}</span></td><td class="r num money">${C.brl(x.v)}</td></tr>`).join('')}
        ${isentoAcoes ? `<tr><td>20 · Ganhos líquidos em ações (vendas até R$ 20 mil no mês)</td><td class="dim">soma dos meses isentos</td><td class="r num money">${C.brl(isentoAcoes)}</td></tr>` : ''}</table>`
        : '<p class="muted">Sem proventos importados para este ano. Importe a <b>Movimentação</b> da B3 (Carteiras → Importar) para preencher automaticamente.</p>'}</div>

    <div class="card irsec"><div class="cardhead"><h2>3. Rendimentos sujeitos à tributação exclusiva</h2></div>
      ${jcp.length ? `<table class="table"><tr><th>Linha</th><th>Fonte pagadora</th><th class="r">Valor em ${y}</th></tr>${jcp.map(x => `<tr><td>10 · Juros sobre capital próprio</td><td><b>${C.esc(x.tk)}</b> <span class="dim">${C.esc(x.name)}${x.cnpj ? ' · CNPJ ' + C.esc(x.cnpj) : ''}</span></td><td class="r num money">${C.brl(x.v)}</td></tr>`).join('')}</table>` : '<p class="muted">Nenhum JCP importado para este ano.</p>'}</div>

    <div class="card irsec"><div class="cardhead"><h2>4. Renda variável · resultado mês a mês</h2><span class="muted">ações, FIIs, ETFs e BDRs negociados na B3</span></div>
      ${r.months.length ? `<div style="overflow-x:auto"><table class="table"><tr><th>Mês</th><th class="r">Vendas de ações</th><th class="r">Lucro ações</th><th class="r">Lucro ETF/BDR</th><th class="r">Lucro FII</th><th class="r">Prejuízo a compensar</th><th class="r">DARF 6015</th></tr>
        ${r.months.map(m => `<tr><td>${MESES[+m.m.slice(5) - 1]}/${m.m.slice(0, 4)}</td><td class="r num money">${C.brl(m.vAcoes)}</td><td class="r num ${C.cls(m.lAcoes)}"><span class="money">${C.brl(m.lAcoes)}</span>${m.isento ? ' <span class="tag deal">isento</span>' : ''}</td><td class="r num ${C.cls(m.lOutros)} money">${C.brl(m.lOutros)}</td><td class="r num ${C.cls(m.lFii)} money">${C.brl(m.lFii)}</td><td class="r num muted money">${C.brl(m.lossComum + m.lossFii)}</td><td class="r num"><b class="money">${C.brl(m.imposto)}</b></td></tr>`).join('')}</table></div>
        <p class="dim" style="font-size:12px;margin:8px 0 0">Ações: vendas de até R$ 20 mil no mês com lucro são isentas; acima disso, 15% sobre o lucro. ETFs e BDRs: 15%, sem isenção. FIIs: 20%. Prejuízos compensam lucros futuros do mesmo tipo. Preencha a ficha "Renda variável" do programa mês a mês.</p>`
        : '<p class="muted">Nenhuma venda encontrada neste ano nos negócios importados.</p>'}</div>

    ${r.ext.length ? `<div class="card irsec"><div class="cardhead"><h2>5. Exterior (Lei 14.754/2023)</h2><span class="muted">apuração anual · 15%</span></div>
      <table class="table"><tr><th>Data</th><th>Ativo</th><th class="r">Venda (R$)</th><th class="r">Lucro (R$)</th></tr>${r.ext.map(x => `<tr><td>${new Date(x.d + 'T12:00:00Z').toLocaleDateString('pt-BR')}</td><td><b>${C.esc(x.tk)}</b></td><td class="r num money">${C.brl(x.valor)}</td><td class="r num ${C.cls(x.lucro)} money">${C.brl(x.lucro)}</td></tr>`).join('')}
      <tr class="tot"><td colspan="3"><b>Resultado do ano</b> <span class="dim">(estimativa do imposto: ${C.brl(Math.max(0, r.extGain) * 0.15)})</span></td><td class="r num ${C.cls(r.extGain)} money">${C.brl(r.extGain)}</td></tr></table></div>` : ''}

    ${r.notes.length ? `<div class="note"><b>Observações</b><ul>${r.notes.map(n => `<li>${C.esc(n)}</li>`).join('')}</ul></div>` : ''}`;
  $('#irbody').onclick = async e => { const b = e.target.closest('[data-copy]'); if (!b) return; try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copiado'); } catch (err) { toast('Não consegui copiar'); } };
}

// ---------------- IMPORTAR DA CORRETORA ----------------
// B3 (Área do Investidor), Binance and Inter/other brokers by file. Everything is read in the browser.
const SOURCES = [
  ['B3', 'Ações, FIIs, ETFs e BDRs de todas as corretoras', `<ol><li>Entre na <a href="https://www.investidor.b3.com.br" target="_blank" rel="noopener">Área do Investidor da B3</a> → <b>Extratos</b>.</li><li><b>Negociação</b>: escolha o período (dá para baixar desde 11/2019, ano a ano) e baixe em <b>Excel</b>. Daqui saem o preço médio e as quantidades.</li><li><b>Posição</b> (data de hoje) em <b>Excel</b>: confere as quantidades e traz Tesouro Direto e renda fixa.</li><li>Opcional: <b>Movimentação</b> em Excel, para desdobramentos, bonificações e grupamentos.</li><li>Selecione todos os arquivos de uma vez aqui embaixo.</li></ol><p>Todo mês: baixe a Negociação do mês e importe. O que já foi importado não duplica.</p>`],
  ['Binance', 'Saldos de cripto e preço médio em reais', `<ol><li>No site da Binance: <b>Carteira → Histórico de transações</b> → ícone de exportar → <b>Exportar registros de transações</b> (CSV). Cada arquivo cobre até 1 ano: baixe um por ano desde que você abriu a conta.</li><li>Opcional: <b>Ordens → Histórico de negociações → Exportar</b>, para o preço médio de cada compra.</li><li>Selecione os arquivos aqui embaixo.</li></ol><p>O saldo de cada moeda é a soma de todas as movimentações (spot, Earn, conversões). Compras pagas em USDT entram no preço médio com o dólar de hoje.</p>`],
  ['Inter (EUA)', 'Ações, ETFs e REITs da conta internacional', `<ol><li>No Super App do Inter: ícone <b>Global</b> (globo) → <b>Invest</b> → toque no saldo → <b>Mostrar extrato</b> → baixar. Prefira <b>CSV</b>. O Inter envia o arquivo para o seu e-mail; use períodos curtos se o app travar.</li><li>Selecione o arquivo aqui embaixo. O site procura as colunas de data, ativo, compra/venda, quantidade e preço; se não achar, você escolhe quais são.</li></ol>`],
  ['Outra corretora', 'Qualquer planilha CSV ou Excel', `<p>Qualquer CSV ou Excel com uma linha por negócio e colunas de <b>data</b>, <b>ativo</b>, <b>compra/venda</b>, <b>quantidade</b> e <b>preço</b> (ou valor total). Exemplo:</p><pre>Data;Ativo;Tipo;Quantidade;Preço\n05/11/2026;PETR4;Compra;100;38,50\n12/11/2026;AAPL;Buy;2;350.10</pre>`]
];
function openSync(wid) {
  const wopts = store.wallets.map(w => `<option value="${w.id}" ${w.id === wid ? 'selected' : ''}>${C.esc(w.name)}</option>`).join('') + '<option value="__new">+ Nova carteira…</option>';
  const box = openModal(`<h2 style="font-size:19px;margin:0 0 4px">Importar da B3, Binance, Inter ou outra corretora</h2>
    <p class="muted" style="margin:0 0 14px">Os arquivos são lidos neste navegador e não são enviados para nenhum servidor. Antes de salvar você confere tudo.</p>
    <div class="srcs">${SOURCES.map(([n, d, how], i) => `<details class="src"${i === 0 ? ' open' : ''}><summary><b>${n}</b><span class="muted">${d}</span></summary><div class="how">${how}</div></details>`).join('')}</div>
    <div class="form" style="margin-top:14px"><label>Importar para<select id="sw">${wopts}</select></label>
    <label class="drop" id="sdrop"><input type="file" id="sfile" multiple accept=".xlsx,.csv,.txt"><b>Escolher arquivos</b><span class="muted">ou arraste aqui · .xlsx ou .csv · pode misturar B3, Binance e Inter</span></label></div>
    <div id="sres"></div>`);
  box.classList.add('wide');
  const files = [];
  const wsel = box.querySelector('#sw');
  wsel.onchange = () => { if (wsel.value === '__new') { const n = prompt('Nome da nova carteira:', 'Carteira ' + (store.wallets.length + 1)); if (!n) { wsel.value = store.wallets[0].id; return; } const w = { id: C.uid(), name: n.slice(0, 40), pos: [] }; store.wallets.push(w); C.save(); wsel.insertAdjacentHTML('afterbegin', `<option value="${w.id}">${C.esc(w.name)}</option>`); wsel.value = w.id; } preview(); };
  const add = async list => {
    for (const f of list) {
      try { const parts = I.detect(await I.readFile(f), f.name); files.push(...parts); }
      catch (e) { files.push({ file: f.name, kind: 'error', label: 'Não consegui ler (' + e.message + ')', n: 0 }); }
    }
    preview();
  };
  box.querySelector('#sfile').onchange = e => add([...e.target.files]);
  const drop = box.querySelector('#sdrop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); };
  drop.ondragleave = () => drop.classList.remove('on');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('on'); add([...e.dataTransfer.files]); };

  let plan = null;
  async function preview() {
    const res = box.querySelector('#sres'); if (!files.length) { res.innerHTML = ''; return; }
    const w = store.wallets.find(x => x.id === wsel.value);
    res.innerHTML = '<p class="muted">Lendo…</p>';
    plan = await buildPlan(w, files);
    const unk = files.filter(f => f.kind === 'unknown');
    res.innerHTML = `<div class="sfiles">${files.map((f, i) => `<div><span>${C.esc(f.file)}</span><b class="${f.kind === 'unknown' || f.kind === 'error' ? 'down' : 'up'}">${C.esc(f.label)}${f.n ? ' · ' + f.n + ' linhas' : ''}</b>${f.kind === 'unknown' ? `<button class="btn sm" data-map="${i}">Escolher colunas</button>` : ''}</div>`).join('')}</div>
      ${plan.rows.length ? `<h3 style="margin:16px 0 6px;font-size:15px">Confira antes de salvar</h3>
      <div style="overflow-x:auto"><table class="table" id="splan"><tr><th><input type="checkbox" id="sall" checked aria-label="Marcar todos"></th><th>Ativo</th><th class="r hide-m">Qtd. hoje</th><th class="r">Qtd. nova</th><th class="r">Preço médio</th><th class="hide-m">Situação</th></tr>
      ${plan.rows.map((r, i) => `<tr><td><input type="checkbox" data-i="${i}" ${r.skip ? '' : 'checked'}></td><td><b>${C.esc(r.label)}</b> <span class="tag ${r.cls || ''} show-m">${r.status}</span><small class="muted" style="display:block">${C.esc(r.sub || '')}</small></td>
        <td class="r num muted hide-m">${r.before == null ? '—' : r.kind ? C.brl(r.before) : fmtQ(r.before)}</td><td class="r num">${r.kind ? C.brl(r.q) : fmtQ(r.q)}</td><td class="r num">${r.avg != null ? C.money(r.avg, r.ccy) : '<span class="dim">—</span>'}</td><td class="hide-m"><span class="tag ${r.cls || ''}">${r.status}</span></td></tr>`).join('')}</table></div>
      ${plan.notes.length ? `<ul class="snotes">${plan.notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px"><button class="btn pri" id="sapply">Salvar na carteira "${C.esc(w.name)}"</button></div>` : unk.length ? '' : '<p class="muted">Nenhuma posição encontrada nesses arquivos.</p>'}`;
    res.querySelectorAll('[data-map]').forEach(b => b.onclick = () => mapColumns(files[+b.dataset.map]));
    const all = res.querySelector('#sall'); if (all) all.onchange = () => res.querySelectorAll('#splan [data-i]').forEach(c => { c.checked = all.checked; });
    const ap = res.querySelector('#sapply'); if (ap) ap.onclick = () => {
      const pick = new Set([...res.querySelectorAll('#splan [data-i]:checked')].map(c => +c.dataset.i));
      const n = applyPlan(w, plan, pick); closeModal(); toast(`${n} posições atualizadas em "${w.name}"`);
    };
  }
  // unknown spreadsheet: the user tells which column is which
  function mapColumns(f) {
    const res = box.querySelector('#sres');
    const hi = f.rows.findIndex(r => r.filter(x => String(x).trim()).length >= 3); const head = f.rows[Math.max(0, hi)];
    const opt = ['<option value="">—</option>'].concat(head.map((h, i) => `<option value="${i}">${C.esc(String(h || 'Coluna ' + (i + 1)))}</option>`)).join('');
    res.insertAdjacentHTML('afterbegin', `<div class="card smap"><b>${C.esc(f.file)}</b>: diga qual coluna é qual<div class="row2" style="margin-top:8px">${I.GEN_FIELDS.map(([k, l]) => `<label>${l}<select data-f="${k}">${opt}</select></label>`).join('')}</div>
      <div style="overflow-x:auto;margin-top:8px"><table class="table">${f.rows.slice(Math.max(0, hi), Math.max(0, hi) + 4).map(r => `<tr>${r.map(x => `<td class="dim">${C.esc(String(x).slice(0, 24))}</td>`).join('')}</tr>`).join('')}</table></div>
      <button class="btn pri sm" id="smapok" style="margin-top:8px">Usar estas colunas</button></div>`);
    res.querySelector('#smapok').onclick = () => {
      const m = { hi: Math.max(0, hi) }; res.querySelectorAll('.smap [data-f]').forEach(s => { if (s.value !== '') m[s.dataset.f] = +s.value; });
      if (m.t == null || m.q == null || (m.p == null && m.v == null)) { alert('Escolha pelo menos ativo, quantidade e preço (ou valor total).'); return; }
      Object.assign(f, I.generic(f.rows, m), { file: f.file, label: 'Planilha (colunas escolhidas)' }); preview();
    };
  }
}
const fmtQ = q => (q % 1 ? C.n(q, 8).replace(/0+$/, '').replace(/,$/, '') : C.n(q, 0));

// Turn the parsed files plus what was imported before into the new state of each asset.
async function buildPlan(w, files) {
  const imp = w.imp || {};
  const has = k => files.some(f => f.kind === k);
  const usd = S.fx.USD || 5;
  // trades: stored + new (B3 Negociação wins over Movimentação liquidations, which describe the same purchases)
  let tx = imp.tx || [];
  const negNow = has('b3neg') || tx.some(t => t.src === 'b3neg');
  const incoming = [];
  files.forEach(f => {
    if (f.kind === 'b3neg' || f.kind === 'gen') f.trades.forEach(t => incoming.push(Object.assign({ src: f.kind }, t)));
    if (f.kind === 'b3mov') { if (!negNow) f.trades.forEach(t => incoming.push(Object.assign({ src: 'b3mov' }, t))); f.events.forEach(t => incoming.push(Object.assign({ src: 'b3mov' }, t))); }
  });
  if (has('b3neg')) tx = tx.filter(t => !(t.src === 'b3mov' && (t.side === 'C' || t.side === 'V')));
  // Binance trade history → crypto trades priced in BRL
  const bnTrades = files.filter(f => f.kind === 'bntrade').flatMap(f => f.trades);
  const needCg = new Set(bnTrades.map(t => t.cg));
  const bnRows = I.mergeRows(imp.bn || [], files.filter(f => f.kind === 'bntx').flatMap(f => f.bn));
  const bal = bnRows.length ? I.fromBinance(bnRows, usd) : [];
  bal.forEach(b => needCg.add(b.coin));
  const cgMap = {};
  for (const sym of needCg) {
    if (sym === 'BRL') continue;
    let id = I.cgFor(sym);
    if (!id) { try { const r = await C.searchCrypto(sym); const hit = r.find(c => c.t.toUpperCase() === sym); if (hit) id = hit.id; } catch (e) { } }
    if (id) cgMap[sym] = id;
  }
  bnTrades.forEach(t => {
    const ref = cgMap[t.cg]; if (!ref) return;
    const k = t.quote === 'BRL' ? 1 : ['USDT', 'FDUSD', 'USDC', 'BUSD', 'TUSD'].includes(t.quote) ? usd : null;
    incoming.push(k ? { src: 'bntrade', d: t.d, ref, t: t.cg, side: t.side, q: t.q, px: t.px * k } : { src: 'bntrade', d: t.d, ref, t: t.cg, side: t.side === 'C' ? 'A' : 'V', q: t.q, px: 0 });
  });
  tx = I.mergeTrades(tx, incoming);
  const state = I.fromTrades(tx);
  // B3 Posição: the quantities B3 holds today are the truth; trades supply the average price
  const posFiles = files.filter(f => f.kind === 'b3pos'), b3pos = {}, cnpjs = {};
  posFiles.forEach(f => f.pos.forEach(p => { b3pos[p.ref] = (b3pos[p.ref] || 0) + p.q; if (p.cnpj) cnpjs[p.ref] = p.cnpj; }));
  const rows = [], notes = [];
  const cur = ref => w.pos.find(p => p.ref === ref);
  const label = (ref, fallback) => { const a = C.asset(ref); return a ? (a.k === 'crypto' ? a.t : a.t) : fallback || ref.split(':')[1]; };
  const addRow = (ref, q, avg, src, fallback) => {
    const p = cur(ref), a = C.asset(ref), before = p ? p.qty : null;
    const ccy = a ? a.c : ref.endsWith('.SA') ? 'BRL' : ref.startsWith('cg:') ? 'BRL' : 'USD';
    let status, cls = '';
    if (q <= 1e-9) { if (!p) return; status = 'Zerada (vendida)'; cls = 'warn'; }
    else if (!p) { status = 'Nova'; cls = 'deal'; }
    else if (Math.abs(p.qty - q) < 1e-9 && (avg == null || Math.abs((p.avg || 0) - avg) < 0.005)) status = 'Igual';
    else status = 'Atualizada';
    if (!a && q > 0) { status += ' · sem cotação no site'; cls = 'warn'; }
    rows.push({ ref, cnpj: cnpjs[ref], q: Math.max(0, q), avg: avg != null ? avg : p ? p.avg : null, before, label: label(ref, fallback), sub: (a ? a.n + ' · ' : '') + src, status, cls, ccy, skip: status === 'Igual' });
  };
  const done = new Set();
  Object.values(state).forEach(s => {
    if (s.ref.startsWith('cg:') && bal.length) return;   // Binance balances decide crypto quantities
    let q = s.q;
    if (posFiles.length && s.ref.endsWith('.SA')) q = b3pos[s.ref] || 0;
    addRow(s.ref, q, s.avg, s.n + ' negócios' + (posFiles.length && s.ref.endsWith('.SA') ? ' · qtd. da Posição B3' : ''), s.t);
    done.add(s.ref);
  });
  Object.entries(b3pos).forEach(([ref, q]) => { if (!done.has(ref)) { addRow(ref, q, null, 'Posição B3 (sem preço médio: importe a Negociação)'); done.add(ref); } });
  bal.forEach(b => {
    if (b.coin === 'BRL') { rows.push({ kind: 'cash', name: 'Saldo em reais · Binance', amount: b.q, label: 'BRL na Binance', sub: 'saldo em reais', q: b.q, before: (w.pos.find(p => p.imp === 'bn:BRL') || {}).amount ?? null, avg: null, ccy: 'BRL', status: 'Caixa', skip: Math.abs(((w.pos.find(p => p.imp === 'bn:BRL') || {}).amount ?? -1) - b.q) < 0.005 }); return; }
    const ref = cgMap[b.coin]; if (!ref) { notes.push(`${C.esc(b.coin)}: moeda não encontrada na CoinGecko, ficou de fora (saldo ${fmtQ(b.q)}).`); return; }
    const tr = state[ref];
    addRow(ref, b.q, b.avg ?? (tr ? tr.avg : null), 'saldo Binance' + (b.avg == null && !(tr && tr.avg) ? ' · sem preço médio' : ''), b.coin);
  });
  files.filter(f => f.kind === 'b3rf').forEach(f => f.rf.forEach(r => {
    const p = w.pos.find(x => x.imp === 'b3rf:' + r.name);
    rows.push({ kind: 'rf', name: r.name, amount: r.v, cost: r.cost, label: r.name, sub: 'renda fixa · valor atualizado pela B3', q: r.v, before: p ? p.amount : null, avg: null, ccy: 'BRL', status: p ? (Math.abs(p.amount - r.v) < 0.005 ? 'Igual' : 'Atualizada') : 'Nova', cls: p ? '' : 'deal', fmtMoney: true, skip: !!p && Math.abs(p.amount - r.v) < 0.005 });
  }));
  rows.forEach(r => { if (r.fmtMoney || r.kind === 'cash') { r.q = r.amount; } });
  if (rows.some(r => /sem cotação/.test(r.status))) notes.push('Ativos "sem cotação" não estão na lista do site e vão aparecer com valor zero. Me diga quais são que eu incluo na atualização automática.');
  if (has('b3neg') && !posFiles.length) notes.push('Dica: importe também a <b>Posição</b> da B3 para conferir as quantidades (o extrato de Negociação da B3 só tem negócios a partir de 11/2019).');
  if (bnRows.length) notes.push('Binance: preço médio calculado com as compras em reais e em dólar-estável (USDT/USDC) encontradas no histórico. Moedas recebidas por depósito entram sem custo.');
  // dividends actually received (B3 Movimentação) go to the Proventos tab
  const incNew = files.filter(f => f.kind === 'b3mov').flatMap(f => f.income || []);
  const seenInc = {}, inc = (imp.inc || []).slice(), haveInc = {};
  inc.forEach(x => { haveInc[x.k] = 1; });
  incNew.forEach(x => { const b = x.d + '|' + x.ref + '|' + x.v.toFixed(2); seenInc[b] = (seenInc[b] || 0) + 1; const k = b + '#' + seenInc[b]; if (!haveInc[k]) { inc.push(Object.assign({ k }, x)); haveInc[k] = 1; } });
  if (incNew.length) notes.push(`${incNew.length} proventos recebidos encontrados na Movimentação: aparecem na aba Proventos como "Recebido (extrato B3)".`);
  return { rows, tx, bnRows, notes, inc };
}
function applyPlan(w, plan, pick) {
  let n = 0;
  plan.rows.forEach((r, i) => {
    if (!pick.has(i)) return;
    n++;
    if (r.kind === 'cash' || r.kind === 'rf') {
      const tag = r.kind === 'cash' ? 'bn:BRL' : 'b3rf:' + r.name;
      let p = w.pos.find(x => x.imp === tag);
      if (!p) { p = { id: C.uid(), type: 'cash', ccy: 'BRL', imp: tag }; w.pos.push(p); }
      Object.assign(p, { name: r.kind === 'rf' ? r.name + ' (B3 ' + new Date().toLocaleDateString('pt-BR') + ')' : r.name, amount: r.amount });
      if (r.kind === 'rf') { p.kind = 'rf'; if (r.cost) p.cost = r.cost; }
      return;
    }
    const p = w.pos.find(x => x.ref === r.ref);
    if (r.q <= 1e-9) { if (p) w.pos = w.pos.filter(x => x !== p); return; }
    if (p) { p.qty = +r.q.toFixed(8); if (r.avg != null) p.avg = +r.avg.toFixed(r.avg < 1 ? 8 : 4); if (r.cnpj) p.cnpj = r.cnpj; }
    else w.pos.push(Object.assign({ id: C.uid(), type: r.ref.startsWith('cg:') ? 'crypto' : 'mkt', ref: r.ref, qty: +r.q.toFixed(8), avg: r.avg != null ? +r.avg.toFixed(r.avg < 1 ? 8 : 4) : null }, r.cnpj ? { cnpj: r.cnpj } : {}));
  });
  w.imp = { tx: plan.tx, bn: plan.bnRows, inc: plan.inc, at: new Date().toISOString() };
  store.active = w.id;
  C.save(); C.fetchCrypto();
  return n;
}


// ---------------- account: username + password, encrypted on this device ----------------
const QSUG = ['Nome do seu primeiro cachorro?', 'Nome da sua primeira escola?', 'Cidade onde sua mãe nasceu?', 'Apelido de infância?', 'Primeiro carro da família?'];
function renderAcctBtn() {
  const b = $('#acct'); if (!b) return; const u = Auth.user();
  b.classList.toggle('on', !!u); b.title = u ? 'Conta: ' + u : 'Entrar ou criar conta';
  b.querySelector('span').textContent = u || 'Entrar';
}
const fld = (name, label, type = 'text', extra = '') => `<label class="fld"><span>${label}</span><input name="${name}" type="${type}" ${extra} required></label>`;
function acctHTML(mode) {
  const u = Auth.user();
  const err = '<p class="aerr" id="aerr" role="alert"></p>';
  const links = l => `<div class="alinks">${l.map(([m, t]) => `<button type="button" class="linkbtn" data-amode="${m}">${t}</button>`).join('')}</div>`;
  if (mode === 'menu' && u) return `<h2>Conta: ${C.esc(u)}</h2>
    <p class="dim">Suas carteiras ficam criptografadas neste aparelho com a sua senha. Sem a senha (ou a resposta de recuperação) ninguém abre, nem o site. A conta bloqueia sozinha depois de 30 min sem uso.</p>
    <div class="agrid">
      <button class="btn pri" data-aact="lock">Sair / bloquear</button>
      <button class="btn" data-aact="export">Levar para outro aparelho</button>
      <button class="btn" data-amode="pass">Trocar senha</button>
      <button class="btn" data-amode="rec">Trocar pergunta de recuperação</button>
      <button class="btn danger" data-amode="del">Apagar a conta deste aparelho</button>
    </div>
    <p class="dim small">"Levar para outro aparelho" baixa um arquivo que continua criptografado. No outro aparelho: Entrar → "Tenho o arquivo da conta", e depois a mesma senha.</p>`;
  if (mode === 'create') return `<h2>Criar conta</h2>
    <form data-aform="create" autocomplete="on">
      ${fld('u', 'Usuário (sem e-mail)', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" pattern="[a-zA-Z0-9._\\-]{3,32}"')}
      ${fld('p', 'Senha (mín. 8 caracteres)', 'password', 'autocomplete="new-password" minlength="8"')}
      ${fld('p2', 'Repita a senha', 'password', 'autocomplete="new-password" minlength="8"')}
      <label class="fld"><span>Pergunta de recuperação</span><input name="q" list="qsug" maxlength="120" placeholder="Ex.: Nome do seu primeiro cachorro?" required></label>
      <datalist id="qsug">${QSUG.map(q => `<option value="${q}">`).join('')}</datalist>
      ${fld('a', 'Resposta (só você sabe)', 'text', 'autocomplete="off" spellcheck="false"')}
      <label class="chk"><input type="checkbox" name="bring" ${store.wallets.some(w => w.pos.length) ? 'checked' : ''}> Levar para a conta as carteiras que já estão neste aparelho</label>
      <p class="warn">Importante: se esquecer a senha <b>e</b> a resposta, os dados não têm como ser recuperados. Por segurança, não existe "resetar pelo suporte".</p>
      ${err}<button class="btn pri wide">Criar conta</button>
    </form>${links([['login', 'Já tenho conta'], ['import', 'Tenho o arquivo da conta']])}`;
  if (mode === 'recover') return `<h2>Esqueci a senha</h2>
    <form data-aform="recover">
      ${fld('u', 'Usuário', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false"')}
      <p class="dim" id="rq">Digite o usuário para ver a sua pergunta.</p>
      ${fld('a', 'Resposta', 'text', 'autocomplete="off" spellcheck="false"')}
      ${fld('p', 'Nova senha', 'password', 'autocomplete="new-password" minlength="8"')}
      ${fld('p2', 'Repita a nova senha', 'password', 'autocomplete="new-password" minlength="8"')}
      ${err}<button class="btn pri wide">Trocar senha e entrar</button>
    </form>${links([['login', 'Voltar']])}`;
  if (mode === 'import') return `<h2>Trazer a conta de outro aparelho</h2>
    <p class="dim">No outro aparelho: Conta → "Levar para outro aparelho". Escolha aqui o arquivo baixado; depois entre com a mesma senha.</p>
    <label class="btn wide" style="justify-content:center">Escolher arquivo<input type="file" id="afile" accept=".json,.patrimo,application/json" hidden></label>
    ${err}${links([['login', 'Voltar']])}`;
  if (mode === 'pass') return `<h2>Trocar senha</h2>
    <form data-aform="pass">${fld('o', 'Senha atual', 'password', 'autocomplete="current-password"')}${fld('p', 'Nova senha', 'password', 'autocomplete="new-password" minlength="8"')}${fld('p2', 'Repita a nova senha', 'password', 'autocomplete="new-password" minlength="8"')}${err}<button class="btn pri wide">Salvar</button></form>${links([['menu', 'Voltar']])}`;
  if (mode === 'rec') return `<h2>Trocar pergunta de recuperação</h2>
    <form data-aform="rec">${fld('o', 'Senha atual', 'password', 'autocomplete="current-password"')}<label class="fld"><span>Nova pergunta</span><input name="q" list="qsug" maxlength="120" required></label><datalist id="qsug">${QSUG.map(q => `<option value="${q}">`).join('')}</datalist>${fld('a', 'Resposta', 'text', 'autocomplete="off" spellcheck="false"')}${err}<button class="btn pri wide">Salvar</button></form>${links([['menu', 'Voltar']])}`;
  if (mode === 'del') return `<h2>Apagar a conta deste aparelho</h2>
    <p class="dim">Remove a conta e as carteiras dela <b>deste aparelho</b>. Se você tiver o arquivo da conta ou ela estiver em outro aparelho, lá continua existindo.</p>
    <form data-aform="del">${fld('o', 'Senha para confirmar', 'password', 'autocomplete="current-password"')}${err}<button class="btn danger wide">Apagar daqui</button></form>${links([['menu', 'Voltar']])}`;
  return `<h2>Entrar</h2>
    <form data-aform="login">
      ${fld('u', 'Usuário', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false"')}
      ${fld('p', 'Senha', 'password', 'autocomplete="current-password"')}
      ${err}<button class="btn pri wide">Entrar</button>
    </form>${links([['create', 'Criar conta'], ['recover', 'Esqueci a senha'], ['import', 'Tenho o arquivo da conta']])}
    <p class="dim small">A conta fica neste aparelho e as carteiras são criptografadas com a sua senha. Sem conta, o Patrimo continua funcionando como antes.</p>`;
}
function openAccount(mode) {
  mode = mode || (Auth.user() ? 'menu' : 'login');
  const box = openModal(`<div class="acct">${acctHTML(mode)}</div>`, true);
  const say = m => { const e = $('#aerr', box); if (e) e.textContent = m || ''; };
  box.onclick = e => {
    const m = e.target.closest('[data-amode]'); if (m) { openAccount(m.dataset.amode); return; }
    const a = e.target.closest('[data-aact]'); if (!a) return;
    if (a.dataset.aact === 'lock') Auth.lock();
    if (a.dataset.aact === 'export') { const b = Auth.exportFile(); if (!b) return; const l = document.createElement('a'); l.href = URL.createObjectURL(b); l.download = 'patrimo-conta-' + Auth.user() + '.json'; l.click(); setTimeout(() => URL.revokeObjectURL(l.href), 5000); toast('Arquivo criptografado baixado'); }
  };
  const fu = $('#afile', box);
  if (fu) fu.onchange = async () => { const f = fu.files[0]; if (!f) return; if (f.size > 60e6) { say('Arquivo grande demais.'); return; } try { const u = await Auth.importFile(await f.text()); toast('Conta "' + u + '" trazida. Agora entre com a senha.'); openAccount('login'); const i = $('[name=u]', modal); if (i) i.value = u; } catch (err) { say(err.message); } };
  const ru = mode === 'recover' && $('[name=u]', box);
  if (ru) ru.onchange = () => { const q = Auth.question(ru.value); $('#rq', box).textContent = q ? 'Pergunta: ' + q : 'Usuário não encontrado neste aparelho.'; };
  const form = $('form', box); if (!form) return;
  form.onsubmit = async e => {
    e.preventDefault(); say('');
    const v = Object.fromEntries(new FormData(form).entries());
    if (v.p2 !== undefined && v.p !== v.p2) { say('As senhas não são iguais.'); return; }
    const btn = $('button.pri, button.danger', form); const old = btn.textContent; btn.disabled = true; btn.textContent = 'Verificando…';
    try {
      const k = form.dataset.aform;
      if (k === 'login') { await Auth.login(v.u, v.p); toast('Bem-vindo, ' + Auth.user()); closeModal(); }
      else if (k === 'create') { await Auth.create(v.u, v.p, v.q, v.a, !!v.bring); toast('Conta criada'); closeModal(); }
      else if (k === 'recover') { await Auth.recover(v.u, v.a, v.p); toast('Senha trocada'); closeModal(); }
      else if (k === 'pass') { await Auth.changePass(v.o, v.p); toast('Senha trocada'); openAccount('menu'); }
      else if (k === 'rec') { await Auth.changeRecovery(v.o, v.q, v.a); toast('Pergunta trocada'); openAccount('menu'); }
      else if (k === 'del') { if (!confirm('Apagar a conta "' + Auth.user() + '" e as carteiras dela deste aparelho?')) throw new Error(''); await Auth.removeHere(v.o); }
      renderAcctBtn(); setTab(tab);
    } catch (err) { say(err.message); btn.disabled = false; btn.textContent = old; }
  };
  setTimeout(() => $('input', box)?.focus(), 30);
}
$('#acct').onclick = () => openAccount();
renderAcctBtn();

// ---------------- boot ----------------
function openPending() {
  if (!pendingRef || !(S.market || pendingRef.startsWith('cg:'))) return;
  const r = pendingRef; pendingRef = null; openAsset(r);
}
C.onChange(() => {
  applyHide(); renderStatus(); renderTape(); openPending();
  if (tab === 'painel') updatePainel();
  else if (tab === 'mercado') updateMercado();
  else if (tab === 'oportunidades') updateOpps();
  else if (tab === 'carteiras') updateCarteiras();
  else if (tab === 'widgets') updateWidgetLabels();
  else if (tab === 'proventos') updateProventos();
  else if (tab === 'ir' && !document.activeElement.closest('#iry')) { /* recalculated on demand */ }
  else if (tab === 'ferramentas' && !document.activeElement.closest('#t-reb, #t-sim, #cmpq')) { renderRebalance(); renderAlerts(); }
  updateDetail();
  C.checkAlerts(alertFired);
});
setTab(tab);
if (pendingRef) history.replaceState(null, '', assetURL(pendingRef));
openPending();
applyHide();
C.fetchMarket().catch(e => { console.error(e); $('#status span').textContent = 'sem cotações'; });
C.fetchRates(); C.fetchFx(); C.fetchCrypto();
setInterval(() => C.fetchMarket().catch(() => { }), 120000);
setInterval(C.fetchFx, 30000);
setInterval(C.fetchCrypto, 75000);
// B3: wallet, watch list, tape and the open asset, straight from the exchange every minute while it trades
const b3Refs = () => [detailRef, 'mkt:^BVSP'].concat(C.allRefs(), recent()).filter(Boolean);
let b3First = true;
async function pollB3() {
  if (document.hidden || !S.market || !(b3First || C.b3Open())) return;
  b3First = false;
  const before = detailRef && C.asset(detailRef);
  await C.fetchB3(b3Refs());
  if (before && detailRange === '1D' && C.isB3(detailRef) && C.b3Open() && $('#dchart')) { const a = C.asset(detailRef); areaPush($('#dchart'), { time: Math.floor(Date.now() / 1000), value: C.inCcy(a.p, a.c, C.viewCcy(a)) }); }
}
setInterval(pollB3, 60000);
C.onChange(() => { if (b3First && S.market) pollB3(); });
setInterval(renderStatus, 30000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
