// Imposto de Renda (IRPF) helper: builds, from the user's own wallets and imported trades, what goes in
// Bens e Direitos, Rendimentos isentos / exclusivos and the monthly stock-market gains (renda variável).
// It is a checking aid, not tax advice: the codes follow the 2026 guides and must be confirmed in the Receita program.
import * as C from './core.js';
import * as I from './importer.js';
const { S } = C;

// [grupo, código, descrição]
const CODE = {
  acao: ['03', '01', 'Ações (inclusive as listadas em bolsa)'],
  fii: ['07', '03', 'Fundo de Investimento Imobiliário (FII)'],
  etf: ['07', '09', 'Demais fundos (ETF)'],
  bdr: ['04', '04', 'Ativos negociados em bolsa no Brasil (BDR)'],
  stock: ['03', '01', 'Ações · bem no exterior (Estados Unidos)'],
  eu: ['03', '01', 'Ações · bem no exterior (Europa)'],
  etf_us: ['07', '09', 'ETF · bem no exterior (Estados Unidos)'],
  etf_eu: ['07', '09', 'ETF · bem no exterior (Europa)'],
  btc: ['08', '01', 'Criptoativo Bitcoin (BTC)'],
  stable: ['08', '03', 'Criptoativo stablecoin'],
  crypto: ['08', '02', 'Outras criptomoedas (altcoins)'],
  rf: ['04', '02', 'Títulos públicos e privados sujeitos à tributação (Tesouro, CDB, LC…)'],
  rfi: ['04', '03', 'Títulos isentos (LCI, LCA, CRI, CRA)'],
  cash: ['06', '01', 'Depósito em conta / dinheiro']
};
const STABLES = new Set(['usdt', 'usdc', 'fdusd', 'dai', 'busd', 'tusd']);
const UNIT = { fii: ['cota', 'cotas'], etf: ['cota', 'cotas'], etf_us: ['cota', 'cotas'], etf_eu: ['cota', 'cotas'], bdr: ['BDR', 'BDRs'] };
const unit = (k, q) => (UNIT[k] || ['ação', 'ações'])[q === 1 ? 0 : 1];
const qf = q => (q % 1 ? C.n(q, 8).replace(/0+$/, '').replace(/,$/, '') : C.n(q, 0));
const kindOf = ref => { const a = C.asset(ref); if (a) return a.k; if (ref.startsWith('cg:')) return 'crypto'; return ref.endsWith('.SA') ? (/\d{2}$/.test(ref.slice(4, -3)) && /11$/.test(ref.slice(4, -3)) ? 'fii' : 'acao') : 'stock'; };
const isForeign = k => k === 'stock' || k === 'eu' || k === 'etf_us' || k === 'etf_eu';

// quantity, average price (asset currency) and cost in BRL (each purchase at that day's exchange rate) up to a date
function holding(tx, end, ccy, fx) {
  let q = 0, avg = 0, brl = 0;
  tx.filter(t => t.d <= end).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.side === 'C' ? -1 : 1)).forEach(t => {
    const r = C.rateOn(fx, ccy, t.d) || 1;
    if (t.side === 'C') { avg = (avg * q + t.q * t.px) / (q + t.q); brl += t.q * t.px * r; q += t.q; }
    else if (t.side === 'V') { const f = q > 0 ? Math.min(1, t.q / q) : 0; brl *= 1 - f; q = Math.max(0, q - t.q); if (q < 1e-9) { q = 0; avg = 0; brl = 0; } }
    else if (t.side === 'A') q += t.q;
    else if (t.side === 'B') { if (q > 0) { avg = avg * q / (q + t.q); q += t.q; } }
    else if (t.side === 'G') { if (q > 0 && t.q < q) { avg = avg * q / t.q; q = t.q; } }
  });
  return { q, avg, brl };
}

