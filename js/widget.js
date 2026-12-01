// Compact live view used for the home-screen shortcut and the floating desktop window.
import * as C from './core.js';
import { spark } from './charts.js';

const { S, store } = C;
let hash = location.hash.slice(1);
try { if (hash) localStorage.setItem('patrimo:widgethash', hash); else hash = localStorage.getItem('patrimo:widgethash') || ''; } catch (e) { }
const P = new URLSearchParams(hash);
// only known item formats are accepted from the link: 'total', 'w:<wallet id>' or an asset reference
const ITEM = /^(total|w:[A-Za-z0-9_-]{1,24}|(mkt|cg):[A-Za-z0-9.^=\-_]{1,40})$/;
const items = (P.get('i') || 'total,mkt:USDBRL=X,cg:bitcoin,mkt:^BVSP').split(',').filter(x => ITEM.test(x)).slice(0, 12);
if (P.get('p')) {
  // positions embedded in the link are rebuilt field by field and never written back to this browser's storage
  try { store.wallets = C.sanitize({ wallets: JSON.parse(decodeURIComponent(escape(atob(P.get('p'))))) }).wallets; store.active = 'all'; } catch (e) { }
}
items.filter(x => !x.startsWith('w:') && x !== 'total' && !store.watch.includes(x)).forEach(x => store.watch.push(x));

const box = document.getElementById('w');
function render() {
  const out = [`<div class="wh"><a href="./#painel" target="_blank" rel="noopener"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c8f560" stroke-width="3"><path d="M3 17l6-6 4 4 8-8"/></svg>Patrimo</a><span>${S.marketAt ? 'atualizado ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : 'carregando…'}</span></div>`];
  for (const it of items) {
    if (it === 'total' || it.startsWith('w:')) {
      const ws = it === 'total' ? store.wallets : store.wallets.filter(w => 'w:' + w.id === it);
      if (!ws.length) continue;
      let value = 0, day = 0;
      ws.forEach(w => { const s = C.walletSummary(w); value += s.value; day += s.day; });
      const pct = value - day ? day / (value - day) * 100 : 0;
      out.push(`<div class="big"><small>${it === 'total' ? 'Patrimônio total' : C.esc(ws[0].name)}</small><div class="v num">${C.brl(value)}</div><span class="pill ${C.cls(day)} num">${C.brl(day)} · ${C.pct(pct)} hoje</span></div>`);
      continue;
    }
    const a = C.asset(it); if (!a) continue;
    const title = a.k === 'indice' || a.k === 'moeda' || a.k === 'commodity' ? a.n : a.t;
    out.push(`<a class="it" href="./#mercado" target="_blank" rel="noopener" style="color:inherit;text-decoration:none"><div><b>${C.esc(title)}</b><small>${C.esc(a.k === 'crypto' ? a.n : C.KIND[a.k])}</small></div>
      <div class="r"><b class="num">${C.money(a.p, a.c)}</b><small class="num ${C.cls(a.ch)}">${C.pct(a.ch)}</small></div>${spark(a.sp)}</a>`);
  }
  box.innerHTML = out.join('');
}
C.onChange(render);
C.fetchMarket().catch(() => { }); C.fetchRates(); C.fetchFx(); C.fetchCrypto();
setInterval(() => C.fetchMarket().catch(() => { }), 120000);
setInterval(C.fetchFx, 30000);
setInterval(C.fetchCrypto, 75000);
render();
