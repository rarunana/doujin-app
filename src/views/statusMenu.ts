// ボタンの横に出る小さなメニュー。
// ・頒布物の状態を選ぶメニュー(標準のリストボックスは iPhone で選択肢の色を付けられないため、独自に作る。
//   選択肢の並びと色はいつも同じ(売り切れ=赤、見送り=黄)で、今の状態に ✓ を付けるだけ)
// ・マップの「順番」メニュー(計算・編集)

import type { ItemStatus } from '../types.js';
import { STATUS_LABEL } from '../types.js';

const ORDER: ItemStatus[] = ['todo', 'bought', 'soldout', 'skip'];
const MENU_WIDTH = 168;

let closeCurrent: (() => void) | null = null;

/** ボタンの横にメニューを出す。選んだ項目(data-pick の値)を onPick に渡す。外をタップすると閉じる */
function openMenu(anchor: HTMLElement, itemsHtml: string, onPick: (value: string) => void): void {
  closeCurrent?.();

  const layer = document.createElement('div');
  layer.className = 'menu-layer';
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = itemsHtml;
  layer.appendChild(menu);
  document.body.appendChild(layer);

  // ボタンの右端にそろえ、下に入らなければ上に出す
  const r = anchor.getBoundingClientRect();
  const h = menu.offsetHeight;
  const left = Math.min(Math.max(8, r.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8);
  const below = r.bottom + 4 + h <= window.innerHeight - 8;
  menu.style.left = `${left}px`;
  menu.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - 4 - h)}px`;

  const close = (): void => {
    layer.remove();
    window.removeEventListener('scroll', close, true);
    window.removeEventListener('resize', close);
    document.removeEventListener('keydown', onKey);
    if (closeCurrent === close) closeCurrent = null;
    anchor.focus({ preventScroll: true });
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  closeCurrent = close;

  layer.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pick]');
    if (item?.disabled) return;
    close();
    if (item) onPick(item.dataset.pick!);
  });
  window.addEventListener('scroll', close, true);
  window.addEventListener('resize', close);
  document.addEventListener('keydown', onKey);
  menu.querySelector<HTMLElement>('[aria-checked=true], [data-pick]:not(:disabled)')?.focus({ preventScroll: true });
}

export function openStatusMenu(anchor: HTMLElement, current: ItemStatus, onPick: (s: ItemStatus) => void): void {
  openMenu(
    anchor,
    ORDER.map(
      (s) => `
      <button type="button" role="menuitemradio" class="menu-item m-${s}" data-pick="${s}" aria-checked="${s === current}">
        <span class="m-check" aria-hidden="true">${s === current ? '✓' : ''}</span>${STATUS_LABEL[s]}
      </button>`,
    ).join(''),
    (v) => {
      if (v !== current) onPick(v as ItemStatus);
    },
  );
}

/** 項目を並べただけのメニュー(label は HTML として入れるので、呼ぶ側でエスケープする) */
export function openActionMenu(anchor: HTMLElement, items: { value: string; label: string; disabled?: boolean }[], onPick: (value: string) => void): void {
  openMenu(
    anchor,
    items
      .map(
        (it) =>
          `<button type="button" role="menuitem" class="menu-item" data-pick="${it.value}"${it.disabled ? ' disabled' : ''}><span class="m-check" aria-hidden="true"></span>${it.label}</button>`,
      )
      .join(''),
    onPick,
  );
}