export async function report(wallets, year) {
  const end = year + '-12-31', prevEnd = (year - 1) + '-12-31';
  const usdFx = await C.fxDaily('USD'), eurFx = await C.fxDaily('EUR');
  const fxFor = c => (c === 'USD' ? usdFx : c === 'EUR' ? eurFx : null);
  const bens = [], incomes = {}, sales = [], notes = new Set();
  for (const w of wallets) {
    const tx = (w.imp && w.imp.tx) || [];
    const refs = new Set(w.pos.filter(p => p.ref).map(p => p.ref).concat(tx.filter(t => t.ref).map(t => t.ref)));
    for (const ref of refs) {
      const a = C.asset(ref), k = kindOf(ref), ccy = a ? a.c : ref.startsWith('cg:') ? 'BRL' : ref.endsWith('.SA') ? 'BRL' : 'USD';
      const p = w.pos.find(x => x.ref === ref), my = tx.filter(t => t.ref === ref);
      let cur, prev, exact = my.length > 0;
      if (exact) { cur = holding(my, end, ccy, fxFor(ccy)); prev = holding(my, prevEnd, ccy, fxFor(ccy)); }
      else if (p) { const r = C.rateOn(fxFor(ccy), ccy, end) || 1; cur = { q: p.qty, avg: p.avg || 0, brl: (p.avg || 0) * p.qty * r }; prev = null; }
      else continue;
      if (!cur.q && !(prev && prev.q)) continue;
      if (k === 'crypto') continue;   // crypto handled below (balances may come from Binance)
      const code = CODE[k] || CODE.acao, tk = a ? a.t : ref.split(':')[1].replace('.SA', '');
      const name = a ? a.n : tk;
      const disc = cur.q
        ? `${qf(cur.q)} ${unit(k, cur.q)} de ${name} (${tk})${p && p.cnpj ? ', CNPJ ' + p.cnpj : ''}. Custo médio de ${C.money(cur.avg, ccy)} por ${k === 'fii' || k.startsWith('etf') ? 'cota' : 'unidade'}${ccy !== 'BRL' ? `, total de ${C.money(cur.avg * cur.q, ccy)} convertido pela cotação do dólar na data de cada compra` : ''}. Custódia: [sua corretora].`
        : `${name} (${tk}): posição vendida em ${year}.`;
      bens.push({ k, code, tk, name, cnpj: p && p.cnpj, prev: prev ? prev.brl : null, cur: cur.brl, disc, exact, foreign: isForeign(k), wallet: w.name });
      if (!exact) notes.add('Alguns ativos não têm histórico de negócios importado: o valor usa a quantidade e o preço médio de hoje, e a situação no ano anterior fica em branco. Importe a Negociação da B3 para o cálculo exato.');
      if (isForeign(k)) notes.add('Ativos no exterior (ex.: conta internacional do Inter): pela Lei 14.754/2023, ganhos e dividendos são apurados uma vez por ano na declaração, com alíquota de 15%. O custo é convertido em reais pela cotação do dólar do dia de cada compra (aqui usamos o fechamento do dia como aproximação da PTAX).');
    }
    // crypto: Binance balances if imported, else positions
    const bnAt = endDay => (w.imp && w.imp.bn && w.imp.bn.length ? I.fromBinance(w.imp.bn.filter(r => r[0].slice(0, 10) <= endDay), S.fx.USD || 5) : null);
    const bnCur = bnAt(end), bnPrev = bnAt(prevEnd);
    const coins = bnCur ? bnCur.map(b => ({ sym: b.coin, q: b.q, avg: b.avg, prev: (bnPrev || []).find(x => x.coin === b.coin) })) : [];
    w.pos.filter(p => p.type === 'crypto' && !(bnCur && coins.some(c => I.cgFor(c.sym) === p.ref))).forEach(p => { const a = C.asset(p.ref); coins.push({ sym: a ? a.t : p.ref.slice(3), q: p.qty, avg: p.avg, prev: null, ref: p.ref }); });
    coins.forEach(c => {
      if (c.sym === 'BRL') return;
      const id = (c.ref || I.cgFor(c.sym) || '').slice(3), sym = c.sym.toLowerCase();
      const code = id === 'bitcoin' ? CODE.btc : STABLES.has(sym) ? CODE.stable : CODE.crypto;
      const brl = (c.avg || 0) * c.q, pbrl = c.prev ? (c.prev.avg || 0) * c.prev.q : null;
      bens.push({ k: 'crypto', code, tk: c.sym.toUpperCase(), name: c.sym.toUpperCase(), prev: pbrl, cur: brl, disc: `${qf(c.q)} ${c.sym.toUpperCase()}, custodiados na [exchange/carteira]. Custo médio de ${c.avg ? C.brl(c.avg) : '[informe]'} por unidade.`, exact: !!bnCur, wallet: w.name });
    });
    if (coins.length) notes.add('Criptomoedas: declare pelo custo de aquisição em reais. Exchanges no exterior seguem a Lei 14.754/2023 (15% ao ano sobre o ganho); em exchanges brasileiras, vendas de até R$ 35 mil por mês são isentas.');
    // fixed income and cash
    w.pos.filter(p => p.type === 'rf' || p.type === 'cash').forEach(p => {
      const isRf = p.type === 'rf' || p.kind === 'rf';
      const isento = /\b(LCI|LCA|CRI|CRA|LCD)\b/i.test(p.name || '');
      const code = isRf ? (isento ? CODE.rfi : CODE.rf) : CODE.cash;
      let cur, prev = null;
      if (p.type === 'rf') { cur = p.rf.start <= end ? C.rfValue(p.rf, end).value : 0; prev = p.rf.start <= prevEnd ? C.rfValue(p.rf, prevEnd).value : 0; }
      else cur = C.toBRL(p.amount, p.ccy || 'BRL') || 0;
      if (!cur && !prev) return;
      bens.push({ k: isRf ? 'rf' : 'cash', code, tk: '', name: p.name, prev, cur, disc: `${p.name}${isRf && p.type === 'rf' ? ` · aplicado ${C.brl(p.rf.amount)} em ${new Date(p.rf.start + 'T12:00:00Z').toLocaleDateString('pt-BR')}` : ''}. Instituição: [banco/corretora, CNPJ].`, exact: false, wallet: w.name });
      if (isRf) notes.add('Renda fixa: use o valor do informe de rendimentos do banco/corretora; o valor aqui é uma estimativa bruta.');
    });
    // incomes actually received (B3 Movimentação)
    ((w.imp && w.imp.inc) || []).filter(x => x.d.startsWith(year + '-')).forEach(x => {
      const k = kindOf(x.ref), ty = x.ty || (k === 'fii' ? 'rend' : 'div');
      const key = ty + '|' + x.ref; const a = C.asset(x.ref), p = w.pos.find(q => q.ref === x.ref);
      const o = incomes[key] || (incomes[key] = { ty, ref: x.ref, tk: a ? a.t : x.ref.split(':')[1].replace('.SA', ''), name: a ? a.n : '', cnpj: p && p.cnpj, v: 0 });
      o.v += x.v;
    });
    // sales (for monthly stock-market gains)
    const byRef = {}; tx.forEach(t => { if (t.ref) (byRef[t.ref] = byRef[t.ref] || []).push(t); });
    for (const [ref, list] of Object.entries(byRef)) {
      const k = kindOf(ref); if (k === 'crypto') continue;
      const a = C.asset(ref), ccy = a ? a.c : ref.endsWith('.SA') ? 'BRL' : 'USD', fx = fxFor(ccy);
      let q = 0, avg = 0, brl = 0;
      list.slice().sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : x.side === 'C' ? -1 : 1)).forEach(t => {
        const r = C.rateOn(fx, ccy, t.d) || 1;
        if (t.side === 'C') { avg = (avg * q + t.q * t.px) / (q + t.q); brl += t.q * t.px * r; q += t.q; }
        else if (t.side === 'V') {
          const sq = Math.min(t.q, q || t.q), costBRL = q > 0 ? brl * sq / q : 0;
          sales.push({ d: t.d, ref, k, tk: a ? a.t : ref.split(':')[1].replace('.SA', ''), q: t.q, valor: t.q * t.px * r, lucro: t.q * t.px * r - costBRL, foreign: isForeign(k) });
          brl -= costBRL; q = Math.max(0, q - t.q); if (q < 1e-9) { q = 0; avg = 0; brl = 0; }
        }
        else if (t.side === 'B' && q > 0) { avg = avg * q / (q + t.q); q += t.q; }
        else if (t.side === 'G' && q > 0 && t.q < q) { avg = avg * q / t.q; q = t.q; }
        else if (t.side === 'A') q += t.q;
      });
    }
  }
  // monthly results for Brazilian stock-market assets, with loss carry-forward from earlier months/years
  const months = [];
  let lossComum = 0, lossFii = 0;
  const allMonths = [...new Set(sales.filter(x => !x.foreign).map(x => x.d.slice(0, 7)))].sort();
  for (const m of allMonths) {
    const ms = sales.filter(x => !x.foreign && x.d.startsWith(m));
    const sum = (f, key) => ms.filter(f).reduce((t, x) => t + x[key], 0);
    const vAcoes = sum(x => x.k === 'acao', 'valor'), lAcoes = sum(x => x.k === 'acao', 'lucro');
    const lOutros = sum(x => x.k === 'etf' || x.k === 'bdr', 'lucro'), lFii = sum(x => x.k === 'fii', 'lucro');
    const isento = vAcoes <= 20000 && lAcoes > 0;
    let baseComum = (isento ? 0 : lAcoes) + lOutros;
    if (baseComum > 0) { const use = Math.min(baseComum, lossComum); baseComum -= use; lossComum -= use; } else { lossComum += -baseComum; baseComum = 0; }
    let baseFii = lFii;
    if (baseFii > 0) { const use = Math.min(baseFii, lossFii); baseFii -= use; lossFii -= use; } else { lossFii += -baseFii; baseFii = 0; }
    const imposto = baseComum * 0.15 + baseFii * 0.2;
    if (m.startsWith(year + '-')) months.push({ m, vAcoes, lAcoes, isento, lOutros, lFii, imposto, lossComum, lossFii });
  }
  const ext = sales.filter(x => x.foreign && x.d.startsWith(year + '-'));
  const extGain = ext.reduce((t, x) => t + x.lucro, 0);
  if (months.some(m => m.imposto > 0)) notes.add('Imposto mensal de renda variável: DARF código 6015, com vencimento no último dia útil do mês seguinte à venda. Valores abaixo de R$ 10,00 somam no mês seguinte. Day trade (20%) não está considerado.');
  return { bens, incomes: Object.values(incomes).sort((a, b) => b.v - a.v), months, ext, extGain, notes: [...notes] };
}
