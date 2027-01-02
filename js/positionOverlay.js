import { toState, calc, normalize } from './math.js';
import { initToolbar } from './positionToolbar.js';

const tools = window.FXWTools;
let selected = null;
const isPos = (d) => d.k === 'long_pos' || d.k === 'short_pos';
const money = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);

function pill(g, cx, y, lines, color, above) {
  g.font = '700 11px "JetBrains Mono", monospace';
  const w = Math.max(...lines.map((t) => g.measureText(t).width)) + 14, h = lines.length * 15 + 5;
  const top = above ? y - h - 4 : y + 4;
  g.fillStyle = color; g.beginPath();
  if (g.roundRect) g.roundRect(cx - w / 2, top, w, h, 4); else g.rect(cx - w / 2, top, w, h);
  g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((t, i) => g.fillText(t, cx, top + 10 + i * 15));
}

function render(g, d, m, dec) {
  const sym = g.canvas.parentElement.querySelector('.pane-ohlc strong')?.textContent || '';
  const auto = /^USD(JPY|CHF|CAD)/.test(sym) ? 1 / d.a.p : 1;
  const s = toState(d, dec, auto), bar = m.c[m.c.length - 1], r = calc(s, bar.c);
  const live = s.showLivePnL && bar.t >= s.entryTime, long = s.direction === 'long';
  const x1 = m.X(m.Ix(s.entryTime));
  const width = Math.max(m.X(m.Ix(s.endTime)) - x1, 70), x2 = x1 + width, cx = x1 + width / 2;
  const yE = m.Y(s.entryPrice), yT = m.Y(s.targetPrice), yS = m.Y(s.stopPrice), yA = m.Y(r.activePrice);
  const zone = (y, color, alpha) => {
    g.globalAlpha = alpha; g.fillStyle = color;
    g.fillRect(x1, Math.min(yE, y), width, Math.abs(y - yE)); g.globalAlpha = 1;
  };
  const line = (ax, ay, bx, by, w) => { g.lineWidth = w; g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke(); };
  g.save(); g.setLineDash([]); g.strokeStyle = s.lineColor;
  zone(yT, s.profitColor, 0.2); zone(yS, s.stopColor, 0.2);
  line(x1, yE, x2, yE, 1);
  const pnlColor = !live || r.openPnL >= 0 ? s.profitColor : s.stopColor;
  if (live) {
    zone(yA, pnlColor, 0.38);
    g.setLineDash([4, 4]); line(x1, yE, x2, yA, 1.5); g.setLineDash([]);
  }
  pill(g, cx, yT, [`Target: ${s.targetPrice.toFixed(dec)} (${r.profitPercent.toFixed(2)}%) ${r.profitTicks}, Amount: ${money(r.targetAmount)}`], s.profitColor, long);
  pill(g, cx, yS, [`Stop: ${s.stopPrice.toFixed(dec)} (${r.stopPercent.toFixed(2)}%) ${r.stopTicks}, Amount: ${money(r.stopAmount)}`], s.stopColor, !long);
  pill(g, cx, yE, [`Open PnL: ${money(live ? r.openPnL : 0)}, Qty: ${r.qty.toFixed(r.qty < 10 ? 4 : 2)}`, `Risk/reward ratio: ${r.rrRatio.toFixed(2)}`], pnlColor, long);
  g.restore();
  return { d, s, dec, x1, x2, yE, yT, yS, pw: m.pw, ph: m.ph };
}

/* Runs after pro-app finishes its frame: handles and price tags sit on top, unclipped. */
function finish(g) {
  const items = g._pos; g._pos = null;
  const id = g._sel; g._sel = null;
  if (selected?.cv === g.canvas) selected = null;
  const it = items.get(id);
  if (!it) return;
  selected = { ...it, cv: g.canvas };
  const { d, s, dec, x1, x2, yE, yT, yS, pw, ph } = it;
  g.save(); g.setLineDash([]); g.textBaseline = 'middle'; g.textAlign = 'center';
  g.font = '700 10px "JetBrains Mono", monospace';
  for (const [y, price, color] of [[yT, s.targetPrice, s.profitColor], [yE, s.entryPrice, s.lineColor], [yS, s.stopPrice, s.stopColor]]) {
    if (y < 0 || y > ph) continue;
    const w = g.canvas.clientWidth - pw;
    g.fillStyle = color; g.fillRect(pw, y - 9, w, 18);
    g.fillStyle = '#fff'; g.fillText(price.toFixed(dec), pw + w / 2, y);
  }
  if (!d.locked && !document.querySelector('[title="Lock All Drawings"].on')) {
    g.fillStyle = '#fff'; g.strokeStyle = '#2962FF'; g.lineWidth = 2;
    for (const [x, y, round] of [[x1, yT], [x1, yS], [x1, yE, true], [x2, yE]]) {
      g.beginPath();
      if (round) g.arc(x, y, 6.5, 0, Math.PI * 2); else g.rect(x - 6, y - 6, 12, 12);
      g.fill(); g.stroke();
    }
  }
  g.restore();
}

const prior = tools.drawShape;
tools.drawShape = (g, d, m, dec, pw, ph) => {
  const waiting = d.a.t < m.c?.[0]?.t;
  if (!isPos(d) || !m.c?.length || waiting) return prior(g, d, m, dec, pw, ph);
  normalize(d, dec);
  /* Invisible pass keeps the anchor layer's node selection working. */
  g.save(); g.globalAlpha = 0; prior(g, d, m, dec, pw, ph); g.restore();
  if (!g._posPatched) {
    g._posPatched = true;
    const fill = g.fillRect.bind(g);
    g.fillRect = (x, y, w, h) => {
      if (w === 10 && h === 10 && g.fillStyle === '#ffffff') {
        g._pos?.forEach((it, key) => {
          if ([it.yE, it.yT, it.yS].some((v) => Math.abs(v - y - 5) < 1)) g._sel = key;
        });
      }
      fill(x, y, w, h);
    };
  }
  if (!g._pos) { g._pos = new Map(); queueMicrotask(() => finish(g)); }
  g._pos.set(d.id, render(g, d, m, dec));
};

initToolbar(() => selected);
window.dispatchEvent(new Event('resize'));
