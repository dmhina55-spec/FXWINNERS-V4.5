/* FXWINNERS TradingView-style chart navigation (Lightweight Charts 4.2.0).
   Load AFTER js/fxw-anchor.js, BEFORE js/pro-app.js. Replaces js/fxw-swipe.js.
   Only moves the view; drawings and their saved time/price are never touched. */
(function (global) {
  const LC = global.LightweightCharts;
  if (!LC) return;

  /* ========== SETTINGS ========== */
  const ZOOM_SENSITIVITY = 0.0015;  // mouse wheel / trackpad zoom speed: higher = faster
  const SWIPE_SPEED_X = 1;          // 1 = candle stays under your finger (old file used 3)
  const SWIPE_SPEED_Y = 1;          // 1 = price stays under your finger (old file used 2)
  const AXIS_SENSITIVITY = 0.005;   // price-axis stretch speed
  const MIN_SPACING = 0.5;          // px per candle, fully zoomed out
  const MAX_SPACING = 50;           // px per candle, fully zoomed in
  const DEFAULT_SPACING = 6;
  const MARGINS = { top: 0.1, bottom: 0.08 };
  const PINCH_SENSITIVITY = 1.0;    // 2-finger pinch ratio multiplier
  const INERTIA_FRICTION = 0.92;    // flick momentum kept per frame; 0 = no glide
  const CROSSHAIR_HOLD_MS = 350;    // long press that summons the draggable crosshair
  const HOLD_SLOP_PX = 8;           // finger jitter allowed before it counts as a swipe
  const PREFETCH = 1200;            // candles left off-screen before older history is fetched

  // The chart's own touch drag, pinch and wheel zoom are off: this file does them.
  const SCROLL = { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: false, vertTouchDrag: false };
  const SCALE = { mouseWheel: false, pinch: false, axisPressedMouseMove: { time: true, price: false }, axisDoubleClickReset: true };

  const states = [];
  let busy = false; // true while a finger is down or the chart is gliding

  /* ---------- Price range ---------- */
  const auto = (base) => base();
  const hidden = () => null;
  function release(st) {
    if (!st.range) return;
    st.range = null;
    try {
      st.series.applyOptions({ autoscaleInfoProvider: auto });
      st.lines.forEach((l) => l.applyOptions({ autoscaleInfoProvider: auto }));
    } catch (e) {}
  }
  const applyRange = (st) => st.series.applyOptions({
    autoscaleInfoProvider: () => (st.range ? { priceRange: { minValue: st.range.min, maxValue: st.range.max } } : null),
  });
  const plotHeight = (st) => st.host.clientHeight - st.chart.timeScale().height();
  // Switch to manual price scaling using exactly what is on screen now.
  function lock(st) {
    if (st.range) return true;
    st.bySwipe = false;
    if (!st.series) return false;
    const h = plotHeight(st), top = h * MARGINS.top, bottom = h * (1 - MARGINS.bottom);
    const max = st.series.coordinateToPrice(top), min = st.series.coordinateToPrice(bottom);
    if (max == null || min == null || !(max > min)) return false;
    st.range = { min, max };
    applyRange(st);
    st.lines.forEach((l) => l.applyOptions({ autoscaleInfoProvider: hidden }));
    st.chart.priceScale('right').applyOptions({ autoScale: true });
    return true;
  }
  const innerPx = (st) => plotHeight(st) * (1 - MARGINS.top - MARGINS.bottom);
  function panPrice(st, dy) {
    if (!dy || !st.range) return;
    const shift = (dy * (st.range.max - st.range.min)) / innerPx(st);
    st.range.min += shift; st.range.max += shift;
    applyRange(st);
  }
  // factor > 1 shows more prices (shorter candles). The price at screen height y stays put.
  function stretchPrice(st, factor, y) {
    if (!st.range || !(factor > 0)) return;
    st.bySwipe = false;
    const { min, max } = st.range, h = plotHeight(st);
    const k = (y - h * MARGINS.top) / innerPx(st);
    const at = max - k * (max - min), span = (max - min) * factor;
    st.range = { min: at - (1 - k) * span, max: at + k * span };
    applyRange(st);
  }
  const releaseAll = () => states.forEach(release);
  // Zooming fits the prices again, like the live market widget. A scale the
  // trader set on the price axis is kept; one left behind by a swipe is not.
  const fitOnZoom = (st) => { if (st.bySwipe) release(st); };

  /* ---------- Touch crosshair (only a long press can summon it) ---------- */
  // The chart does not report a crosshair set from code, so tell the listeners
  // ourselves: date label, OHLC readout and multi-chart sync depend on it.
  const notify = (st, param) => st.listeners.forEach((fn) => { try { fn(param); } catch (e) {} });
  function showCross(st, x, y) {
    if (!st.series) return;
    const ts = st.chart.timeScale();
    x = Math.max(0, Math.min(ts.width() - 1, x));
    y = Math.max(0, Math.min(plotHeight(st) - 1, y));
    const logical = ts.coordinateToLogical(x);
    if (logical == null) return;
    const i = Math.round(logical);
    const bar = st.series.dataByIndex(i, -1) || st.series.dataByIndex(i, 1);
    const price = st.series.coordinateToPrice(y);
    if (!bar || price == null) return;
    st.cross = { x, y };
    st.chart.setCrosshairPosition(price, bar.time, st.series);
    notify(st, { time: bar.time, logical: i, point: { x, y }, seriesData: new Map([[st.series, bar]]) });
  }
  function hideCross(st) {
    if (!st.cross) return;
    st.cross = null;
    st.chart.clearCrosshairPosition();
    notify(st, { seriesData: new Map() });
  }
  addEventListener('change', (e) => { if (e.target.id === 'sym') releaseAll(); }, true);
  addEventListener('click', (e) => {
    if (!e.target.closest) return;
    if (e.target.closest('button')) states.forEach(hideCross); // picking a tool clears the crosshair
    if (e.target.closest('#tfs, #fit')) releaseAll();
  }, true);

  /* ---------- Time scale ---------- */
  function view(st) {
    const ts = st.chart.timeScale(), r = ts.getVisibleLogicalRange(), w = ts.width();
    return r && w ? { ts, w, to: r.to, spacing: w / (r.to - r.from + 1) } : null;
  }
  const logicalAt = (v, x) => v.to + 0.5 - (v.w - 1 - x) / v.spacing;
  const xOf = (v, i) => v.w - 1 - (v.to + 0.5 - i) * v.spacing;
  // Zoom so that candle position `anchor` ends up at screen position x.
  function zoomTime(v, factor, anchor, x) {
    const low = Math.min(MIN_SPACING, v.spacing), high = Math.max(MAX_SPACING, v.spacing);
    const s = Math.max(low, Math.min(high, v.spacing * factor));
    const to = anchor - 0.5 + (v.w - 1 - x) / s;
    v.ts.setVisibleLogicalRange({ from: to - v.w / s + 1, to });
  }

  /* ---------- Per chart input ---------- */
  function bind(host) {
    const ac = new AbortController();
    const target = host.parentElement || host; // also catches the wheel over the drawing layer
    const on = (el, type, fn) => el.addEventListener(type, fn, { capture: true, passive: false, signal: ac.signal });
    const state = () => host._fxw;
    const local = (p) => {
      const r = host.getBoundingClientRect();
      return { x: p.clientX - r.left, y: p.clientY - r.top };
    };
    const onPriceAxis = (st, q) => q.x > st.chart.timeScale().width() && q.y < plotHeight(st);
    const onTimeAxis = (st, q) => q.y >= plotHeight(st);
    host.style.touchAction = 'none';

    let frame = 0, last = 0;
    let wheel = null;   // wheel zoom waiting for the next frame
    let g = null;       // current touch gesture
    let glide = null;   // motion after a flick
    let lastTap = 0;
    let holdTimer = 0;
    let swallow = false; // this touch is ours, not the chart's

    const clearHold = () => { clearTimeout(holdTimer); holdTimer = 0; };
    const stopGlide = () => { glide = null; busy = !!g; };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(step); };

    /* One view update per screen frame, so zoom and pan never fight. */
    function step(now) {
      frame = 0;
      const dt = Math.max(1, Math.min(40, now - (last || now - 16)));
      last = now;
      const st = state();
      if (!st) return;
      try {
        if (wheel) {
          const v = view(st), w = wheel;
          wheel = null;
          if (v) {
            // Ctrl/Cmd: under the cursor. Otherwise the last candle stays put.
            const lastBar = st.count - 1;
            let anchor = lastBar >= 0 && xOf(v, lastBar) >= 0 && xOf(v, lastBar) <= v.w ? lastBar : v.to;
            if (w.x != null) anchor = logicalAt(v, w.x);
            fitOnZoom(st);
            zoomTime(v, w.factor, anchor, w.x != null ? w.x : xOf(v, anchor));
          }
        }
        if (g && g.dirty) { g.dirty = false; moveGesture(st); }
        if (glide) {
          const v = view(st);
          if (v) {
            if (glide.vx) v.ts.scrollToPosition(v.ts.scrollPosition() - (glide.vx * dt) / v.spacing, false);
            panPrice(st, glide.vy * dt);
          }
          const k = Math.pow(INERTIA_FRICTION, dt / (1000 / 60));
          glide.vx *= k; glide.vy *= k;
          if (Math.hypot(glide.vx, glide.vy) < 0.02) stopGlide(); else schedule();
        }
      } catch (e) { stopGlide(); } // chart was removed
    }

    function moveGesture(st) {
      const v = view(st);
      if (!v) return;
      if (g.type === 'cross') {
        showCross(st, g.origin.x + g.now.x - g.anchor.x, g.origin.y + g.now.y - g.anchor.y);
      } else if (g.type === 'pan') {
        const dx = (g.now.x - g.done.x) * SWIPE_SPEED_X * g.ax;
        const dy = (g.now.y - g.done.y) * SWIPE_SPEED_Y * g.ay;
        g.done = g.now;
        if (dx) v.ts.scrollToPosition(v.ts.scrollPosition() - dx / v.spacing, false);
        panPrice(st, dy);
      } else if (g.type === 'axis') {
        const dy = g.now.y - g.done.y;
        g.done = g.now;
        stretchPrice(st, Math.exp(dy * AXIS_SENSITIVITY), plotHeight(st) / 2);
      } else if (g.type === 'pinch') {
        const a = g.done, b = g.now;
        g.done = b;
        // One zoom for any finger angle: candles follow the spread, prices auto-fit.
        if (b.gap !== a.gap) fitOnZoom(st);
        zoomTime(v, 1 + (b.gap / a.gap - 1) * PINCH_SENSITIVITY, logicalAt(v, a.x), b.x);
        panPrice(st, b.y - a.y); // only moves a scale set on the price axis
      }
    }

    /* Wheel and trackpad */
    on(target, 'wheel', (e) => {
      const st = state();
      if (!st || st.locked) return;
      stopGlide();
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // sideways trackpad scroll: the chart pans
      const q = local(e);
      if (onTimeAxis(st, q)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (onPriceAxis(st, q)) {
        if (lock(st)) stretchPrice(st, Math.exp(delta * ZOOM_SENSITIVITY), q.y);
        return;
      }
      const factor = Math.exp(-delta * ZOOM_SENSITIVITY) * (wheel ? wheel.factor : 1);
      wheel = { factor, x: e.ctrlKey || e.metaKey ? q.x : null };
      schedule();
    });

    /* Fingers */
    const pinchPoint = (touches) => {
      const a = local(touches[0]), b = local(touches[1]);
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    function startPinch(e) {
      const p = pinchPoint(e.touches);
      g = { type: 'pinch', done: p, now: p };
    }
    function startOne(st, t) {
      const q = local(t);
      if (onTimeAxis(st, q)) return; // the chart's own time-axis drag
      const type = onPriceAxis(st, q) ? 'axis' : 'wait';
      g = { type, start: performance.now(), from: q, done: q, now: q, samples: [] };
      if (type !== 'wait') return;
      if (st.cross) { g.origin = st.cross; g.anchor = q; return; } // drag it from anywhere
      const mine = g;
      holdTimer = setTimeout(() => {
        if (g !== mine || g.type !== 'wait' || st.locked) return;
        g.type = 'cross';
        g.origin = g.anchor = g.now;
        showCross(st, g.now.x, g.now.y);
        if (navigator.vibrate) navigator.vibrate(15);
      }, CROSSHAIR_HOLD_MS);
    }

    on(host, 'touchstart', (e) => {
      const st = state();
      const wasGliding = !!glide;
      stopGlide();
      clearHold(); // a second finger cancels the long press at once
      g = null;
      swallow = false;
      if (!st || st.locked) return; // a drawing is being moved
      // Keep plot touches away from the chart library, or its own 240ms
      // long press shows a crosshair while we are handling the swipe.
      const first = local(e.touches[0]);
      swallow = e.touches.length > 1 || !onTimeAxis(st, first);
      if (swallow) e.stopPropagation();
      busy = true;
      if (e.touches.length === 2) { hideCross(st); startPinch(e); }
      else if (e.touches.length === 1) {
        startOne(st, e.touches[0]);
        if (g) g.caught = wasGliding;
      }
    });

    on(host, 'touchmove', (e) => {
      const st = state();
      if (!g || !st || st.locked) return;
      if (g.type === 'pinch') {
        if (e.touches.length !== 2) return;
        g.now = pinchPoint(e.touches);
      } else {
        const q = local(e.touches[0]), now = performance.now();
        if (g.type === 'wait') {
          const dx = Math.abs(q.x - g.from.x), dy = Math.abs(q.y - g.from.y);
          g.now = q;
          if (Math.hypot(dx, dy) <= HOLD_SLOP_PX) return;
          clearHold(); // it is a swipe, so no crosshair
          if (st.cross) g.type = 'cross';
          else {
            // Mostly straight swipes stay on one axis; diagonal swipes move both.
            g.type = 'pan';
            g.ax = dy > dx * 2 ? 0 : 1;
            g.ay = dx > dy * 2 ? 0 : 1;
            if (g.ay && !st.range) {
              if (lock(st)) st.bySwipe = true; else g.ay = 0;
            }
            g.done = g.from; // count from where the finger landed: no lag behind it
          }
        }
        if (g.type === 'axis' && !st.range) {
          if (Math.abs(q.y - g.from.y) <= 5 || !lock(st)) return;
          g.done = g.from;
        }
        g.now = q;
        g.samples.push({ x: q.x, y: q.y, t: now });
        while (g.samples.length > 2 && now - g.samples[0].t > 100) g.samples.shift();
      }
      e.preventDefault(); e.stopPropagation();
      g.dirty = true;
      schedule();
    });

    function end(e) {
      const st = state();
      clearHold();
      // No emulated mouse events after our touches: they would show a crosshair.
      if (swallow && e.cancelable) e.preventDefault();
      if (g && st) {
        if (g.dirty) { g.dirty = false; moveGesture(st); }
        const s = g.samples, now = performance.now();
        if (g.type === 'pan' && e.type === 'touchend' && INERTIA_FRICTION && s.length > 1 && now - s[s.length - 1].t < 80) {
          const a = s[0], b = s[s.length - 1], span = Math.max(8, b.t - a.t);
          const cap = (n) => Math.max(-6, Math.min(6, n));
          glide = { vx: cap(((b.x - a.x) / span) * SWIPE_SPEED_X) * g.ax, vy: cap(((b.y - a.y) / span) * SWIPE_SPEED_Y) * g.ay };
          last = 0;
          schedule();
        }
        // A quick tap puts the crosshair away.
        if (g.type === 'wait' && e.type === 'touchend') hideCross(st);
        // Double-tap the price axis to fit the prices again.
        if (g.type === 'axis' && e.type === 'touchend' && Math.abs(g.now.y - g.from.y) <= 5 && now - g.start < 250) {
          if (now - lastTap < 350) release(st);
          lastTap = now;
        }
      }
      g = null;
      // One finger left after a pinch carries on as a swipe.
      if (st && !st.locked && e.touches.length === 1) {
        startOne(st, e.touches[0]);
        if (g) g.caught = true;
      }
      busy = !!g || !!glide;
    }
    on(host, 'touchend', end);
    on(host, 'touchcancel', end);
    on(host, 'contextmenu', (e) => e.preventDefault()); // no long-press menu

    /* Mouse: the chart pans sideways itself; add up/down pan and price-axis stretch. */
    on(host, 'pointerdown', (e) => {
      const st = state();
      if (!st || st.locked || e.pointerType !== 'mouse' || e.button !== 0) return;
      stopGlide();
      const q = local(e), axis = onPriceAxis(st, q);
      if (onTimeAxis(st, q) || (!axis && !st.range)) return;
      let prev = q.y;
      const move = (ev) => {
        if (st.locked) return;
        if (!(ev.buttons & 1)) return up();
        const y = local(ev).y;
        if (axis) {
          if (!st.range && (Math.abs(y - q.y) <= 3 || !lock(st))) return;
          stretchPrice(st, Math.exp((y - prev) * AXIS_SENSITIVITY), plotHeight(st) / 2);
        } else panPrice(st, y - prev);
        prev = y;
      };
      const up = () => {
        removeEventListener('pointermove', move, true);
        removeEventListener('pointerup', up, true);
        removeEventListener('pointercancel', up, true);
      };
      addEventListener('pointermove', move, true);
      addEventListener('pointerup', up, true);
      addEventListener('pointercancel', up, true);
    });

    on(host, 'dblclick', (e) => {
      const st = state();
      if (st && onPriceAxis(st, local(e))) release(st);
    });

    return () => { ac.abort(); clearHold(); cancelAnimationFrame(frame); busy = false; };
  }

  function createChart(el, options) {
    const chart = LC.createChart(el, options);
    const st = { host: el, chart, series: null, lines: [], range: null, count: 0, step: 0, locked: false, cross: null, listeners: [] };
    for (let i = states.length - 1; i >= 0; i--) if (!states[i].host.isConnected) states.splice(i, 1);
    states.push(st);

    // Other files switch scrolling off and on while a drawing is dragged.
    const applyOptions = chart.applyOptions.bind(chart);
    chart.applyOptions = (o) => {
      const next = Object.assign({}, o);
      if ('handleScroll' in next) {
        st.locked = next.handleScroll === false;
        next.handleScroll = st.locked ? false : SCROLL;
      }
      if ('handleScale' in next) next.handleScale = next.handleScale === false ? false : SCALE;
      applyOptions(next);
    };
    chart.applyOptions({
      handleScroll: true,
      handleScale: true,
      kineticScroll: { touch: false, mouse: false },
      timeScale: { barSpacing: DEFAULT_SPACING, minBarSpacing: MIN_SPACING },
      rightPriceScale: { scaleMargins: MARGINS },
    });

    if (el._fxwDestroy) el._fxwDestroy();
    el._fxw = st;
    el._fxwDestroy = bind(el);

    const onCross = chart.subscribeCrosshairMove.bind(chart);
    chart.subscribeCrosshairMove = (fn) => { st.listeners.push(fn); onCross(fn); };

    const remove = chart.remove.bind(chart);
    chart.remove = () => {
      if (el._fxw === st) { el._fxwDestroy(); el._fxw = el._fxwDestroy = null; }
      const i = states.indexOf(st);
      if (i >= 0) states.splice(i, 1);
      remove();
    };

    const addCandles = chart.addCandlestickSeries.bind(chart);
    chart.addCandlestickSeries = (opts) => {
      const series = addCandles(opts);
      st.series = series;
      const setData = series.setData.bind(series);
      let newest = 0;
      series.setData = (data) => {
        const n = data.length;
        const gap = n > 1 ? Math.min(...data.slice(-20).map((b, i, a) => (i ? b.time - a[i - 1].time : Infinity))) : 0;
        const inView = !st.range || data.slice(-1000).some((b) => b.high >= st.range.min && b.low <= st.range.max);
        if (st.range && (!inView || (gap && st.step && gap !== st.step))) release(st);
        if (gap) st.step = gap;
        st.count = n;
        newest = n ? data[n - 1].time : 0;
        setData(data);
      };
      const update = series.update.bind(series);
      series.update = (bar) => {
        update(bar);
        if (newest && bar.time > newest) st.count++;
        newest = Math.max(newest, bar.time);
      };
      return series;
    };
    const addLine = chart.addLineSeries.bind(chart);
    chart.addLineSeries = (opts) => {
      const line = addLine(opts);
      st.lines.push(line);
      if (st.range) line.applyOptions({ autoscaleInfoProvider: hidden });
      return line;
    };
    const removeSeries = chart.removeSeries.bind(chart);
    chart.removeSeries = (s) => { st.lines = st.lines.filter((l) => l !== s); removeSeries(s); };

    const ts = chart.timeScale();
    const subscribe = ts.subscribeVisibleLogicalRangeChange.bind(ts);
    ts.subscribeVisibleLogicalRangeChange = (handler) => {
      let timer = 0;
      // Fetch history while the chart is at rest, not in the middle of a swipe.
      const idle = () => {
        if (busy) { timer = setTimeout(idle, 200); return; }
        let r = null;
        try { r = ts.getVisibleLogicalRange(); } catch (e) { return; }
        if (r && r.from >= 20 && r.from < PREFETCH) handler({ from: r.from - PREFETCH, to: r.to });
      };
      subscribe((range) => {
        handler(range);
        clearTimeout(timer);
        timer = setTimeout(idle, 200);
      });
    };
    return chart;
  }

  global.LightweightCharts = Object.assign({}, LC, { createChart });
})(window);
