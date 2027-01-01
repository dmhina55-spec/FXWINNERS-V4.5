/* FXWINNERS drawing anchor layer.
   Load AFTER lightweight-charts and js/tv-tools.js, BEFORE js/pro-app.js.
   Saved anchors stay as {t, p}. Navigation only changes screen positions. */
(function (global) {
  const LC = global.LightweightCharts;
  const tools = global.FXWTools;
  if (!LC || !tools) return;

  const panes = []; // {host, chart, series, times}
  const alive = (el) => panes.find((i) => i.host.isConnected && el.contains(i.host));

  const div = (parent, css) => {
    const d = document.createElement('div');
    d.style.cssText = 'position:absolute;pointer-events:none;display:none;z-index:25;' + css;
    parent.append(d);
    return d;
  };
  const TAG = 'background:#1b6f8f;color:#fff;font:600 10px "JetBrains Mono",monospace;padding:3px 6px;border-radius:3px;white-space:nowrap;';

  // Chart times are already shifted to UTC+3, so read them with the UTC getters.
  function fmtTime(t) {
    const d = new Date(t * 1000), z = (n) => String(n).padStart(2, '0');
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
    const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return `${day} ${z(d.getUTCDate())} ${mon} ${d.getUTCFullYear()}  ${z(d.getUTCHours())}:${z(d.getUTCMinutes())}`;
  }
  function timeAtX(info, x) {
    const t = info.times, i = info.chart.timeScale().coordinateToLogical(x);
    if (i == null || !t.length) return null;
    const last = t.length - 1, step = last > 0 ? t[last] - t[last - 1] : 60;
    if (i < 0) return t[0] + i * step;
    return i > last ? t[last] + (i - last) * step : t[i];
  }
  function showDate(label, info, x) {
    const t = timeAtX(info, x);
    if (t == null) { label.style.display = 'none'; return; }
    label.textContent = fmtTime(t);
    label.style.display = 'block';
    const w = label.offsetWidth, max = info.chart.timeScale().width();
    label.style.left = Math.max(0, Math.min(max - w, x - w / 2)) + 'px';
    label.style.top = (info.host.clientHeight - info.chart.timeScale().height() - 20) + 'px';
  }

  /* Redraw drawings in the SAME frame as the candles. pro-app defers its redraw
     to the next frame (the drift-then-snap). Its window "resize" handler redraws
     every pane immediately, so fire that from inside the chart's own paint. */
  let painting = false;
  function redraw() {
    if (painting) return;
    painting = true;
    try { global.dispatchEvent(new Event('resize')); } finally { painting = false; }
  }

  function createChart(el, options) {
    const chart = LC.createChart(el, options);
    chart.applyOptions({ crosshair: { vertLine: { labelVisible: false } } });
    const ts = chart.timeScale();
    // v4.2.0 returns x = 0 for a fractional index: use the containing candle.
    const toX = ts.logicalToCoordinate.bind(ts);
    ts.logicalToCoordinate = (i) => toX(Math.floor(i + 1e-6));

    const views = [{ renderer: () => ({ draw: redraw }) }];
    const addCandles = chart.addCandlestickSeries.bind(chart);
    chart.addCandlestickSeries = (opts) => {
      const series = addCandles(opts);
      const info = { host: el, chart, series, times: [] };
      for (let i = panes.length - 1; i >= 0; i--) if (!panes[i].host.isConnected) panes.splice(i, 1);
      panes.push(info);

      const setData = series.setData.bind(series);
      series.setData = (data) => { info.times = data.map((b) => b.time); setData(data); };
      const update = series.update.bind(series);
      // Feeds resend older candles; without this the live poll stops at the first one.
      series.update = (bar) => {
        try {
          update(bar);
          if (bar.time > (info.times[info.times.length - 1] || 0)) info.times.push(bar.time);
        } catch (e) { if (!/oldest data/i.test(e.message)) throw e; }
      };
      series.attachPrimitive({ paneViews: () => views });

      const label = div(el.parentElement, TAG);
      chart.subscribeCrosshairMove((p) => {
        if (p.point) showDate(label, info, p.point.x); else label.style.display = 'none';
      });
      return series;
    };
    return chart;
  }
  global.LightweightCharts = Object.assign({}, LC, { createChart });

  /* ---------- Never draw an anchor at a guessed place ---------- */
  const PRICE_ONLY = ['hline', 'hray']; // correct even if their time is not loaded yet
  const waiting = (d, m) => !PRICE_ONLY.includes(d.k) && m.c && m.c.length &&
    [d.a, d.b].concat(d.pts || []).some((q) => q && q.t < m.c[0].t);
  // Price-only tools may sit left of the loaded candles.
  const withHistory = (m) => {
    if (!m.c || m.c.length < 2) return m;
    const first = m.c[0].t, step = m.c[1].t - first;
    return Object.assign({}, m, { Ix: (t) => (t < first ? (t - first) / step : m.Ix(t)) });
  };

  const draw = tools.drawShape;
  const hit = tools.hitTest;
  tools.drawShape = (ctx, d, m, dec, pw, ph) => {
    if (!waiting(d, m)) draw(ctx, d, withHistory(m), dec, pw, ph);
  };

  // Lines are selected only near the line, not anywhere in their bounding box,
  // so panning across a chart no longer grabs and drags them.
  const LINES = ['trend', 'arrow_line', 'info_line', 'trend_angle', 'forecast', 'ray', 'ext_line'];
  function onLine(d, m, x, y) {
    const ax = m.X(m.Ix(d.a.t)), ay = m.Y(d.a.p);
    const dx = m.X(m.Ix(d.b.t)) - ax, dy = m.Y(d.b.p) - ay;
    let u = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1);
    if (d.k !== 'ext_line') u = Math.max(0, u);
    if (d.k !== 'ext_line' && d.k !== 'ray') u = Math.min(1, u);
    return Math.hypot(x - ax - u * dx, y - ay - u * dy) < 12;
  }
  tools.hitTest = (list, m, x, y) => {
    const h = withHistory(m);
    for (let j = list.length - 1; j >= 0; j--) {
      const d = list[j];
      if (waiting(d, m)) continue;
      if (LINES.includes(d.k) ? onLine(d, h, x, y) : hit([d], h, x, y) === 0) return j;
    }
    return -1;
  };

  /* ---------- A tap or pinch must never edit a drawing ---------- */
  const down = new Map();
  let pinch = false;
  addEventListener('pointerdown', (e) => {
    if (!e.isTrusted) return;
    down.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
    if (down.size > 1) pinch = true;
  }, true);
  addEventListener('pointermove', (e) => {
    const s = e.isTrusted && down.get(e.pointerId);
    if (!s) return;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 6) s.moved = true;
    if (pinch || !s.moved) e.stopPropagation();
  }, true);
  const lift = (e) => {
    if (!e.isTrusted) return;
    down.delete(e.pointerId);
    if (!down.size) pinch = false;
  };
  addEventListener('pointerup', lift, true);
  addEventListener('pointercancel', lift, true);

  /* ---------- Movable cursor placement: drag to aim, tap to drop ---------- */
  const KEY = 'fxw_cursor_drop';
  let enabled = true;
  try { enabled = localStorage.getItem(KEY) !== 'off'; } catch (e) {}
  let tool = null, aim = null, first = null, grip = null, ui = null;

  function hide() {
    if (ui) Object.values(ui.els).forEach((e) => e.remove());
    ui = null; aim = null; first = null; grip = null;
  }
  // Show the cursor in the middle of the active chart as soon as a tool is picked.
  // Deferred so pro-app has switched the canvas into drawing mode first.
  function show() {
    setTimeout(() => {
      const cv = document.querySelector('#grid .pane.on canvas.pane-draw-cv');
      if (!cv || ui || !usable(cv)) return;
      const info = alive(cv.parentElement);
      if (!info) return;
      aim = {
        x: info.chart.timeScale().width() / 2,
        y: (info.host.clientHeight - info.chart.timeScale().height()) / 2,
      };
      paint(cv, info);
    }, 0);
  }
  // Remember which drawing tool was picked (favourites, dock or tools panel).
  addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('button');
    if (!b) return;
    const name = b.title || b.textContent.trim();
    const found = Object.values(tools.ALL_TOOLS).find((t) => t.name === name);
    if (found) { hide(); tool = found; show(); }
  }, true);

  const usable = (cv) => enabled && tool && tool.clicks && !tool.freehand &&
    cv.matches && cv.matches('canvas.pane-draw-cv.interactive') &&
    !document.querySelector('#dock .dock-group-btn.on[title="Cursor & selection"]');

  function paint(cv, info) {
    const host = cv.parentElement;
    if (!ui || ui.cv !== cv) {
      if (ui) Object.values(ui.els).forEach((el) => el.remove());
      ui = { cv, els: {
        v: div(host, 'top:0;width:1px;background:#4DD9FF;'),
        h: div(host, 'left:0;height:1px;background:#4DD9FF;'),
        a: div(host, 'width:10px;height:10px;border:2px solid #f5b942;border-radius:50%;'),
        price: div(host, TAG),
        date: div(host, TAG),
      } };
    }
    const E = ui.els, w = info.chart.timeScale().width();
    const hgt = info.host.clientHeight - info.chart.timeScale().height();
    Object.assign(E.v.style, { display: 'block', left: aim.x + 'px', height: hgt + 'px' });
    Object.assign(E.h.style, { display: 'block', top: aim.y + 'px', width: w + 'px' });
    const price = info.series.coordinateToPrice(aim.y);
    if (price != null) {
      E.price.textContent = info.series.priceFormatter().format(price);
      Object.assign(E.price.style, { display: 'block', left: w + 'px', top: (aim.y - 9) + 'px' });
    }
    showDate(E.date, info, aim.x);
    if (first) Object.assign(E.a.style, { display: 'block', left: (first.x - 7) + 'px', top: (first.y - 7) + 'px' });
  }

  function drop(cv, id) {
    const r = cv.getBoundingClientRect();
    const send = (type, q) => cv.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerId: id, clientX: r.left + q.x, clientY: r.top + q.y,
    }));
    if (tool.clicks === 2 && !first) { first = { x: aim.x, y: aim.y }; return; }
    const a = first || aim, b = { x: aim.x, y: aim.y };
    cv.setPointerCapture = () => {}; // synthetic events cannot be captured
    hide();
    send('pointerdown', a);
    if (tool.clicks === 2) send('pointermove', b);
    send('pointerup', b);
    delete cv.setPointerCapture;
    show(); // "Stay in drawing mode": ready for the next one
  }

  ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'].forEach((type) => {
    addEventListener(type, (e) => {
      const cv = e.target;
      if (!e.isTrusted || !usable(cv)) { if (type === 'pointerdown' && ui) hide(); return; }
      const info = alive(cv.parentElement);
      if (!info) return;
      e.stopPropagation(); e.preventDefault();
      const r = cv.getBoundingClientRect();
      const q = { x: e.clientX - r.left, y: e.clientY - r.top };
      const mouse = e.pointerType === 'mouse';
      if (!aim) aim = q;
      if (type === 'pointerdown') {
        if (mouse) aim = q;
        grip = { q, from: { x: aim.x, y: aim.y }, moved: false };
      } else if (type === 'pointermove') {
        if (grip && Math.hypot(q.x - grip.q.x, q.y - grip.q.y) > 6) grip.moved = true;
        if (mouse) aim = q;
        else if (grip && grip.moved) {
          aim = { x: grip.from.x + q.x - grip.q.x, y: grip.from.y + q.y - grip.q.y };
        }
      }
      aim.x = Math.max(0, Math.min(info.chart.timeScale().width() - 1, aim.x));
      aim.y = Math.max(0, Math.min(info.host.clientHeight - info.chart.timeScale().height() - 1, aim.y));
      const tapped = type === 'pointerup' && grip && (mouse || !grip.moved);
      if (type === 'pointerup' || type === 'pointercancel') grip = null;
      paint(cv, info);
      if (tapped) drop(cv, e.pointerId);
    }, true);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });

  // On/off switch: off restores the original one-touch press-and-drag placement.
  addEventListener('DOMContentLoaded', () => {
    const dock = document.getElementById('grid-wrap');
    if (!dock) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = 'position:absolute;left:8px;bottom:40px;z-index:26;font-size:11px;padding:6px 9px;';
    const label = () => (b.textContent = '✛ Cursor drop: ' + (enabled ? 'ON' : 'OFF'));
    b.onclick = () => {
      enabled = !enabled; hide(); label(); show();
      try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch (e) {}
    };
    label();
    dock.append(b);
  });
})(window);
