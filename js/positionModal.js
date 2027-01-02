import { snap } from './math.js';

const FIELDS = [
  ['entryPrice', 'Entry price'], ['targetPrice', 'Target price'], ['stopPrice', 'Stop price'],
  ['accountSize', 'Account size ($)'], ['riskType', 'Risk type'], ['riskValue', 'Risk value'],
  ['lotSizeOverride', 'Quantity override'], ['pointValue', '$ per 1.0 move per unit'],
  ['profitColor', 'Profit color'], ['stopColor', 'Stop color'], ['lineColor', 'Line color'], ['showLivePnL', 'Show live PnL'],
];
const bar = (title) => document.querySelector(`#sel-bar button[title="${title}"]`);
/* pro-app keeps save and undo private, so drive them through its own controls. */
function checkpoint(d) {
  const i = document.querySelector('#sel-bar input[type=color]'), had = d.col;
  i?.onchange?.();
  if (had === undefined) delete d.col;
}
function persist() {
  const toggle = () => (bar('Lock') || bar('Unlock'))?.click();
  toggle(); toggle();
}

export function openModal({ d, s, dec }) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pos-modal';
  const locked = d.locked || document.querySelector('[title="Lock All Drawings"].on');
  dlg.innerHTML = `<form method="dialog"><h3>${s.direction === 'long' ? 'Long' : 'Short'} position</h3>${FIELDS.map(([k, label]) => {
    if (k === 'riskType') return `<label>${label}<select name="${k}"><option value="percent">Percent</option><option value="currency">Dollars</option></select></label>`;
    const type = k.endsWith('Color') ? 'color' : k === 'showLivePnL' ? 'checkbox' : 'number';
    return `<label>${label}<input name="${k}" type="${type}" step="any"></label>`;
  }).join('')}<p>${locked ? 'Unlock the drawing to edit it.' : ''}</p>
  <menu><button value="cancel" formnovalidate>Cancel</button><button value="ok" ${locked ? 'disabled' : ''}>Apply</button></menu></form>`;
  document.getElementById('app').append(dlg);
  const el = dlg.querySelector('form').elements;
  FIELDS.forEach(([k]) => {
    if (k === 'showLivePnL') el[k].checked = s[k];
    else el[k].value = /Price$/.test(k) ? s[k].toFixed(dec) : s[k] ?? '';
  });
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
  dlg.addEventListener('close', () => {
    if (dlg.returnValue === 'ok') {
      checkpoint(d);
      const num = (k, old) => (el[k].value !== '' && +el[k].value > 0 ? +el[k].value : old);
      d.a = { ...d.a, p: snap(num('entryPrice', s.entryPrice), dec) };
      d.tp = { ...d.tp, p: num('targetPrice', s.targetPrice) };
      d.sl = { ...d.sl, p: num('stopPrice', s.stopPrice) };
      d.accountSize = num('accountSize', s.accountSize);
      d.riskValue = num('riskValue', s.riskValue);
      d.riskType = el.riskType.value;
      d.lotSizeOverride = num('lotSizeOverride', null);
      if (+el.pointValue.value !== s.pointValue) d.pointValue = num('pointValue', undefined);
      ['profitColor', 'stopColor', 'lineColor'].forEach((k) => (d[k] = el[k].value));
      d.showLivePnL = el.showLivePnL.checked;
      window.dispatchEvent(new Event('resize'));
      persist();
    }
    dlg.remove();
  });
  dlg.showModal();
}
