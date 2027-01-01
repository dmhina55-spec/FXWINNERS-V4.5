/* FXWINNERS touch swipe: momentum follows swipe speed, and older candles
   load before you reach them. Load AFTER js/fxw-anchor.js, BEFORE js/pro-app.js.
   Only scrolls the time scale; drawings and their anchors are never touched. */
(function (global) {
  const LC = global.LightweightCharts;
  if (!LC) return;

  const PREFETCH = 1200;  // candles left off-screen before older history is fetched
  const DRAG_SPEED = 3;   // candles move this many times faster than your finger
  const DECAY_MS = 450;   // higher = longer glide
  const MAX_BOOST = 2;    // extra distance multiplier for fast flicks
  const MAX_SPEED = 20;   // px per ms

  let touching = false, frame = 0;
  const stop = () => { cancelAnimationFrame(frame); frame = 0; };
  addEventListener('pointerdown', stop, true);
  addEventListener('wheel', stop, { capture: true, passive: true });

  function fling(chart, speed) {
    const boost = Math.min(MAX_BOOST, Math.max(1, Math.abs(speed)));
    let v = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, speed * DRAG_SPEED * boost));
    let last = performance.now();
    const step = (now) => {
      const dt = Math.max(0, Math.min(40, now - last));
      last = now;
      try {
        const ts = chart.timeScale();
        const range = ts.getVisibleLogicalRange();
        if (!range || (v > 0 && range.from < -10)) return stop(); // no candles left yet
        ts.scrollToPosition(ts.scrollPosition() - (v * dt) / ts.options().barSpacing, false);
      } catch (e) { return stop(); } // chart was removed
      v *= Math.exp(-dt / DECAY_MS);
      if (Math.abs(v) < 0.03) return stop();
      frame = requestAnimationFrame(step);
    };
    stop();
    frame = requestAnimationFrame(step);
  }

  function bind(host) {
    let g = null, dragFrame = 0;
    // Runs after the library's own 1x drag and before the screen is painted.
    const drag = () => {
      dragFrame = 0;
      if (!g || !g.moved) return;
      try {
        const ts = g.chart.timeScale();
        ts.scrollToPosition(g.from - ((g.now - g.x) * DRAG_SPEED) / ts.options().barSpacing, false);
      } catch (e) {} // chart was removed
    };
    const on = (type, fn) => host.addEventListener(type, fn, { capture: true, passive: true });
    on('touchstart', (e) => {
      stop();
      touching = true;
      g = null;
      const chart = host._fxwChart;
      if (e.touches.length !== 1 || !chart) return;
      const t = e.touches[0], r = host.getBoundingClientRect(), ts = chart.timeScale();
      // Ignore the price and time axes, and touches that are moving a drawing.
      if (t.clientX - r.left > ts.width() || t.clientY - r.top > r.height - ts.height()) return;
      const scroll = chart.options().handleScroll;
      if (!scroll || scroll.horzTouchDrag === false) return;
      g = { chart, start: performance.now(), x: t.clientX, y: t.clientY, moved: false, samples: [], from: ts.scrollPosition(), now: t.clientX };
    });
    on('touchmove', (e) => {
      if (!g) return;
      if (e.touches.length !== 1) { g = null; return; }
      const t = e.touches[0], now = performance.now();
      const dx = Math.abs(t.clientX - g.x), dy = Math.abs(t.clientY - g.y);
      if (!g.moved && Math.hypot(dx, dy) > 5) {
        // A long press is the crosshair, a vertical swipe is not a history scroll.
        if (now - g.start > 240 || dy > dx) { g = null; return; }
        g.moved = true;
      }
      g.now = t.clientX;
      if (g.moved && !dragFrame) dragFrame = requestAnimationFrame(drag);
      g.samples.push({ x: t.clientX, t: now });
      while (g.samples.length > 2 && now - g.samples[0].t > 100) g.samples.shift();
    });
    const end = (e) => {
      touching = e.touches.length > 0;
      const s = g && g.samples;
      if (dragFrame) { cancelAnimationFrame(dragFrame); drag(); }
      if (e.type === 'touchend' && !touching && g && g.moved && s.length > 1) {
        const a = s[0], b = s[s.length - 1];
        const speed = (b.x - a.x) / Math.max(1, b.t - a.t);
        // No glide if the finger rested before lifting.
        if (performance.now() - b.t < 80 && Math.abs(speed) > 0.15) fling(g.chart, speed);
      }
      g = null;
    };
    on('touchend', end);
    on('touchcancel', end);
  }

  function createChart(el, options) {
    const chart = LC.createChart(el, options);
    // The built-in glide is replaced by the one above, so they cannot fight.
    chart.applyOptions({ kineticScroll: { touch: false, mouse: false } });
    if (!el._fxwChart) bind(el);
    el._fxwChart = chart;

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
