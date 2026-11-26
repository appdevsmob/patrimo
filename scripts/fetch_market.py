"""Builds the site's market data (run by GitHub Actions every ~15 minutes).

Writes into data/:
  market.json        quotes, 52-week range, sparkline and valuation metrics for every asset
  hist/<id>.json     2 years of daily closes + today's 5-minute prices, per asset (for charts)
  fundamentals.json  names, currency, P/L, P/VP, ROE... refreshed at most once a day (slow: one request per asset)
  rates.json         CDI, Selic and IPCA from the Banco Central do Brasil, refreshed with the fundamentals

Usage: python scripts/fetch_market.py [--out data] [--fundamentals] [--only N]
"""
import argparse, json, math, os, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import yfinance as yf

sys.path.insert(0, os.path.dirname(__file__))
from universe import universe

EQUITY = {'acao', 'fii', 'stock', 'eu'}
SUFFIX_CCY = {'.SA': 'BRL', '.DE': 'EUR', '.PA': 'EUR', '.AS': 'EUR', '.MC': 'EUR', '.MI': 'EUR',
              '.SW': 'CHF', '.CO': 'DKK', '.L': 'GBp'}


def fid(sym):
    return re.sub(r'[^A-Za-z0-9]', '_', sym)


def num(v, nd=4):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if math.isnan(v) or math.isinf(v):
        return None
    return round(v, nd)


def now_iso():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


# ---------------- fundamentals (once a day) ----------------
def one_info(row):
    sym, tk, kind, mkt, fixed = row
    for attempt in range(2):
        try:
            i = yf.Ticker(sym).info or {}
            price = i.get('currentPrice') or i.get('regularMarketPrice') or i.get('previousClose')
            pe, pb = num(i.get('trailingPE')), num(i.get('priceToBook'))
            graham = None
            if price and pe and pb and pe > 0 and pb > 0:
                graham = num(float(price) * math.sqrt(22.5 / (pe * pb)))
            return sym, {
                'name': fixed or i.get('longName') or i.get('shortName') or tk,
                'short': i.get('shortName'),
                'ccy': i.get('currency'),
                'sector': i.get('sector') or i.get('category'),
                'pe': pe, 'pb': pb, 'psnap': num(price),
                'graham': graham,
                'roe': num(i.get('returnOnEquity')),
                'mcap': num(i.get('marketCap'), 0),
                # analyst consensus (how US/EU investors usually read "fair value")
                'target': num(i.get('targetMeanPrice')),
                'nan': i.get('numberOfAnalystOpinions'),
                'rec': i.get('recommendationKey'),
            }
        except Exception as e:  # rate limits / delisted
            if attempt == 0:
                time.sleep(2)
            else:
                return sym, {'name': fixed or tk, 'error': str(e)[:80]}


def bcb(series, start=None):
    url = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.%d/dados' % series
    url += '?formato=json&dataInicial=%s' % start if start else '/ultimos/1?formato=json'
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=60) as r:
        rows = json.load(r)
    out = []
    for x in rows:
        d, m, y = x['data'].split('/')
        out.append(['%s-%s-%s' % (y, m, d), float(x['valor'])])
    return out


def rates():
    cdi = bcb(12, '01/01/2017')       # CDI, % per business day
    ipca = bcb(433, '01/01/2017')     # IPCA, % per month
    selic = bcb(432)                  # Selic target, % per year
    ipca12 = bcb(13522)               # IPCA accumulated 12 months
    last = cdi[-1][1]
    return {'updated': now_iso(), 'cdi_daily': cdi, 'ipca_monthly': ipca,
            'cdi_year': round(((1 + last / 100) ** 252 - 1) * 100, 2),
            'selic': selic[-1][1], 'ipca_12m': ipca12[-1][1]}


def refresh_fundamentals(rows, out):
    t = time.time()
    with ThreadPoolExecutor(8) as ex:
        res = dict(ex.map(one_info, rows))
    # a rate-limited request must not wipe yesterday's good data
    try:
        old = json.load(open(os.path.join(out, 'fundamentals.json'), encoding='utf-8'))['assets']
        for sym, v in res.items():
            if v.get('error') and sym in old and not old[sym].get('error'):
                res[sym] = old[sym]
    except Exception:
        pass
    json.dump({'updated': now_iso(), 'assets': res}, open(os.path.join(out, 'fundamentals.json'), 'w', encoding='utf-8'),
              ensure_ascii=False, separators=(',', ':'))
    print('fundamentals: %d assets in %.0fs' % (len(res), time.time() - t))
    try:
        json.dump(rates(), open(os.path.join(out, 'rates.json'), 'w', encoding='utf-8'), separators=(',', ':'))
        print('rates: ok')
    except Exception as e:
        print('rates failed:', e)


