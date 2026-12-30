import 'dotenv/config';
import express from 'express';
import http from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import { CTrader, T } from './ctrader';

for (const k of ['CLIENT_ID', 'CLIENT_SECRET', 'ACCESS_TOKEN', 'ACCOUNT_ID'])
  if (!process.env['CTRADER_' + k]) throw new Error('Missing CTRADER_' + k);

type Bar = { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
type Sym = { id: number; digits: number };
type Live = { symbol: string; resolution: string; clients: Set<WebSocket>; bar?: Bar };

const NAMES = ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'US30'];
// [cTrader period, bar length ms, max request window ms]
const RES: Record<string, [number, number, number]> = {
  '1': [1, 6e4, 302400000], '5': [5, 3e5, 302400000], '15': [7, 9e5, 21168000000], '30': [8, 18e5, 21168000000],
  '60': [9, 36e5, 21168000000], '240': [10, 144e5, 31622400000], D: [12, 864e5, 31622400000], W: [13, 6048e5, 158112000000],
};

const ct = new CTrader();
const symbols = new Map<string, Sym>();
const live = new Map<string, Live>();

/* One queue keeps historical requests under cTrader's 5 per second */
let queue: Promise<unknown> = Promise.resolve();
function throttled<R>(fn: () => Promise<R>): Promise<R> {
  const run = queue.then(fn);
  queue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, 250)));
  return run;
}

const cache = new Map<string, { at: number; data: Promise<Bar[]> }>();
function trendbars(name: string, res: string, from: number, to: number): Promise<Bar[]> {
  const key = [name, res, from, to].join('|');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10000) return hit.data;
  const s = symbols.get(name)!;
  // Raw cTrader prices are always scaled by 100000, whatever the symbol digits
  const px = (v: number) => Number((v / 100000).toFixed(s.digits));
  const data = throttled(async () => {
    const r = await ct.send(T.TRENDBARS, { ctidTraderAccountId: ct.account, symbolId: s.id, period: RES[res][0], fromTimestamp: from, toTimestamp: to });
    return (r.trendbar ?? []).map((b: any): Bar => {
      const low = Number(b.low);
      return {
        timestamp: Number(b.utcTimestampInMinutes) * 60000,
        open: px(low + Number(b.deltaOpen ?? 0)), high: px(low + Number(b.deltaHigh ?? 0)),
        low: px(low), close: px(low + Number(b.deltaClose ?? 0)), volume: Number(b.volume),
      };
    }).sort((a: Bar, b: Bar) => a.timestamp - b.timestamp);
  });
  data.catch(() => cache.delete(key));
  cache.set(key, { at: Date.now(), data });
  return data;
}
setInterval(() => cache.forEach((v, k) => Date.now() - v.at > 15000 && cache.delete(k)), 15000);

/* Walk backwards in windows so weekends and long ranges still return bars */
async function history(name: string, res: string, from: number, to: number, count: number) {
  const span = RES[res][2];
  let bars: Bar[] = [];
  let end = to;
  for (let i = 0; i < 6 && end > from && bars.length < count; i++) {
    const start = Math.max(from, end - span);
    bars = (await trendbars(name, res, start, end)).filter((b) => !bars.length || b.timestamp < bars[0].timestamp).concat(bars);
    end = start;
  }
  return bars.slice(-count);
}

const spot = (type: number, name: string) =>
  ct.send(type, { ctidTraderAccountId: ct.account, symbolId: [symbols.get(name)!.id], ...(type === T.SUB ? { subscribeToSpotTimestamp: true } : {}) });
const watched = (name: string) => [...live.values()].some((l) => l.symbol === name);

/* Anchor the forming candle to cTrader's own bar so 4H, D and W line up */
async function seed(l: Live) {
  const now = Math.floor(Date.now() / 10000) * 10000 + 10000;
  const last = (await history(l.symbol, l.resolution, now - 30 * 864e5 - RES[l.resolution][1], now, 1))[0];
  if (!last || (l.bar && last.timestamp < l.bar.timestamp)) return;
  l.bar = l.bar?.timestamp === last.timestamp
    ? { ...last, high: Math.max(last.high, l.bar.high), low: Math.min(last.low, l.bar.low), close: l.bar.close, volume: Math.max(last.volume, l.bar.volume) }
    : { ...last };
}
setInterval(() => ct.ready && live.forEach((l) => seed(l).catch(() => {})), 60000);

