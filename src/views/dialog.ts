// 共通ダイアログ。ふつうは画面下からせり上がる。
// anchor を渡すと、そのボタンの位置から開く小窓(ポップアップ)になる(右上の「⋯」メニュー)。

const dlg = (): HTMLDialogElement => document.getElementById('dlg') as HTMLDialogElement;

/** 指で操作する端末(スマホ・タブレット)か。入力欄に自動で入るとキーボードが開いてしまうので、その判定に使う */
export const isTouch = (): boolean => window.matchMedia('(pointer: coarse)').matches;

/** PC のときだけ入力欄に入る(スマホではキーボードが開いて画面が狭くなるため、触るまで入らない) */
export function focusOnDesktop(el: HTMLElement | null | undefined, opts?: FocusOptions): void {
  if (el && !isTouch()) el.focus(opts);
}

export interface DialogOptions {
  /** このボタンの位置から開く(右端・上端をそろえる) */
  anchor?: HTMLElement;
}

export function openDialog(html: string, onReady: (root: HTMLDialogElement) => void, opts: DialogOptions = {}): void {
  const d = dlg();
  d.innerHTML = html;
  d.classList.toggle('pop', !!opts.anchor);
  if (opts.anchor) placeAt(d, opts.anchor);
  if (!d.open) d.showModal();
  d.scrollTop = 0; // 前に開いたダイアログのスクロール位置を引き継がない
  // 開いたときに最初の入力欄へ自動で入らないようにする(スマホでキーボードが開くため)
  if (isTouch()) {
    d.tabIndex = -1;
    d.focus({ preventScroll: true });
  }
  onReady(d);
}

/** 小窓の位置: ボタンの右上の角に、小窓の右上の角を重ねる(閉じる ✕ がボタンと同じ場所に来る) */
function placeAt(d: HTMLDialogElement, anchor: HTMLElement): void {
  const r = anchor.getBoundingClientRect();
  d.style.setProperty('--pop-top', `${Math.max(4, r.top)}px`);
  d.style.setProperty('--pop-right', `${Math.max(4, window.innerWidth - r.right)}px`);
  d.style.setProperty('--pop-btn', `${r.height}px`);
}

export function closeDialog(): void {
  const d = dlg();
  if (d.open) d.close();
  d.innerHTML = '';
  d.classList.remove('pop');
}

/** 画面下に短いお知らせを出す */
export function toast(msg: string): void {
  document.querySelectorAll('.toast').forEach((t) => t.remove()); // 前のお知らせは消す
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

/** ファイルを端末に保存する(ダウンロード) */
export function download(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function val(root: ParentNode, selector: string): string {
  const el = root.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector);
  return el ? el.value.trim() : '';
}