def stale(path, hours):
    try:
        upd = json.load(open(path, encoding='utf-8'))['updated']
        return datetime.now(timezone.utc) - datetime.strptime(upd, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc) > timedelta(hours=hours)
    except Exception:
        return True


# ---------------- quotes (every run) ----------------
def frames(syms, **kw):
    d = yf.download(syms, group_by='ticker', auto_adjust=False, threads=True, progress=False, **kw)
    out = {}
    for s in syms:
        try:
            df = d[s] if len(syms) > 1 else d
            df = df.dropna(subset=['Close'])
            if len(df):
                out[s] = df
        except Exception:
            pass
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='data')
    ap.add_argument('--fundamentals', action='store_true')
    ap.add_argument('--only', type=int, default=0, help='test with the first N assets')
    a = ap.parse_args()
    rows = universe()
    if a.only:
        rows = rows[:a.only] + [r for r in rows if r[2] == 'moeda']
    os.makedirs(os.path.join(a.out, 'hist'), exist_ok=True)

    fpath = os.path.join(a.out, 'fundamentals.json')
    if a.fundamentals or stale(fpath, 20) or stale(os.path.join(a.out, 'rates.json'), 20):
        refresh_fundamentals(rows, a.out)
    fund = {}
    try:
        fund = json.load(open(fpath, encoding='utf-8'))['assets']
    except Exception:
        pass

    syms = [r[0] for r in rows]
    t = time.time()
    daily = frames(syms, period='2y', interval='1d', actions=True)
    if len(daily) < len(syms) * 0.8:  # Yahoo sometimes throttles a burst: retry once
        time.sleep(20)
        again = frames([s for s in syms if s not in daily], period='2y', interval='1d', actions=True)
        daily.update(again)
    intra = frames(syms, period='1d', interval='5m')
    print('quotes: %d/%d daily, %d intraday in %.0fs' % (len(daily), len(syms), len(intra), time.time() - t))

    # BRL per unit of each currency
    fx = {'BRL': 1.0}
    for code in ['USD', 'EUR', 'GBP', 'CHF', 'JPY']:
        df = daily.get(code + 'BRL=X')
        if df is not None:
            fx[code] = num(df['Close'].iloc[-1], 5)
    if 'EUR' in fx:
        fx['DKK'] = num(fx['EUR'] / 7.46, 5)  # the krone is pegged to the euro

    assets, cutoff = [], None
    for sym, tk, kind, mkt, fixed in rows:
        df = daily.get(sym)
        if df is None or len(df) < 2:
            continue
        f = fund.get(sym, {})
        ccy = f.get('ccy') or next((c for suf, c in SUFFIX_CCY.items() if sym.endswith(suf)), 'USD')
        if kind in ('indice',):
            ccy = 'PTS'
        elif kind == 'moeda':
            ccy = 'BRL'
        scale = 0.01 if ccy == 'GBp' else 1.0
        if ccy == 'GBp':
            ccy = 'GBP'
        close = df['Close'] * scale
        p, pc = float(close.iloc[-1]), float(close.iloc[-2])
        idf = intra.get(sym)
        if idf is not None and len(idf):
            ip = float(idf['Close'].iloc[-1]) * scale
            # the intraday feed is fresher than the daily bar while the market is open
            if idf.index[-1].date() > df.index[-1].date():
                pc, p = p, ip
            else:
                p = ip
        last_year = df[df.index >= df.index[-1] - timedelta(days=365)]
        h52 = float(last_year['High'].max()) * scale
        l52 = float(last_year['Low'].min()) * scale
        div12 = float(last_year['Dividends'].sum()) * scale if 'Dividends' in last_year else 0.0

        item = {'id': sym, 't': tk, 'k': kind, 'm': mkt, 'c': ccy,
                'n': fixed or f.get('name') or tk,
                'p': num(p), 'pc': num(pc), 'ch': num((p / pc - 1) * 100, 2) if pc else None,
                'h52': num(h52), 'l52': num(l52),
                'sp': [num(x, 3) for x in close.iloc[-30:].tolist()],
                'v': num(df['Volume'].iloc[-1], 0) if 'Volume' in df else None}
        if f.get('sector'):
            item['sec'] = f['sector']
        item['off'] = num((p / h52 - 1) * 100, 1) if h52 else None
        if kind in EQUITY:
            ratio = p / (f['psnap'] * scale) if f.get('psnap') else None
            if f.get('pe') and ratio:
                item['pl'] = num(f['pe'] * ratio, 2)
            if f.get('pb') and ratio:
                item['pvp'] = num(f['pb'] * ratio, 2)
            if f.get('roe') is not None:
                item['roe'] = num(f['roe'] * 100, 1)
            if f.get('mcap') and ratio:
                item['mc'] = num(f['mcap'] * ratio, 0)
            if f.get('target') and f.get('nan'):
                item['tg'] = num(f['target'] * scale, 2)
                item['tgUp'] = num((item['tg'] / p - 1) * 100, 1)
                item['na'] = int(f['nan'])
                if f.get('rec') and f['rec'] != 'none':
                    item['rec'] = f['rec']
            if f.get('graham'):
                item['gr'] = num(f['graham'] * scale, 2)
                item['grUp'] = num((item['gr'] / p - 1) * 100, 1)
        if div12 > 0 and 'Dividends' in last_year:
            ev = last_year[last_year['Dividends'] > 0]['Dividends'] * scale
            item['dv'] = [[d.strftime('%Y-%m-%d'), num(v, 4)] for d, v in ev.items()]
            if div12 > 0:
                item['dy'] = num(div12 / p * 100, 2)
                item['div'] = num(div12, 4)
                if kind in ('acao', 'fii'):
                    item['bz'] = num(div12 / 0.06, 2)
                    item['bzUp'] = num((item['bz'] / p - 1) * 100, 1)
        assets.append(item)

        hist = {'d': [d.strftime('%Y-%m-%d') for d in df.index], 'c': [num(x, 4) for x in close.tolist()]}
        if idf is not None and len(idf):
            hist['i'] = [[int(ts.timestamp()), num(float(v) * scale, 4)] for ts, v in zip(idf.index, idf['Close'].tolist())]
        json.dump(hist, open(os.path.join(a.out, 'hist', fid(sym) + '.json'), 'w'), separators=(',', ':'))

    score(assets)
    json.dump({'updated': now_iso(), 'fx': fx, 'assets': assets},
              open(os.path.join(a.out, 'market.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print('market.json: %d assets' % len(assets))
    if len(assets) < len(rows) * 0.5:
        # fail the run so GitHub Pages keeps serving the previous (complete) data
        sys.exit('too few quotes (%d/%d), not publishing' % (len(assets), len(rows)))


def score(assets):
    """Discount score 0-100 per asset class: average percentile of cheapness signals.
    Stocks: Graham upside, low P/VP, low P/L, distance below the 52-week high. FIIs: low P/VP, high DY, distance below high."""
    signals = {
        'acao': [('grUp', 1), ('pvp', -1), ('pl', -1), ('off', -1), ('dy', 1)],
        'stock': [('grUp', 1), ('pvp', -1), ('pl', -1), ('off', -1)],
        'eu': [('grUp', 1), ('pvp', -1), ('pl', -1), ('off', -1)],
        'fii': [('pvp', -1), ('dy', 1), ('off', -1)],
        'etf': [('off', -1)], 'etf_us': [('off', -1)], 'etf_eu': [('off', -1)],
    }
    for kind, sig in signals.items():
        group = [x for x in assets if x['k'] == kind]
        ranks = {id(x): [] for x in group}
        for key, sign in sig:
            def bad(x):  # losses (no P/L), negative equity or an implausible P/VP count as the worst value
                v = x.get(key)
                return key in ('pl', 'pvp') and (v is None or v <= 0 or (key == 'pvp' and v < 0.15))
            vals = [x for x in group if x.get(key) is not None and not bad(x)]
            vals.sort(key=lambda x: x[key] * sign)
            n = len(vals)
            for i, x in enumerate(vals):
                ranks[id(x)].append(i / (n - 1) if n > 1 else 0.5)
            if key in ('pl', 'pvp') and kind != 'fii':
                for x in group:
                    if bad(x):
                        ranks[id(x)].append(0.0)
        for x in group:
            r = ranks[id(x)]
            if len(r) >= max(1, len(sig) // 2):
                x['sc'] = round(sum(r) / len(r) * 100)


if __name__ == '__main__':
    main()