ct.onReady = async () => {
  const id = { ctidTraderAccountId: ct.account };
  const list = (await ct.send(T.SYMBOLS, id)).symbol as any[];
  const found = NAMES.map((n) => ({ n, s: list.find((x) => x.symbolName === (process.env['SYMBOL_' + n] || n)) })).filter((x) => x.s);
  const full = (await ct.send(T.SYMBOL_BY_ID, { ...id, symbolId: found.map((x) => Number(x.s.symbolId)) })).symbol as any[];
  symbols.clear();
  for (const { n, s } of found) symbols.set(n, { id: Number(s.symbolId), digits: full.find((f) => Number(f.symbolId) === Number(s.symbolId)).digits });
  const missing = NAMES.filter((n) => !symbols.has(n));
  if (missing.length) console.warn('Symbols not found:', missing.join(', '));
  for (const name of symbols.keys()) if (watched(name)) await spot(T.SUB, name);
};

ct.onSpot = (p) => {
  if (p.bid === undefined || !p.timestamp) return;
  live.forEach((l) => {
    const s = symbols.get(l.symbol);
    if (!s || s.id !== Number(p.symbolId) || !l.bar) return;
    const bid = Number((Number(p.bid) / 100000).toFixed(s.digits));
    const dur = RES[l.resolution][1];
    const steps = Math.floor((Number(p.timestamp) - l.bar.timestamp) / dur);
    if (steps < 0) return;
    l.bar = steps > 0
      ? { timestamp: l.bar.timestamp + steps * dur, open: bid, high: bid, low: bid, close: bid, volume: 1 }
      : { ...l.bar, high: Math.max(l.bar.high, bid), low: Math.min(l.bar.low, bid), close: bid, volume: l.bar.volume + 1 };
    const msg = JSON.stringify({ type: 'bar', symbol: l.symbol, resolution: l.resolution, bar: l.bar });
    l.clients.forEach((c) => c.readyState === WebSocket.OPEN && c.bufferedAmount < 1e6 && c.send(msg));
  });
};

const origins = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const allowed = (o?: string) => !origins.length || (!!o && origins.includes(o));
const app = express();
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && allowed(o)) res.setHeader('Access-Control-Allow-Origin', o);
  next();
});
app.get('/health', (_q, res) => { res.json({ ready: ct.ready }); });
app.get('/api/symbols', (_q, res) => { res.json([...symbols].map(([name, s]) => ({ name, digits: s.digits }))); });
// from/to are Unix seconds; bar timestamps are milliseconds
app.get('/api/history', async (req, res) => {
  const name = String(req.query.symbol), r = String(req.query.resolution);
  const to = req.query.to ? Number(req.query.to) * 1000 : Math.ceil(Date.now() / 10000) * 10000;
  const from = Number(req.query.from || 0) * 1000;
  const count = Math.min(Number(req.query.countback) || (from ? 5000 : 500), 5000);
  if (!ct.ready) { res.status(503).json({ error: 'Feed is connecting' }); return; }
  if (!symbols.has(name) || !RES[r] || !(to > from)) { res.status(400).json({ error: 'Bad symbol, resolution or range' }); return; }
  try {
    const bars = await history(name, r, from, to, count);
    res.json({ symbol: name, resolution: r, bars, hasMore: bars.length > 0 });
  } catch (e) {
    console.error((e as Error).message);
    res.status(502).json({ error: 'History request failed' });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/stream', maxPayload: 1024, verifyClient: (i: any) => allowed(i.origin) });
wss.on('connection', (ws) => {
  const mine = new Set<string>();
  const drop = (key: string) => {
    const l = live.get(key);
    mine.delete(key);
    if (!l) return;
    l.clients.delete(ws);
    if (l.clients.size) return;
    live.delete(key);
    if (ct.ready && !watched(l.symbol)) spot(T.UNSUB, l.symbol).catch(() => {});
  };
  ws.on('message', async (raw) => {
    let m: any;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || !NAMES.includes(m.symbol) || !RES[m.resolution]) return;
    const key = m.symbol + '|' + m.resolution;
    if (m.action === 'unsubscribe') return drop(key);
    if (m.action !== 'subscribe' || mine.size >= 4 || mine.has(key)) return;
    mine.add(key);
    const first = !watched(m.symbol);
    let l = live.get(key);
    const fresh = !l;
    if (!l) live.set(key, (l = { symbol: m.symbol, resolution: m.resolution, clients: new Set() }));
    l.clients.add(ws);
    if (!ct.ready || !symbols.has(m.symbol)) return;
    try {
      if (fresh) await seed(l);
      if (first && watched(m.symbol)) await spot(T.SUB, m.symbol);
    } catch (e) { console.error('Subscribe:', (e as Error).message); }
  });
  ws.on('close', () => [...mine].forEach(drop));
  ws.on('error', () => ws.close());
});

server.listen(Number(process.env.PORT) || 8080, () => console.log('Relay listening'));
ct.connect();
