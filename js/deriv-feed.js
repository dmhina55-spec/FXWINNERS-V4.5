/* Deriv public market data. Bars are {t,o,h,l,c} with t = UTC open time in seconds. */
(function (root) {
  // The public endpoint needs no App ID or token; the ID is kept for app configuration.
  const APP_ID = '35nygqKQaorFKZJh2Cown';
  const URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

  function create(WS = root.WebSocket) {
    let ws, opening, seq = 0, retry = 1000, ping;
    const pending = new Map();
    const streams = new Map(); // symbol -> { id, listeners:Set }

    function open() {
      if (opening) return opening;
      return (opening = new Promise((ok, no) => {
        ws = new WS(URL);
        ws.onopen = () => { retry = 1000; ping = setInterval(() => ws.send('{"ping":1}'), 30000); ok(); };
        ws.onmessage = (e) => receive(JSON.parse(e.data));
        ws.onclose = () => {
          clearInterval(ping); opening = null; no(Error('Deriv connection closed'));
          pending.forEach((p) => p.no(Error('Deriv connection closed'))); pending.clear();
          if (streams.size) { setTimeout(resume, retry); retry = Math.min(retry * 2, 30000); }
        };
      }));
    }

    async function request(body) {
      await open();
      return new Promise((ok, no) => {
        const req_id = ++seq;
        const timer = setTimeout(() => { pending.delete(req_id); no(Error('Deriv request timed out')); }, 15000);
        pending.set(req_id, {
          ok: (m) => { clearTimeout(timer); ok(m); },
          no: (e) => { clearTimeout(timer); no(e); },
        });
        ws.send(JSON.stringify({ ...body, req_id }));
      });
    }

    function receive(m) {
      const p = pending.get(m.req_id);
      if (p) {
        pending.delete(m.req_id);
        if (m.error) return p.no(Error(m.error.message));
        p.ok(m);
      }
      if (m.msg_type !== 'tick' || !m.tick) return;
      const s = streams.get(m.tick.symbol);
      if (!s) return;
      if (m.subscription) s.id = m.subscription.id;
      s.listeners.forEach((l) => l.tick(Number(m.tick.epoch), Number(m.tick.quote)));
    }

    async function symbols() {
      const m = await request({ active_symbols: 'brief' });
      return m.active_symbols.map((s) => ({ symbol: s.underlying_symbol, name: s.underlying_symbol_name, market: s.market }));
    }

    async function history(symbol, granularity, { before, count = 1000 } = {}) {
      const m = await request({
        ticks_history: symbol, style: 'candles', granularity, count, adjust_start_time: 1,
        end: before ? String(before - 1) : 'latest',
      });
      const seen = new Map();
      (m.candles || []).forEach((c) => {
        const b = { t: Number(c.epoch), o: Number(c.open), h: Number(c.high), l: Number(c.low), c: Number(c.close) };
        if (Object.values(b).every(Number.isFinite) && (!before || b.t < before)) seen.set(b.t, b);
      });
      return [...seen.values()].sort((a, b) => a.t - b.t);
    }

    async function startStream(symbol) {
      const m = await request({ ticks: symbol, subscribe: 1 });
      const s = streams.get(symbol);
      if (s && m.subscription) s.id = m.subscription.id;
      else if (!s && m.subscription) request({ forget: m.subscription.id }).catch(() => {});
    }

    function subscribe(symbol, granularity, onBar, onError = () => {}) {
      let bar, alive = true;
      const listener = {
        tick(epoch, q) {
          const t = Math.floor(epoch / granularity) * granularity;
          if (!bar || t < bar.t) return;
          bar = t > bar.t ? { t, o: q, h: q, l: q, c: q }
            : { ...bar, h: Math.max(bar.h, q), l: Math.min(bar.l, q), c: q };
          onBar(bar);
        },
        async seed() {
          const last = (await history(symbol, granularity, { count: 1 }))[0];
          if (alive && last) onBar((bar = last));
        },
      };
      let s = streams.get(symbol);
      const first = !s;
      if (!s) streams.set(symbol, (s = { listeners: new Set() }));
      s.listeners.add(listener);
      listener.seed().then(() => first && alive && startStream(symbol)).catch(onError);
      return function unsubscribe() {
        alive = false;
        s.listeners.delete(listener);
        if (s.listeners.size || streams.get(symbol) !== s) return;
        streams.delete(symbol);
        if (s.id) request({ forget: s.id }).catch(() => {});
      };
    }

    function resume() {
      open().then(() => streams.forEach((s, symbol) => {
        s.listeners.forEach((l) => l.seed().catch(() => {}));
        startStream(symbol).catch(() => {});
      })).catch(() => {});
    }

    // Chart labels -> Deriv codes, confirmed against active_symbols before use.
    const CODES = { GOLD: 'frxXAUUSD', SILVER: 'frxXAGUSD', 'S&P 500': 'OTC_SPC', NASDAQ: 'OTC_NDX', US30: 'OTC_DJI', BITCOIN: 'cryBTCUSD' };
    let list;
    async function resolve(label) {
      list = list || symbols().catch((e) => { list = null; throw e; });
      const code = CODES[label] || 'frx' + label;
      const hit = (await list).find((s) => s.symbol === code || (label === 'US OIL' && /WTI|US Oil/i.test(s.name)));
      if (!hit) throw Error(label + ' is not offered by Deriv public data');
      return hit.symbol;
    }

    // Chart bars with t shifted to UTC+3 (the app's display time). Weekly is built from daily.
    async function bars(label, tf, before, count = 1000) {
      const sec = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D: 86400, W: 604800 }[tf];
      const weekly = tf === 'W';
      const want = weekly ? Math.min(5000, count * 7) : Math.min(5000, count);
      let out = await history(await resolve(label), weekly ? 86400 : sec, { before: before ? before - 10800 : undefined, count: want });
      if (weekly) {
        const weeks = new Map();
        const full = out.length >= want;
        out.forEach((b) => {
          const t = Math.floor((b.t - 345600) / 604800) * 604800 + 345600; // Monday 00:00 UTC
          const w = weeks.get(t);
          if (!w) weeks.set(t, { ...b, t });
          else { w.h = Math.max(w.h, b.h); w.l = Math.min(w.l, b.l); w.c = b.c; }
        });
        out = [...weeks.values()];
        if (full) out.shift(); // the oldest week may be partial
      }
      return out.map((b) => ({ ...b, t: b.t + 10800 }));
    }

    return { APP_ID, symbols, history, subscribe, bars };
  }

  if (typeof module !== 'undefined') module.exports = { create };
  else root.FXWDeriv = create();
})(typeof window !== 'undefined' ? window : globalThis);
