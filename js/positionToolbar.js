import { openModal } from './positionModal.js';

/* Reuses the floating #sel-bar (lock, delete, clone); its gear opens the position modal. */
export function initToolbar(getSelected) {
  new MutationObserver(() => {
    const gear = document.querySelector('#sel-bar button[title="Settings"]');
    if (!gear || gear.dataset.pos) return;
    gear.dataset.pos = '1';
    const fallback = gear.onclick;
    gear.onclick = (e) => {
      const sel = getSelected();
      if (sel) openModal(sel); else fallback?.call(gear, e);
    };
  }).observe(document.getElementById('grid-wrap'), { childList: true, subtree: true });
}
