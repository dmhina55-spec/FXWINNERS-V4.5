/* FXWINNERS drawing anchor layer.
   Load AFTER lightweight-charts and js/tv-tools.js, BEFORE js/pro-app.js.
   Saved anchors stay as {t, p}. Navigation only changes screen positions. */
(function (global) {
  const LC = global.LightweightCharts;
  const tools = global.FXWTools;
  if (!LC || !tools) return;

  const panes = []; // {host, chart, series, times}
  global.FXWPanes = panes;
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
    // v4.2.0 returns x = 0 for a fractional index: interpolate between candles.
    const toX = ts.logicalToCoordinate.bind(ts);
    ts.logicalToCoordinate = (i) => {
      const k = Math.floor(i + 1e-6), x = toX(k);
      return x != null && i - k > 1e-6 ? x + (i - k) * (toX(k + 1) - x) : x;
    };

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
    if (e.isPrimary) { down.clear(); pinch = false; }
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
    const label = () => (b.textContent = '✛ Cursor drop: ' + (enabled ? 'ON' : 'OFF') + ' · v6');
    b.onclick = () => {
      enabled = !enabled; hide(); label(); show();
      try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch (e) {}
    };
    label();
    dock.append(b);
  });
})(window);

/* ===== Drawing settings, round nodes, both-end dragging, inline text, Fib levels ===== */
(function (global) {
  const tools = global.FXWTools;
  if (!tools || !global.FXWPanes) return;
  const TEXT = ['text', 'anchored_text', 'note', 'price_note', 'callout'];
  const LABEL = ['rect', 'trend', 'hline', 'hray', 'vline', 'ray', 'ext_line', 'arrow_line'];
  const STYLE = ['col', 'w', 'dash', 'textCol', 'textSize', 'border', 'levels', 'showPrice', 'showLevel'];
  const read = (k, f) => { try { return JSON.parse(localStorage.getItem(k)) || f; } catch (e) { return f; } };
  const defaults = read('fxw_defaults', {});
  const old = new Set(Object.values(read('fxw_auto', {}).draw || {}).flat().map((d) => d.id));
  const seen = new WeakSet(), boxes = new WeakMap();
  let selected = null, ctxSel = null, pending = null, editor = null, panel = null;

  const repaint = () => global.dispatchEvent(new Event('resize'));
  // pro-app saves on every lock change: toggling twice saves without changing anything.
  function persist() {
    const find = () => document.querySelector('#sel-bar button[title="Lock"],#sel-bar button[title="Unlock"]');
    if (find()) { find().click(); find().click(); }
  }
  // Record an Undo step: re-applying the current colour goes through pro-app's own history.
  function checkpoint(d) {
    const i = document.querySelector('#sel-bar input[type=color]');
    if (!i || !i.onchange) return;
    const had = d.col;
    i.onchange();
    if (had === undefined) delete d.col;
  }

  const lists = new WeakMap(); // drawing -> the saved list that holds it
  function clone() {
    if (!selected) return;
    const { d, m, cv } = selected;
    const info = global.FXWPanes.find((i) => i.host.isConnected && cv.parentElement.contains(i.host));
    if (!info) return;
    const copy = JSON.parse(JSON.stringify(d));
    copy.id = 'fxw-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    copy.locked = false;
    const shift = (q) => {
      const p = info.series.coordinateToPrice(m.Y(q.p) + 30);
      return { t: m.T(m.X(m.Ix(q.t)) + 30), p: p == null ? q.p : p };
    };
    ['a', 'b', 'sl', 'tp'].forEach((k) => { if (copy[k]) copy[k] = shift(copy[k]); });
    if (copy.pts) copy.pts = copy.pts.map(shift);
    // A tap sent to the chart makes pro-app hand over its drawing list and select.
    const tap = (x, y) => {
      const r = cv.getBoundingClientRect();
      ['pointerdown', 'pointerup'].forEach((type) => info.host.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: r.left + x, clientY: r.top + y })));
    };
    checkpoint(d);
    tap(1, 1);
    const list = lists.get(d);
    if (!list) return;
    old.add(copy.id);
    list.push(copy);
    repaint();
    const at = (copy.pts && copy.pts[0]) || copy.a;
    tap(m.X(m.Ix(at.t)), m.Y(at.p));
    persist();
  }

  function remember(d) {
    const s = {};
    STYLE.forEach((k) => { if (d[k] !== undefined) s[k] = d[k]; });
    defaults[d.k] = s;
    try { localStorage.setItem('fxw_defaults', JSON.stringify(defaults)); } catch (e) {}
  }
  const levels = (d) => d.levels || (d.k === 'fib' ? [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1, 1.47] : [0, 0.618, 1, 1.272, 1.47, 1.618, 2.618]).map((v) => ({ v, on: true }));

  // Nodes: hidden until selected, then round.
  function patch(g) {
    if (g._fxw) return;
    g._fxw = { list: [] };
    const fill = g.fillRect.bind(g), stroke = g.strokeRect.bind(g), arc = g.arc.bind(g), clear = g.clearRect.bind(g);
    const grip = (w, h) => w === 8 && h === 14;
    g.clearRect = (...a) => { g._fxw.list = []; if (ctxSel === g) { selected = null; } clear(...a); };
    g.arc = (x, y, r, ...a) => { if (r !== 3.2) arc(x, y, r, ...a); };
    g.strokeRect = (x, y, w, h) => { if (!grip(w, h)) stroke(x, y, w, h); };
    g.fillRect = (x, y, w, h) => {
      if (grip(w, h)) return;
      if (w === 10 && (h === 10 || h === 14) && g.fillStyle === '#ffffff') {
        const cx = x + 5, cy = y + h / 2;
        const hit = g._fxw.list.slice().reverse().find(({ d, m }) => [d.a, d.b, d.sl, d.tp].some((q) => q && Math.abs(m.Y(q.p) - cy) < 1));
        if (hit) { selected = { ...hit, cv: g.canvas }; ctxSel = g; }
        g.save(); g.fillStyle = '#0b1220'; g.strokeStyle = '#2962ff'; g.lineWidth = 2;
        g.beginPath(); arc(cx, cy, 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
        if (hit && hit.d.k === 'channel') {
          const n = widthNode(hit.d, hit.m);
          g.beginPath(); arc(n.x, n.y, 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
        }
        g.restore();
        return;
      }
      fill(x, y, w, h);
    };
  }

  const widthNode = (d, m) => ({
    x: (m.X(m.Ix(d.a.t)) + m.X(m.Ix(d.b.t))) / 2,
    y: m.Y((d.a.p + d.b.p) / 2 + d.off),
  });
  const OWN_COLOUR = { brush: '#4DD9FF', highlighter: '#f5b942', flag: '#f5b942', arrow_up: '#22d3a6', arrow_dn: '#ff5450' };

  function write(g, d, text, x, y, align) {
    const size = d.textSize || 12;
    g.save(); g.setLineDash([]);
    g.font = `600 ${size}px Inter, sans-serif`; g.textAlign = align; g.fillStyle = d.textCol || '#4DD9FF';
    String(text).split('\n').forEach((line, i) => g.fillText(line, x, y + i * (size + 3)));
    const w = g.measureText(text).width;
    g.restore();
    return w;
  }

  const draw = tools.drawShape;
  tools.drawShape = (g, d, m, dec, pw, ph) => {
    patch(g);
    if (!seen.has(d)) {
      seen.add(d);
      if (!old.has(d.id)) {
        Object.assign(d, JSON.parse(JSON.stringify(defaults[d.k] || {})));
        if (TEXT.includes(d.k)) pending = { d, m, cv: g.canvas };
        old.add(d.id);
      }
    }
    g._fxw.list.push({ d, m });
    const x1 = m.X(m.Ix(d.a.t)), y1 = m.Y(d.a.p), x2 = m.X(m.Ix(d.b.t)), y2 = m.Y(d.b.p);
    if (TEXT.includes(d.k)) {
      const x = d.k === 'callout' ? x2 : x1, y = d.k === 'callout' ? y2 : y1;
      g.save();
      if (d.k === 'callout') { g.strokeStyle = d.col || '#4DD9FF'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
      const editing = editor && editor.d === d;
      const w = editing ? 60 : write(g, d, d.text || 'Text', x + 4, y - 5, 'left');
      boxes.set(d, { x, y, w: w + 8, h: (d.textSize || 12) + 8 });
      if (d.border) { g.strokeStyle = d.col || '#4DD9FF'; g.strokeRect(x, y - (d.textSize || 12) - 8, w + 8, (d.textSize || 12) + 12); }
      g.restore();
      return;
    }
    if (d.k === 'fib' || d.k === 'fib_ext') {
      const left = Math.min(x1, x2);
      g.save(); g.lineWidth = d.w || 1.6; g.font = '600 10px monospace';
      levels(d).filter((l) => l.on).forEach((l) => {
        const p = d.b.p + (d.a.p - d.b.p) * l.v, y = m.Y(p);
        g.strokeStyle = g.fillStyle = d.col || 'rgba(92,225,255,0.75)';
        g.beginPath(); g.moveTo(left, y); g.lineTo(pw, y); g.stroke();
        const label = [d.showLevel === false ? '' : l.v, d.showPrice === false ? '' : `(${p.toFixed(dec)})`].join(' ').trim();
        if (label) { g.fillStyle = d.textCol || g.strokeStyle; g.fillText(label, left + 4, y - 3); }
      });
      g.setLineDash([3, 3]); g.strokeStyle = 'rgba(160,160,160,0.6)';
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      g.restore();
      return;
    }
    if (d.k === 'channel') {
      if (!Number.isFinite(d.off)) d.off = m.V(y1 - 48) - d.a.p; // set once, then stored in price
      const y3 = m.Y(d.a.p + d.off), y4 = m.Y(d.b.p + d.off);
      g.save(); g.strokeStyle = d.col || '#4DD9FF'; g.lineWidth = d.w || 1.6;
      g.fillStyle = d.col || '#4DD9FF'; g.globalAlpha = 0.1;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineTo(x2, y4); g.lineTo(x1, y3); g.closePath(); g.fill();
      g.globalAlpha = 1;
      g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.moveTo(x1, y3); g.lineTo(x2, y4); g.stroke();
      g.setLineDash([4, 4]); g.beginPath(); g.moveTo(x1, (y1 + y3) / 2); g.lineTo(x2, (y2 + y4) / 2); g.stroke();
      g.restore();
      return;
    }
    if (OWN_COLOUR[d.k]) {
      g.save();
      g.strokeStyle = g.fillStyle = d.col || OWN_COLOUR[d.k];
      g.beginPath();
      if (d.k === 'brush' || d.k === 'highlighter') {
        g.lineWidth = d.k === 'highlighter' ? (d.w || 1.6) * 7.5 : d.w || 2.2;
        g.globalAlpha = d.k === 'highlighter' ? 0.42 : 1;
        g.lineCap = g.lineJoin = 'round';
        (d.pts || [d.a, d.b]).forEach((q, n) => g[n ? 'lineTo' : 'moveTo'](m.X(m.Ix(q.t)), m.Y(q.p)));
        g.stroke();
      } else if (d.k === 'flag') {
        g.lineWidth = d.w || 1.6;
        g.moveTo(x1, y1 + 14); g.lineTo(x1, y1 - 14); g.stroke();
        g.beginPath(); g.moveTo(x1, y1 - 14); g.lineTo(x1 + 18, y1 - 8); g.lineTo(x1, y1 - 2); g.closePath(); g.fill();
      } else {
        const up = d.k === 'arrow_up' ? 1 : -1;
        g.moveTo(x1, y1 - 10 * up); g.lineTo(x1 - 7, y1 + 4 * up); g.lineTo(x1 + 7, y1 + 4 * up); g.closePath(); g.fill();
      }
      g.restore();
      return;
    }
    draw(g, d, m, dec, pw, ph);
    if (d.text && LABEL.includes(d.k)) {
      if (d.k === 'hline') write(g, d, d.text, pw / 2, y1 - 6, 'center');
      else if (d.k === 'hray') write(g, d, d.text, x1 + 8, y1 - 6, 'left');
      else if (d.k === 'vline') write(g, d, d.text, x1 + 6, 20, 'left');
      else write(g, d, d.text, (x1 + x2) / 2, (y1 + y2) / 2 + (d.k === 'rect' ? 4 : -8), 'center');
    }
  };
  const hit = tools.hitTest;
  tools.hitTest = (list, m, x, y) => {
    list.forEach((d) => lists.set(d, list));
    for (let j = list.length - 1; j >= 0; j--) {
      const b = TEXT.includes(list[j].k) && boxes.get(list[j]);
      if (b && x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - b.h - 6 && y <= b.y + 10) return j;
      const d = list[j];
      if (d.k === 'channel' && Number.isFinite(d.off)) {
        const ax = m.X(m.Ix(d.a.t)), bx = m.X(m.Ix(d.b.t));
        const u = (x - ax) / (bx - ax || 1), p = d.a.p + (d.b.p - d.a.p) * u;
        const top = m.Y(p), bottom = m.Y(p + d.off);
        if (u >= -0.05 && u <= 1.05 && y >= Math.min(top, bottom) - 12 && y <= Math.max(top, bottom) + 12) return j;
        continue;
      }
      if (!b && hit([d], m, x, y) === 0) return j;
    }
    return -1;
  };

  /* Inline text entry: a blinking caret at the spot, no pop-up window. */
  function edit(d, m, cv) {
    if (editor) editor.el.blur();
    const el = document.createElement('input');
    const b = boxes.get(d);
    const x = b ? b.x : m.X(m.Ix(d.a.t)), y = b ? b.y : m.Y(d.a.p);
    el.value = d.text || '';
    el.style.cssText = `position:absolute;z-index:40;left:${x}px;top:${y - 22}px;width:170px;background:transparent;border:0;outline:0;padding:0 4px;font:600 ${Math.max(16, d.textSize || 12)}px Inter,sans-serif;color:${d.textCol || '#4DD9FF'};caret-color:#2962ff`;
    cv.parentElement.append(el);
    editor = { d, el };
    el.oninput = () => { d.text = el.value; };
    el.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') el.blur(); };
    el.onblur = () => { editor = null; el.remove(); persist(); repaint(); };
    el.focus();
    repaint();
  }
  addEventListener('pointerup', () => {
    if (pending) { const p = pending; pending = null; edit(p.d, p.m, p.cv); }
  });
  const ask = global.prompt.bind(global);
  global.prompt = (msg, value) => {
    if (msg === 'Enter label text:') return '';
    if (msg === 'Edit label:' && selected) { const s = selected; setTimeout(() => edit(s.d, s.m, s.cv), 0); return null; }
    return ask(msg, value);
  };

  /* Node dragging: follows the finger continuously instead of stepping candle by candle. */
  function timeAt(info, x) {
    const ts = info.chart.timeScale(), c = info.times, i = ts.coordinateToLogical(x);
    if (i == null || c.length < 2) return null;
    const xi = ts.logicalToCoordinate(i), f = i + (x - xi) / (ts.logicalToCoordinate(i + 1) - xi);
    const last = c.length - 1, k = Math.max(0, Math.min(last - 1, Math.floor(f)));
    return c[k] + (f - k) * (c[k + 1] - c[k]);
  }
  let holding = false;
  ['touchstart', 'touchmove'].forEach((type) => addEventListener(type, (e) => {
    if (!holding) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
  }, { capture: true, passive: false }));
  addEventListener('pointerdown', (e) => {
    holding = false;
    const s = selected;
    if (!s || !e.isTrusted || s.d.pts || s.d.locked || /_pos$/.test(s.d.k)) return;
    if (tools.ALL_TOOLS[s.d.k].clicks !== 2 || s.cv.classList.contains('interactive')) return;
    if (!s.cv.parentElement.contains(e.target) || document.querySelector('[title="Lock All Drawings"].on')) return;
    const info = global.FXWPanes.find((i) => i.host.isConnected && s.cv.parentElement.contains(i.host));
    if (!info) return;
    const r = s.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const nodes = ['b', 'a'].map((k) => ({ k, x: s.m.X(s.m.Ix(s.d[k].t)), y: s.m.Y(s.d[k].p) }));
    if (s.d.k === 'channel') nodes.unshift({ k: 'off', ...widthNode(s.d, s.m) });
    const far = (n) => Math.hypot(x - n.x, y - n.y);
    const node = nodes.filter((n) => far(n) < (e.pointerType === 'mouse' ? 14 : 30)).sort((p, q) => far(p) - far(q))[0];
    if (!node) return;
    e.stopPropagation(); e.preventDefault();
    holding = true;
    info.chart.applyOptions({ handleScroll: false, handleScale: false });
    let moved = false, frame = 0;
    const move = (ev) => {
      ev.stopPropagation();
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) checkpoint(s.d);
      moved = true;
      const p = info.series.coordinateToPrice(node.y + dy);
      if (p == null) return;
      if (node.k === 'off') s.d.off = p - (s.d.a.p + s.d.b.p) / 2;
      else {
        const t = timeAt(info, node.x + dx);
        if (t == null) return;
        s.d[node.k] = { t, p };
      }
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; repaint(); });
    };
    const up = () => {
      holding = false;
      removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', up, true);
      info.chart.applyOptions({ handleScroll: true, handleScale: true });
      if (moved) persist();
      repaint();
    };
    addEventListener('pointermove', move, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', up, true);
  }, true);

  // A tool's default changes only when the user changes a setting, never on selection.
  ['click', 'change'].forEach((type) => document.addEventListener(type, (e) => {
    const title = e.target.closest?.('#sel-bar [title]')?.title;
    const wanted = type === 'click' ? ['Line width', 'Line style'] : ['Color', 'Apply template'];
    const d = selected && selected.d;
    if (d && wanted.includes(title)) setTimeout(() => remember(d), 0);
  }, true));

  /* Undo button in the top bar. */
  const top = document.querySelector('.topbar .brand-link');
  if (top) {
    const u = document.createElement('button');
    u.type = 'button'; u.title = 'Undo'; u.setAttribute('aria-label', 'Undo drawing');
    u.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 1 1 0 12h-3"/></svg>';
    u.onclick = () => document.querySelector('#dock [title="Undo Drawing (Ctrl+Z)"]')?.click();
    top.after(u);
  }

  /* One settings panel, opened by the toolbar's gear. */
  function openSettings() {
    if (panel) { panel.remove(); panel = null; return; }
    if (!selected) return;
    const { d, m, cv } = selected;
    panel = document.createElement('div');
    panel.style.cssText = 'position:absolute;left:6%;right:6%;top:100px;max-height:55%;overflow:auto;z-index:45;background:#06121a;color:#cfefff;border:1px solid #1b6f8f;border-radius:8px;padding:8px;font-size:12px';
    document.getElementById('grid-wrap').append(panel);
    const apply = () => { remember(d); persist(); repaint(); };
    const row = (label, type, value, fn) => {
      const l = document.createElement('label'), i = document.createElement('input');
      l.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin:4px 0;gap:8px';
      i.type = type;
      if (type === 'checkbox') i.checked = value; else i.value = value;
      i.onchange = () => { checkpoint(d); fn(type === 'checkbox' ? i.checked : i.value); apply(); };
      l.append(label, i); panel.append(l);
      return l;
    };
    const button = (text, fn, parent = panel) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = fn; parent.append(b); };
    const reopen = () => { openSettings(); openSettings(); };
    const dec = Math.max(2, (String(d.a.p).split('.')[1] || '').length > 3 ? 5 : 3);
    if (!/_pos$/.test(d.k)) {
      row('Color', 'color', d.col || OWN_COLOUR[d.k] || '#4dd9ff', (v) => (d.col = v));
      row('Line width', 'number', d.w || 1.6, (v) => (d.w = Math.min(10, Math.max(0.5, +v || 1.6))));
      row('Dashed line', 'checkbox', !!d.dash, (v) => (d.dash = v));
    }
    (/_pos$/.test(d.k) ? [['Entry', 'a'], ['Stop loss', 'sl'], ['Take profit', 'tp']] : [['Price 1', 'a'], ['Price 2', 'b']])
      .forEach(([name, k]) => d[k] && row(name, 'number', +d[k].p.toFixed(dec), (v) => { if (v !== '' && isFinite(+v)) d[k] = { ...d[k], p: +v }; }));
    if (TEXT.includes(d.k) || LABEL.includes(d.k)) {
      row('Text', 'text', d.text || '', (v) => (d.text = v));
      row('Text size', 'number', d.textSize || 12, (v) => (d.textSize = Math.min(40, Math.max(8, +v || 12))));
    }
    row('Text color', 'color', d.textCol || '#4dd9ff', (v) => (d.textCol = v));
    if (TEXT.includes(d.k)) row('Text border', 'checkbox', !!d.border, (v) => (d.border = v));
    if (d.k === 'fib' || d.k === 'fib_ext') {
      const own = () => (d.levels = levels(d).map((l) => ({ ...l })));
      row('Show price', 'checkbox', d.showPrice !== false, (v) => (d.showPrice = v));
      row('Show level numbers', 'checkbox', d.showLevel !== false, (v) => (d.showLevel = v));
      levels(d).forEach((l, n) => {
        const line = row('Level ' + (n + 1), 'number', l.v, (v) => (own()[n].v = +v || 0));
        const on = document.createElement('input'); on.type = 'checkbox'; on.checked = l.on;
        on.onchange = () => { checkpoint(d); own()[n].on = on.checked; apply(); };
        line.append(on);
        button('✕', (e) => { e.preventDefault(); checkpoint(d); own().splice(n, 1); apply(); reopen(); }, line);
      });
      button('+ Add level', () => { checkpoint(d); own().push({ v: 1.618, on: true }); apply(); reopen(); });
    }
    button('Close', openSettings);
  }
  new MutationObserver(() => {
    const bar = document.getElementById('sel-bar');
    if (panel && (!bar || bar.style.display === 'none')) { panel.remove(); panel = null; }
    if (!bar || !bar.children.length || bar.querySelector('.fxw-more')) return;
    const gear = bar.querySelector('button[title="Settings"]');
    if (gear) gear.onclick = openSettings;
    const c = document.createElement('button');
    c.className = 'fxw-more'; c.textContent = '⧉ Clone'; c.onclick = clone;
    bar.prepend(c);
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
})(window);
