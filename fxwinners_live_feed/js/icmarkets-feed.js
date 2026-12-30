(function () {
  const base = window.FXW_RELAY.replace(/\/$/, '');
  let ws, current, retry = 1000;
  const send = (action) => {
    if (current && ws.readyState === 1) ws.send(JSON.stringify({ action, symbol: current.symbol, resolution: current.resolution }));
  };
  function connect(onState, onReconnect) {
    let dropped = false;
    (function open() {
      ws = new WebSocket(base.replace(/^http/, 'ws') + '/stream');
      ws.onopen = () => {
        retry = 1000; onState('Live');
        if (dropped) onReconnect(); else send('subscribe');
        dropped = false;
      };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (current && m.symbol === current.symbol && m.resolution === current.resolution) current.callback(m.bar);
      };
      ws.onclose = () => {
        dropped = true; onState('Reconnecting');
        setTimeout(open, retry); retry = Math.min(retry * 2, 30000);
      };
    })();
  }
  async function history(symbol, resolution, before) {
    const q = new URLSearchParams({ symbol, resolution, countback: 500 });
    if (before) q.set('to', Math.floor((before - 1) / 1000));
    const r = await fetch(`${base}/api/history?${q}`);
    if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
    return r.json();
  }
  window.FXWFeed = {
    connect, history,
    subscribe(symbol, resolution, callback) { this.unsubscribe(); current = { symbol, resolution, callback }; if (ws) send('subscribe'); },
    unsubscribe() { if (ws) send('unsubscribe'); current = null; },
  };
})();
