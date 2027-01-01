/* FXWINNERS touch drag: fast, frame-synced panning in both directions.
   Load AFTER js/fxw-anchor.js, BEFORE js/pro-app.js.
   Only moves the view; drawings and their saved time/price are never touched. */
(function (global) {
  const LC = global.LightweightCharts;
  if (!LC) return;

  const SPEED_X = 3;      // sideways: times faster than your finger
  const SPEED_Y = 2;      // up and down: times faster than your finger
  const SMOOTH_MS = 22;   // easing between touch samples; higher = softer, laggier
  const DECAY_MS = 450;   // higher = longer glide
  const DECAY_Y_MS = 150; // shorter glide up and down, so candles stay on screen
  const MAX_BOOST = 2;    // extra sideways distance for hard flicks
  const PREFETCH = 1200;  // candles left off-screen before older history is fetched

  const states = [];
  let touching = false, frame = 0, last = 0, m = null; // m = the motion in progress
  const stop = () => { cancelAnimationFrame(frame); frame = 0; m = null; };
  addEventListener('pointerdown', stop, true);
  addEventListener('wheel', stop, { capture: true, passive: true });

  /* ---------- Price range (up and down) ---------- */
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
  const apply = (st) => st.series.applyOptions({
    autoscaleInfoProvider: () => (st.range ? { priceRange: { minValue: st.range.min, maxValue: st.range.max } } : null),
  });
  // Take the range on screen right now, so nothing jumps when dragging starts.
  function lock(st) {
    const scale = st.chart.priceScale('right');
    if (st.range && scale.options().autoScale) return true;
    const h = st.host.clientHeight - st.chart.timeScale().height();
    const mg = scale.options().scaleMargins;
    const max = st.series.coordinateToPrice(h * mg.top), min = st.series.coordinateToPrice(h * (1 - mg.bottom));
    if (max == null || min == null || !(max > min)) return false;
    st.range = { min, max, px: h * (1 - mg.top - mg.bottom) };
    apply(st);
    st.lines.forEach((l) => l.applyOptions({ autoscaleInfoProvider: hidden }));
    scale.applyOptions({ autoScale: true });
    return true;
  }
  // A new market or timeframe goes back to automatic price scaling.
  const releaseAll = () => { stop(); states.forEach(release); };
  addEventListener('change', (e) => { if (e.target.id === 'sym') releaseAll(); }, true);
  addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#tfs, #fit')) releaseAll(); }, true);

  /* ---------- One animation loop: exactly one view update per screen frame ---------- */
  function run() {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }
  function step(now) {
    frame = 0;
    if (!m) return;
    const dt = Math.max(1, Math.min(40, now - last));
    last = now;
    if (!m.held) { // glide after the finger lifts
      m.tx += m.vx * dt; m.ty += m.vy * dt;
      const k = Math.exp(-dt / DECAY_MS);
      m.vx *= k; m.vy *= Math.exp(-dt / DECAY_Y_MS);
    }
    const ease = 1 - Math.exp(-dt / SMOOTH_MS);
    const dx = (m.tx - m.x) * ease, dy = (m.ty - m.y) * ease;
    m.x += dx; m.y += dy;
    try {
      const st = m.st, ts = st.chart.timeScale();
      if (dx) {
        const r = ts.getVisibleLogicalRange();
        if (r && dx > 0 && r.from < -10) { m.tx = m.x; m.vx = 0; } // no candles left yet
        else ts.scrollToPosition(ts.scrollPosition() - dx / ts.options().barSpacing, false);
      }
      if (dy && st.range) {
        const shift = (dy * (st.range.max - st.range.min)) / st.range.px;
        st.range.min += shift; st.range.max += shift;
        apply(st);
      }
    } catch (e) { return stop(); } // chart was removed
    const settled = Math.abs(m.tx - m.x) < 0.3 && Math.abs(m.ty - m.y) < 0.3;
    if (!m.held && settled && Math.hypot(m.vx, m.vy) < 0.03) return stop();
    frame = requestAnimationFrame(step);
  }

  /* ---------- Touch input ---------- */
  function bind(host) {
    let g = null;
    const on = (type, fn) => host.addEventListener(type, fn, { capture: true, passive: false });
    on('touchstart', (e) => {
      stop();
      touching = true;
      g = null;
      const st = host._fxw;
      if (e.touches.length !== 1 || !st) return;
      const t = e.touches[0], r = host.getBoundingClientRect(), ts = st.chart.timeScale();
      // Ignore the price and time axes, and touches that are moving a drawing.
      if (t.clientX - r.left > ts.width() || t.clientY - r.top > r.height - ts.height()) return;
      const scroll = st.chart.options().handleScroll;
      if (!scroll || scroll.horzTouchDrag === false) return;
      g = { st, start: performance.now(), x: t.clientX, y: t.clientY, moved: false, samples: [] };
    });
    on('touchmove', (e) => {
      if (!g) return;
      if (e.touches.length !== 1) { g = null; stop(); return; } // pinch stays with the chart
      const t = e.touches[0], now = performance.now();
      if (!g.moved) {
        const dx = Math.abs(t.clientX - g.x), dy = Math.abs(t.clientY - g.y);
        if (Math.hypot(dx, dy) <= 5) return;
        if (now - g.start > 240) { g = null; return; } // long press is the crosshair
        // Mostly straight swipes stay on one axis; diagonal swipes move both.
        g.ax = dy > dx * 2 ? 0 : 1;
        g.ay = dx > dy * 2 ? 0 : 1;
        if (g.ay && !lock(g.st)) g.ay = 0;
        g.moved = true;
        g.x = t.clientX; g.y = t.clientY;
        m = { st: g.st, held: true, x: 0, y: 0, tx: 0, ty: 0, vx: 0, vy: 0 };
      }
      // This file is the only thing moving the chart, so frames never fight.
      e.preventDefault(); e.stopPropagation();
      if (!m) return;
      m.tx = (t.clientX - g.x) * SPEED_X * g.ax;
      m.ty = (t.clientY - g.y) * SPEED_Y * g.ay;
      g.samples.push({ x: t.clientX, y: t.clientY, t: now });
      while (g.samples.length > 2 && now - g.samples[0].t > 100) g.samples.shift();
      run();
    });
    const end = (e) => {
      touching = e.touches.length > 0;
      if (m && g && g.moved) {
        m.held = false;
        const s = g.samples, a = s[0], b = s[s.length - 1];
        // No glide if the finger rested before lifting.
        if (e.type === 'touchend' && s.length > 1 && performance.now() - b.t < 80) {
          const span = Math.max(8, b.t - a.t);
          const vx = (b.x - a.x) / span, vy = (b.y - a.y) / span;
          const boost = Math.min(MAX_BOOST, Math.max(1, Math.abs(vx)));
          const cap = (v) => Math.max(-20, Math.min(20, v));
          m.vx = cap(vx * SPEED_X * boost) * g.ax;
          m.vy = cap(vy) * g.ay;
        }
        run();
      }
      g = null;
    };
    on('touchend', end);
    on('touchcancel', end);
    // Double-tap the price axis to return to automatic price scaling.
    host.addEventListener('dblclick', (e) => {
      const st = host._fxw;
      if (st && e.clientX - host.getBoundingClientRect().left > st.chart.timeScale().width()) release(st);
    }, true);
  }

  function createChart(el, options) {
    const chart = LC.createChart(el, options);
    // The built-in glide is replaced by the one above, so they cannot fight.
    chart.applyOptions({ kineticScroll: { touch: false, mouse: false } });

    const st = { host: el, chart, series: null, lines: [], range: null, step: 0 };
    for (let i = states.length - 1; i >= 0; i--) if (!states[i].host.isConnected) states.splice(i, 1);
    states.push(st);
    if (!el._fxw) bind(el);
    el._fxw = st;

    const addCandles = chart.addCandlestickSeries.bind(chart);
    chart.addCandlestickSeries = (opts) => {
      const series = addCandles(opts);
      st.series = series;
      const setData = series.setData.bind(series);
      series.setData = (data) => {
        const n = data.length;
        const gap = n > 1 ? Math.min(...data.slice(-20).map((b, i, a) => (i ? b.time - a[i - 1].time : Infinity))) : 0;
        const inView = !st.range || data.slice(-1000).some((b) => b.high >= st.range.min && b.low <= st.range.max);
        if (st.range && (!inView || (gap && st.step && gap !== st.step))) release(st);
        if (gap) st.step = gap;
        setData(data);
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
        if (touching || frame) { timer = setTimeout(idle, 200); return; }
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
