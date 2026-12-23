// マップ画面: 会場図の上にサークルのピンを表示する。
// ・指2本(ピンチ)/ホイール/ボタンで拡大縮小、ドラッグで移動、ダブルタップで拡大
// ・ピンをタップすると、そのサークルのカード(チェックもできる)を下に表示
// ・会場図は会場データ(マス目)。マス目を描いて表示し、配置番号からピンの位置を決める
// ・「ピンを置く」モード: 会場データに無い番号のサークルだけ、地図をタップして手で置ける。ピンはドラッグで動かせる
//   会場データは1日に何枚も持てる(シート)。上のタブで切り替え、サークルは配置番号が見つかったシートに出る
// ・動線(「動線」をオン): 回る順番の番号をピンに出し、まだ買っていないサークルを順に結ぶ線を描く。
//   線は最後に買い終わったサークル(無ければスタート地点)から始まり、次に行くサークルを強調する。
//   距離は通路に沿って測る(計算は C++ / WebAssembly。src/route/)
//
// 画面全体は状態が変わるたびに描き直されるが、この画面の要素は作り直さずに付け替える
// (会場図の描き直しや、拡大・移動の状態が失われるのを防ぐため)。

import {
  deleteGrid,
  getGrids,
  itemsOf,
  reorderGrids,
  setCirclePos,
  setFilter,
  setSheetPref,
  setView,
  sheetPref,
  state,
} from '../store.js';
import type { CircleRec, GridRec } from '../types.js';
import { drawFits } from '../venueDraw.js';
import { buildGridIndex, CELL_PX, gridFromTokens, renderGridSvg, resolveGrid, spaceCount } from '../venueGrid.js';
import type { GridIndex, ResolvedGrid } from '../venueGrid.js';
import { compareSpace, esc, spaceLabel } from '../util.js';
import { toast } from './dialog.js';
import { openActionMenu } from './statusMenu.js';
import { blocksHtml, exportGridCsv, issuesHtml, openBlockRename, openGridPicker } from './gridDialogs.js';
import { routeMapFromGrid } from '../route/build.js';
import type { RouteMap } from '../route/build.js';
import { parseStartKey, remaining } from '../route/plan.js';
import type { PlanInput, RemainingRoute } from '../route/plan.js';
import { distText, openRouteEditDialog, openRoutePlanDialog } from './routeView.js';
import { isDone, renderCircle } from './mainView.js';

interface Viewport {
  s: number; // 拡大率(画像1pxが画面で何px か)
  tx: number; // 画像の左上の画面上の位置
  ty: number;
  fitted: boolean; // 合わせた表示のままか(画面の大きさが変わったら合わせ直す)
  axis?: FitAxis; // 何に合わせたか
}

type Mode = 'view' | 'place';
/** 表示の合わせ方: all = 全体が入る / w = 横幅 / h = 縦幅 */
type FitAxis = 'all' | 'w' | 'h';

let root: HTMLElement | null = null;
let wrap!: HTMLElement;
let layer!: HTMLElement;
let img!: HTMLImageElement;
let pinLayer!: HTMLElement;
let bar!: HTMLElement;
let tabs!: HTMLElement;
let zoomBar!: HTMLElement;
let zoomSlider!: HTMLInputElement;
let sliding = false;
let panel!: HTMLElement;
let empty!: HTMLElement;

let loadedView = ''; // 表示中の「日|シート」(拡大・移動の状態を覚えておく単位)
let loadedKey = ''; // 表示中の会場データと更新時刻

/** 会場データの1枚(シート)と、読み取った結果 */
interface SheetView {
  rec: GridRec;
  res: ResolvedGrid;
  idx: GridIndex;
}
let sheets: SheetView[] = []; // この日のシート(並び順)
let sheetsSig = '';
const sheetCache = new Map<string, SheetView>(); // id → 読み取った結果(更新時刻が同じなら使い回す)
let gridRec: GridRec | null = null; // 表示中のシート
let gridRes: ResolvedGrid | null = null;
let gridIdx: GridIndex | null = null;
const multi = (): boolean => sheets.length > 1;
let imgW = 0;
let imgH = 0;
let imgPad = 0; // 図の上の余白(ホール名)の高さ
let objectUrl: string | null = null;
let loadToken = 0;

// 会場データを組ごとに色分けするか(端末ごとの表示設定)
const COLOR_KEY = 'doujin-shopping:gridColor';
function gridColorOn(): boolean {
  try {
    return localStorage.getItem(COLOR_KEY) !== '0';
  } catch {
    return true;
  }
}
function setGridColor(on: boolean): void {
  try {
    localStorage.setItem(COLOR_KEY, on ? '1' : '0');
  } catch {
    /* 保存できなくても今回の表示は切り替える */
  }
}

// 動線を表示するか(端末ごとの表示設定)
const ROUTE_KEY = 'doujin-shopping:route';
let routeOn = ((): boolean => {
  try {
    return localStorage.getItem(ROUTE_KEY) === '1';
  } catch {
    return false;
  }
})();
function setRouteOn(on: boolean): void {
  routeOn = on;
  try {
    localStorage.setItem(ROUTE_KEY, on ? '1' : '0');
  } catch {
    /* 保存できなくても今回の表示は切り替える */
  }
}
let routeSvg!: SVGGElement; // 線を入れる <g>。拡大・移動は transform で合わせる(線の太さは画面上で一定)
let routeData: { key: string; rr: RemainingRoute; map: RouteMap } | null = null;
let routeBusy = ''; // 計算中の内容(同じ内容で何度も計算しないように)
let routeMapCache: { src: ResolvedGrid; map: RouteMap } | null = null;

const viewports = new Map<string, Viewport>(); // 日ごとに拡大・移動の状態を覚えておく
let vp: Viewport = { s: 1, tx: 0, ty: 0, fitted: true };

let mode: Mode = 'view';
let selected: string | null = null; // カードを出しているサークル
let target: string | null = null; // ピンを置く対象のサークル

/** 画面内の置き場所(#map-host)に、マップ画面を付ける */
export function mountMap(host: HTMLElement): void {
  if (!root) build();
  host.replaceWith(root!);
  renderAll();
  void loadMapIfNeeded();
}

// ---------------------------------------------------------------- 組み立て

function build(): void {
  root = document.createElement('div');
  root.className = 'map-view';
  root.innerHTML = `
    <div class="map-bar"></div>
    <div class="sheet-tabs" role="tablist" aria-label="会場データのシート" hidden></div>
    <div class="map-wrap">
      <div class="map-layer"><img class="map-img" alt="会場図" draggable="false"></div>
      <svg class="route-layer" xmlns="http://www.w3.org/2000/svg"><g class="route-g"></g></svg>
      <div class="pin-layer"></div>
      <div class="map-ctl" role="group" aria-label="拡大縮小">
        <button type="button" data-mact="zoom-in" aria-label="拡大">＋</button>
        <button type="button" data-mact="zoom-out" aria-label="縮小">－</button>
        <button type="button" data-mact="fit" class="fit-btn" aria-label="縦幅に合わせる"><span class="fit-ico" aria-hidden="true">↕</span><small>縦幅</small></button>
      </div>
      <div class="map-empty" hidden></div>
    </div>
    <div class="map-zoom" hidden>
      <span aria-hidden="true">－</span>
      <input type="range" min="0" max="1000" step="1" data-mact="zoom-slider" aria-label="拡大率(指で左右に動かして拡大・縮小)">
      <span aria-hidden="true">＋</span>
    </div>
    <div class="map-panel"></div>`;
  bar = root.querySelector('.map-bar')!;
  tabs = root.querySelector('.sheet-tabs')!;
  wrap = root.querySelector('.map-wrap')!;
  layer = root.querySelector('.map-layer')!;
  img = root.querySelector('.map-img')!;
  routeSvg = root.querySelector('.route-g')!;
  pinLayer = root.querySelector('.pin-layer')!;
  panel = root.querySelector('.map-panel')!;
  empty = root.querySelector('.map-empty')!;
  zoomBar = root.querySelector('.map-zoom')!;
  zoomSlider = zoomBar.querySelector('input')!;

  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  // 拡大率のスライダー: 指を左右に動かすだけで拡大・縮小する(画面の中央を中心に)
  zoomSlider.addEventListener('input', () => {
    const [lo, hi] = scaleRange();
    const s = lo * (hi / lo) ** (Number(zoomSlider.value) / 1000);
    sliding = true; // 動かしている最中は、つまみの位置を書き戻さない(指の位置とずれないように)
    zoomAt(wrap.clientWidth / 2, wrap.clientHeight / 2, s / vp.s);
    sliding = false;
  });
  setupGestures();
  new ResizeObserver(() => {
    if (!imgW) return;
    if (vp.fitted) fit(vp.axis);
    apply();
  }).observe(wrap);
}

// ---------------------------------------------------------------- 会場図の読み込み

async function loadMapIfNeeded(): Promise<void> {
  const dayId = state.dayId;
  if (!dayId) return;
  const token = ++loadToken;
  const grids = await getGrids(dayId);
  if (token !== loadToken) return; // 途中で日が切り替わった

  // シートの一覧(読み取りは更新時刻が変わったものだけ)
  const sig = `${dayId}|${grids.map((g) => `${g.id}:${g.updatedAt}:${g.order}`).join(',')}`;
  const sheetsChanged = sig !== sheetsSig;
  if (sheetsChanged) {
    sheets = grids.map((g) => {
      const hit = sheetCache.get(g.id);
      if (hit && hit.rec.updatedAt === g.updatedAt) return { ...hit, rec: g };
      const res = resolveGrid(gridFromTokens(g.name, g.tokens, g.hall));
      const v = { rec: g, res, idx: buildGridIndex(res) };
      sheetCache.set(g.id, v);
      return v;
    });
    sheetsSig = sig;
    sheetOfCache = new WeakMap();
  }
  const cur = sheets.find((v) => v.rec.id === sheetPref(dayId)) ?? sheets[0] ?? null;
  const view = `${dayId}|${cur ? cur.rec.id : '-'}`;
  const key = cur ? `grid:${cur.rec.id}:${cur.rec.updatedAt}:${gridColorOn() ? 'c' : 'm'}` : '';
  if (view === loadedView && key === loadedKey) {
    if (sheetsChanged) renderAll(); // シートの追加・並べ替えなど(表示中の図は同じ)
    return;
  }

  const sameView = view === loadedView; // 同じ日・同じシートで、中身だけ変わった(読み込み直し・ブロック名の変更)
  if (loadedView && !sameView) viewports.set(loadedView, vp);
  loadedView = view;
  loadedKey = key;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = null;
  gridRec = cur?.rec ?? null;
  gridRes = cur?.res ?? null;
  gridIdx = cur?.idx ?? null;
  if (selected && !state.circles.some((c) => c.id === selected && posOf(c))) selected = null; // 別のシートのサークル

  if (gridRes) {
    // マス目の図は SVG。表示の大きさで一度だけ描かれ、拡大するとぼやけるため、
    // 大きめ(画素数 約1200万まで・最大3倍)の大きさで描かせる
    const w = gridRes.grid.cols * CELL_PX;
    const h = gridRes.grid.rows * CELL_PX;
    // 描画用データのホール名は、図の上の余白に描く。画像だけ上へはみ出させ、マス目の座標(ピン・動線)は変えない
    const pad = drawFits(cur.rec.draw, gridRes.grid.cols, gridRes.grid.rows) ? cur.rec.draw.padTop * CELL_PX : 0;
    const k = Math.max(1, Math.min(3, Math.sqrt(12_000_000 / Math.max(1, w * (h + pad)))));
    imgW = Math.round(w * k);
    imgH = Math.round(h * k);
    imgPad = Math.round(pad * k);
    objectUrl = URL.createObjectURL(new Blob([renderGridSvg(gridRes, { color: gridColorOn(), colors: cur.rec.colors, draw: cur.rec.draw })], { type: 'image/svg+xml' }));
  } else {
    imgW = imgH = 0;
    img.removeAttribute('src');
    renderAll();
    return;
  }
  img.width = imgW;
  img.height = imgH + imgPad;
  img.style.marginTop = `${-imgPad}px`;
  img.src = objectUrl;
  if (!sameView) {
    const saved = viewports.get(view);
    if (saved && !saved.fitted) vp = { ...saved };
    else fit();
  } // 同じシートの更新(ブロック名の変更など)では見ている場所を保つ
  apply();
  renderAll();
}

// ---------------------------------------------------------------- ピンの位置

// ---- 会場データのシート ----

let sheetOfCache = new WeakMap<CircleRec, string | null>();

/** 配置番号から位置が決まるシート(並び順で最初のもの) */
function autoSheetOf(c: CircleRec): SheetView | null {
  return sheets.find((v) => v.idx.find(c)) ?? null;
}

/**
 * サークルのピンが出るシートの id。配置番号から決まるシート → 手で置いたシート
 * (シートの記録が無い・消えたピンは最初のシート)。どこにも無ければ null
 */
function sheetIdOf(c: CircleRec): string | null {
  if (!sheets.length) return null;
  const hit = sheetOfCache.get(c);
  if (hit !== undefined) return hit;
  const auto = autoSheetOf(c);
  const id = auto
    ? auto.rec.id
    : c.x !== undefined && c.y !== undefined
      ? sheets.some((v) => v.rec.id === c.sheet)
        ? c.sheet!
        : sheets[0].rec.id
      : null;
  sheetOfCache.set(c, id);
  return id;
}

const sheetName = (id: string | null): string => sheets.find((v) => v.rec.id === id)?.rec.name || '(名前なし)';

/** 表示中のシートにピンが出るサークル(シートが1枚以下なら全部) */
const onThisSheet = (c: CircleRec): boolean => !multi() || sheetIdOf(c) === gridRec?.id;

/** シートの並び順(動線の順番をシートごとにまとめるため)。どのシートにも無ければ最後 */
function sheetRank(c: CircleRec): number {
  const i = sheets.findIndex((v) => v.rec.id === sheetIdOf(c));
  return i < 0 ? sheets.length : i;
}

function switchSheet(id: string): void {
  if (!state.dayId || id === gridRec?.id) return;
  selected = null;
  target = null;
  setSheetPref(state.dayId, id);
}

/** ピンの位置: 会場データの位置 → 手で置いた位置(会場データに無い番号のとき) */
function posOf(c: CircleRec): { x: number; y: number; auto: boolean } | null {
  if (!gridIdx) return null;
  if (sheetIdOf(c) !== gridRec!.id) return null; // 別のシートにある
  const g = gridIdx.find(c);
  if (g) return { ...g, auto: true };
  if (c.x !== undefined && c.y !== undefined) return { x: c.x, y: c.y, auto: false };
  return null;
}

/** 会場データ(どれかのシート)で位置が決まっていて、手では動かせないサークル */
const fixedByGrid = (c: CircleRec | undefined): boolean => !!(c && autoSheetOf(c));

// ---------------------------------------------------------------- 描画

function renderAll(): void {
  if (!root) return;
  if (mode !== 'view' && !imgW) mode = 'view';
  if (selected && !state.circles.some((c) => c.id === selected)) selected = null;
  if (target && !state.circles.some((c) => c.id === target)) target = null;
  renderBar();
  renderTabs();
  renderEmpty();
  updateRoute();
  renderPins();
  renderPanel();
}

// ---------------------------------------------------------------- 動線

const routeMeta = () => state.days.find((d) => d.id === state.dayId)?.route;
const showRoute = (): boolean => routeOn && mode === 'view' && imgW > 0;

/** 動線の計算に使う地図(表示中の会場データのマス目) */
function routeMap(): RouteMap {
  if (routeMapCache && routeMapCache.src === gridRes) return routeMapCache.map;
  const map = routeMapFromGrid(gridRes!);
  routeMapCache = { src: gridRes!, map };
  return map;
}

function planInput(map: RouteMap): PlanInput {
  return {
    map,
    circles: state.circles.filter(onThisSheet), // シートが何枚もある日は、表示中のシートのサークルだけ
    cellsOf: (c) => gridIdx?.cells(c) ?? [],
    posOf: (c) => {
      const p = posOf(c);
      return p ? { x: p.x, y: p.y } : null;
    },
    isDone: (c) => isDone(itemsOf(c.id)),
  };
}

/** 線を引き直す必要があるか調べ、必要なら計算する(終わったら描く) */
function updateRoute(): void {
  const meta = routeMeta();
  if (!showRoute() || !meta) {
    if (routeData || routeSvg.innerHTML) {
      routeData = null;
      routeSvg.innerHTML = '';
    }
    return;
  }
  const map = routeMap();
  const key = [
    state.dayId,
    loadedKey,
    meta.start,
    map.cols,
    map.rows,
    ...state.circles.map((c) => {
      const p = posOf(c);
      return `${c.id}:${c.order}:${isDone(itemsOf(c.id)) ? 1 : 0}:${p ? `${p.x.toFixed(4)},${p.y.toFixed(4)}` : '-'}:${c.hall}${c.block}${c.number}`;
    }),
  ].join('|');
  if (routeData?.key === key || routeBusy === key) return;
  routeBusy = key;
  void remaining(planInput(map), parseStartKey(meta.start)).then((rr) => {
    if (routeBusy !== key) return; // 途中で内容が変わった
    routeBusy = '';
    routeData = { key, rr, map };
    drawRoute();
    renderPins();
    renderPanel();
  });
}

function drawRoute(): void {
  if (!routeData || !showRoute()) {
    routeSvg.innerHTML = '';
    return;
  }
  const { rr, map } = routeData;
  const pt = (cell: number): string => {
    const p = map.center(cell);
    return `${(p.x * imgW).toFixed(1)},${(p.y * imgH).toFixed(1)}`;
  };
  const parts: string[] = [];
  // 次の区間を最後に描いて、いちばん上に重ねる
  rr.result.legs.forEach((leg, i) => {
    if (i === 0 || leg.path.length < 2) return;
    parts.push(`<polyline class="leg" points="${leg.path.map(pt).join(' ')}"/>`);
  });
  const first = rr.result.legs[0];
  if (first && first.path.length >= 2) {
    parts.push(`<polyline class="leg next" points="${first.path.map(pt).join(' ')}"/>`);
    const [sx, sy] = pt(first.path[0]).split(',');
    parts.push(`<circle class="leg-start" cx="${sx}" cy="${sy}" r="${7 / vp.s}"/>`);
  }
  routeSvg.innerHTML = parts.join('');
}

/** 回る順番の番号(位置の分かるサークルを順番どおりに 1, 2, 3…) */
function routeNumbers(): Map<string, number> {
  const m = new Map<string, number>();
  if (!showRoute() || !routeMeta()) return m;
  [...state.circles]
    .filter((c) => posOf(c))
    .sort((a, b) => a.order - b.order)
    .forEach((c, i) => m.set(c.id, i + 1));
  return m;
}

function sortedCircles(): CircleRec[] {
  return [...state.circles].sort(compareSpace);
}

/**
 * 中身が変わったときだけ書き換える。押そうとしているボタンを押す途中で作り直すと、
 * クリックが届かなくなる(入力欄から別のボタンへ移ったときなど)ため
 */
function setHtml(el: HTMLElement, html: string): void {
  if (el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}

function renderBar(): void {
  if (!imgW) {
    setHtml(bar, '');
    return;
  }
  const placed = state.circles.filter((c) => (multi() ? sheetIdOf(c) : posOf(c))).length;
  setHtml(bar, `
    <label class="chip-toggle"><input type="checkbox" data-mact="filter"${state.filter === 'todo' ? ' checked' : ''}>未購入のみ</label>
    ${mode === 'view' ? `<label class="chip-toggle"><input type="checkbox" data-mact="route"${routeOn ? ' checked' : ''}>動線</label>` : ''}
    <span class="map-count">ピン ${placed}/${state.circles.length}</span>
    <span class="spacer"></span>
    ${
      mode === 'place'
        ? '<button type="button" class="btn small primary" data-mact="place-done">完了</button>'
        : `<button type="button" class="btn small" data-mact="place-start"${state.circles.length ? '' : ' disabled'}>ピンを置く</button>`
    }
    ${mode === 'view' ? '<button type="button" class="btn small" data-mact="route-menu" aria-haspopup="menu">順番</button>' : ''}`);
}

/** シートのタブ(2枚以上のとき)。まだ買っていないサークルの数も出す */
function renderTabs(): void {
  if (!multi()) {
    tabs.hidden = true;
    setHtml(tabs, '');
    return;
  }
  tabs.hidden = false;
  const todo = new Map<string, number>();
  for (const c of state.circles) {
    const id = sheetIdOf(c);
    if (id && !isDone(itemsOf(c.id))) todo.set(id, (todo.get(id) ?? 0) + 1);
  }
  setHtml(
    tabs,
    sheets
      .map((v) => {
        const on = v.rec.id === gridRec?.id;
        const n = todo.get(v.rec.id) ?? 0;
        return `<button type="button" class="sheet-tab${on ? ' on' : ''}" role="tab" aria-selected="${on}" data-mact="sheet" data-id="${esc(v.rec.id)}">
          <span class="st-name">${esc(v.rec.name || '(名前なし)')}</span>${n ? `<span class="st-count" aria-label="未購入${n}件">${n}</span>` : ''}
        </button>`;
      })
      .join(''),
  );
  tabs.querySelector('.sheet-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function renderEmpty(): void {
  const has = imgW > 0;
  empty.hidden = has;
  zoomBar.hidden = !has;
  wrap.classList.toggle('no-map', !has);
  if (has) return;
  setHtml(empty, `
    <p><strong>この日の会場図がありません</strong></p>
    <button type="button" class="btn primary file-btn" data-mact="grid-use">会場データ(マス目)を使う</button>
    <p class="note small">東京流通センター(GSF)はアプリに入っています。Excelで作ったCSVも読み込めます。配置番号からピンの位置が自動で決まります。</p>`);
}

/** ピンの文字: ブロックとスペース番号(例: か14b)。番号が無ければ名前の先頭 */
function pinLabel(c: CircleRec): string {
  return c.number ? `${c.block}${c.number}` : (c.name || '?').slice(0, 5);
}


function renderPins(): void {
  if (!imgW) {
    pinLayer.innerHTML = '';
    return;
  }
  const visible = state.circles.filter(
    (c) => posOf(c) && (mode !== 'view' || state.filter === 'all' || !isDone(itemsOf(c.id)) || c.id === selected),
  );
  const nums = routeNumbers();
  const next = showRoute() ? routeData?.rr.next : null;
  pinLayer.innerHTML = visible
    .map((c) => {
      const n = nums.get(c.id);
      const cls = [
        'pin',
        c.priority === 'must' ? 'must' : 'want',
        isDone(itemsOf(c.id)) ? 'done' : '',
        posOf(c)?.auto ? 'auto' : '',
        c.id === selected ? 'selected' : '',
        mode === 'place' && c.id === target ? 'target' : '',
        c.id === next ? 'next' : '',
        n ? 'numbered' : '',
      ]
        .filter(Boolean)
        .join(' ');
      // ピンは丸(回る順番の番号。順番が無いときは小さな丸)。拡大しているときだけ、上に枠なしの小さな文字で配置を出す
      return `<button type="button" class="${cls}" data-pin="${esc(c.id)}" aria-label="${esc(`${n ? `${n}番目 ` : ''}${spaceLabel(c)} ${c.name}`)}"><span class="pl-dot">${n ?? ''}</span><span class="pl-label">${esc(pinLabel(c))}</span></button>`;
    })
    .join('');
  positionPins();
}

function positionPins(): void {
  // 全体表示に近い倍率では、ピンが重ならないよう丸(番号)だけにする
  pinLayer.classList.toggle('compact', vp.s < fitScale() * 1.6);
  const byId = new Map(state.circles.map((c) => [c.id, c]));
  pinLayer.querySelectorAll<HTMLElement>('[data-pin]').forEach((el) => {
    const c = byId.get(el.dataset.pin!);
    const p = c && posOf(c);
    if (!p) return;
    el.style.transform = `translate(${vp.tx + p.x * imgW * vp.s}px, ${vp.ty + p.y * imgH * vp.s}px) translate(-50%, -50%)`;
  });
}

function renderPanel(): void {
  if (mode === 'place') {
    const list = placeList();
    const t = list.find((c) => c.id === target);
    const tp = t ? posOf(t) : null;
    setHtml(panel, `
      <div class="place-panel">
        <p class="note">${
          fixedByGrid(t)
            ? `「${esc(t!.name || spaceLabel(t!))}」は会場データ${multi() ? `(${esc(sheetName(sheetIdOf(t!)))})` : ''}で位置が決まっています(違うときは配置番号を直してください)。`
            : t
              ? `「${esc(t.name || spaceLabel(t))}」を置く場所を、地図の上でタップしてください。置いたピンはドラッグで動かせます。`
              : '下からサークルを選んで、地図の上をタップするとピンを置けます。'
        }</p>
        <div class="chips">
          ${list
            .map((c) => {
              const p = posOf(c);
              return `
            <button type="button" class="chip${p ? ' placed' : ''}${c.id === target ? ' on' : ''}" data-mact="target" data-id="${esc(c.id)}">
              ${p ? `<span class="chip-ok" aria-label="${p.auto ? '配置番号から自動' : '配置済み'}">${p.auto ? '自動' : '✓'}</span>` : ''}<span class="space">${esc(spaceLabel(c) || pinLabel(c))}</span>
              <span class="chip-name">${esc(c.name)}</span>
            </button>`;
            })
            .join('')}
        </div>
        ${
          t && tp && !tp.auto
            ? `<button type="button" class="btn small danger" data-mact="unpin">${
                gridIdx?.find(t) ? '自動の位置に戻す' : 'このピンを外す'
              }</button>`
            : ''
        }
      </div>`);
    panel.querySelector('.chip.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    return;
  }
  const c = state.circles.find((x) => x.id === selected);
  if (c) {
    setHtml(panel, `
      <div class="map-card">
        ${renderCircle(c)}
        ${nextButtonHtml(c)}
      </div>`);
    panel.querySelectorAll<HTMLInputElement>('input[data-indeterminate]').forEach((el) => (el.indeterminate = true));
    return;
  }
  if (showRoute()) {
    setHtml(panel, routePanelHtml());
    return;
  }
  const unplaced = state.circles.filter((x) => (multi() ? !sheetIdOf(x) : !posOf(x))).length;
  setHtml(
    panel,
    imgW
    ? `<p class="map-hint">${
        state.circles.length === 0
          ? 'この日のサークルがまだありません。'
          : unplaced
            ? `ピンをタップするとサークルの詳細が出ます。会場データに配置番号が無いサークルが${unplaced}件あります(ブロック名の違いなら右上の「⋯」→「会場図」→「ブロック名・色を変更」、または「ピンを置く」から手で置けます)。`
            : 'ピンをタップするとサークルの詳細が出ます。'
      }</p>`
    : '',
  );
}

/**
 * 次に行くサークル: 動線を表示していればその「次」、無ければ回る順番(配置順)で、
 * このサークルの後のまだ買っていないサークル(地図に位置があるもの)
 */
function nextCircleAfter(id: string): CircleRec | null {
  if (showRoute() && routeData?.rr.next && routeData.rr.next !== id) {
    return state.circles.find((c) => c.id === routeData!.rr.next) ?? null;
  }
  const list = [...state.circles].sort((a, b) => a.order - b.order).filter((c) => c.id === id || (posOf(c) && !isDone(itemsOf(c.id))));
  const i = list.findIndex((c) => c.id === id);
  return [...list.slice(i + 1), ...list.slice(0, Math.max(0, i))].find((c) => c.id !== id) ?? null;
}

/** カードの下に、次のサークルへ移るボタンを出す(購入状態を変えたら、そのまま次へ進めるように) */
function nextButtonHtml(c: CircleRec): string {
  const next = nextCircleAfter(c.id);
  return next
    ? `<button type="button" class="route-next card-next" data-mact="card-next" data-id="${esc(next.id)}">
        <span class="rn-label">次へ</span>
        <span class="space">${esc(spaceLabel(next))}</span>
        <span class="rn-name">${esc(next.name)}</span>
        <span aria-hidden="true">→</span>
      </button>`
    : '<p class="note small card-done">まだ買っていないサークルはありません。</p>';
}

/** 動線の順番の計算・編集に渡す設定(シートが何枚もある日は、表示中のシートの分だけ) */
function routeOpts(): { sheetName?: string; rank?: (c: CircleRec) => number } {
  return multi() ? { sheetName: gridRec?.name || '(名前なし)', rank: sheetRank } : {};
}

/** このシートを回り終えたときの、他のシートへのボタン(まだ買っていないサークルがあるもの) */
function otherSheetsHtml(): string {
  if (!multi()) return '';
  const left = sheets
    .filter((v) => v.rec.id !== gridRec?.id)
    .map((v) => ({ v, n: state.circles.filter((c) => sheetIdOf(c) === v.rec.id && !isDone(itemsOf(c.id))).length }))
    .filter((x) => x.n > 0);
  if (!left.length) return '';
  return `<div class="route-others">${left
    .map((x) => `<button type="button" class="btn small" data-mact="sheet" data-id="${esc(x.v.rec.id)}">${esc(x.v.rec.name || '(名前なし)')}へ(残り${x.n}件)</button>`)
    .join('')}</div>`;
}

/** 動線を表示しているときの下の欄: 次に行くサークルと、残りの道のり */
function routePanelHtml(): string {
  const actions = ''; // 順番の計算・編集は、上の「順番」から
  if (!routeMeta()) {
    return `<div class="route-panel"><p class="note">回る順番がまだ決まっていません。上の「順番」→「順番を計算」で、通路に沿った道のりが短くなる順番を決めます。</p></div>`;
  }
  if (!routeData) return `<div class="route-panel"><p class="note">計算中…</p>${actions}</div>`;
  const { rr } = routeData;
  const next = state.circles.find((c) => c.id === rr.next);
  if (!next) {
    const others = otherSheetsHtml();
    return others
      ? `<div class="route-panel"><p class="note"><strong>このシートは全部回りました。</strong>次のシートへ:</p>${others}${actions}</div>`
      : `<div class="route-panel"><p class="note"><strong>全部回りました。</strong>おつかれさまでした。</p>${actions}</div>`;
  }
  const left = rr.result.legs.length;
  const unreached = rr.result.legs.filter((l) => l.cost < 0).length;
  const n = routeNumbers().get(next.id);
  return `
    <div class="route-panel">
      <button type="button" class="route-next" data-mact="route-next">
        <span class="rn-label">次</span>
        ${n ? `<span class="rn-num">${n}</span>` : ''}
        <span class="space">${esc(spaceLabel(next))}</span>
        <span class="rn-name">${esc(next.name)}</span>
        ${next.priority === 'must' ? '<span class="badge must">必須</span>' : ''}
      </button>
      <p class="note small">残り ${left}件・道のり ${distText(rr.result.total)}${unreached ? `・たどり着けない所 ${unreached}件` : ''}${
        rr.result.engine === 'js' ? '(JavaScriptで計算)' : ''
      }</p>
      ${actions}
    </div>`;
}

// ---------------------------------------------------------------- 拡大・移動

function fitScale(): number {
  const w = wrap.clientWidth || 1;
  const h = wrap.clientHeight || 1;
  return Math.min(w / imgW, h / imgH);
}

/**
 * 会場図を画面に合わせる。all: 全体が入る / w: 横幅いっぱい / h: 縦幅いっぱい。
 * はみ出す向きは、今見ている場所(画面の中央)をなるべく保つ
 */
function fit(axis: FitAxis = 'all'): void {
  if (!imgW) return;
  const W = wrap.clientWidth || 1;
  const H = wrap.clientHeight || 1;
  const s = axis === 'w' ? W / imgW : axis === 'h' ? H / imgH : Math.min(W / imgW, H / imgH);
  const cx = clamp01((W / 2 - vp.tx) / (imgW * vp.s) || 0.5);
  const cy = clamp01((H / 2 - vp.ty) / (imgH * vp.s) || 0.5);
  const place = (view: number, size: number, c: number): number =>
    size <= view ? (view - size) / 2 : Math.min(0, Math.max(view - size, view / 2 - c * size));
  vp = { s, tx: place(W, imgW * s, cx), ty: place(H, imgH * s, cy), fitted: true, axis };
}

/** 「横幅/縦幅」ボタンで次に合わせる向き: 横幅に合っていれば縦幅、それ以外は横幅 */
function nextFitAxis(): 'w' | 'h' {
  const sw = (wrap.clientWidth || 1) / imgW;
  return Math.abs(vp.s - sw) <= sw * 0.01 ? 'h' : 'w';
}

/** ボタンの表示を、押したときに合わせる向きにする */
function updateFitButton(): void {
  const btn = root?.querySelector<HTMLElement>('[data-mact=fit]');
  if (!btn || !imgW) return;
  const axis = nextFitAxis();
  const label = axis === 'w' ? '横幅' : '縦幅';
  if (btn.dataset.axis === axis) return;
  btn.dataset.axis = axis;
  btn.setAttribute('aria-label', `${label}に合わせる`);
  // 矢印はどちらも同じ「↕」(文字として表示)。横幅のときは90度回して横向きにする
  btn.innerHTML = `<span class="fit-ico${axis === 'w' ? ' rot' : ''}" aria-hidden="true">↕\uFE0E</span><small>${label}</small>`;
}

function clampViewport(): void {
  const [lo, hi] = scaleRange();
  vp.s = Math.min(Math.max(vp.s, lo), hi);
  // 画像が画面の外へ行き過ぎないように(端が最低 60px は見える)
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  const m = 60;
  vp.tx = Math.min(Math.max(vp.tx, m - imgW * vp.s), w - m);
  vp.ty = Math.min(Math.max(vp.ty, m - imgH * vp.s), h - m);
}

/** 拡大率の下限・上限(スライダーの両端) */
function scaleRange(): [number, number] {
  const fs = fitScale();
  return [fs * 0.5, Math.max(3, fs * 2)];
}

function apply(): void {
  if (!imgW) return;
  clampViewport();
  const [lo, hi] = scaleRange();
  if (!sliding) zoomSlider.value = String(Math.round((Math.log(vp.s / lo) / Math.log(hi / lo)) * 1000));
  layer.style.transform = `translate(${vp.tx}px, ${vp.ty}px) scale(${vp.s})`;
  routeSvg.setAttribute('transform', `matrix(${vp.s} 0 0 ${vp.s} ${vp.tx} ${vp.ty})`);
  routeSvg.querySelector('.leg-start')?.setAttribute('r', String(7 / vp.s)); // 印の大きさは画面上で一定
  positionPins();
  updateFitButton();
}

function zoomAt(px: number, py: number, k: number): void {
  const before = vp.s;
  vp.s = before * k;
  clampViewport();
  const real = vp.s / before;
  vp.tx = px - (px - vp.tx) * real;
  vp.ty = py - (py - vp.ty) * real;
  vp.fitted = false;
  apply();
}

/** そのサークルのピンが画面の中央に来るように動かす(小さく見えているときは少し拡大する) */
function focusCircle(id: string): void {
  const c = state.circles.find((x) => x.id === id);
  const p = c && posOf(c);
  if (!p) return;
  const s = Math.max(vp.s, fitScale() * 2.5);
  vp = { s, tx: wrap.clientWidth / 2 - p.x * imgW * s, ty: wrap.clientHeight / 2 - p.y * imgH * s, fitted: false };
  apply();
}

/** 画面上の点 → 会場図上の割合(0〜1) */
function toImage(px: number, py: number): { x: number; y: number } {
  return { x: (px - vp.tx) / (imgW * vp.s), y: (py - vp.ty) / (imgH * vp.s) };
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

// ---------------------------------------------------------------- 指・マウスの操作

type Gesture = {
  kind: 'pan' | 'pinch' | 'pin';
  sx: number;
  sy: number;
  lx: number;
  ly: number;
  moved: boolean;
  pinId?: string;
  dist?: number;
};

function setupGestures(): void {
  const pts = new Map<number, { x: number; y: number }>();
  let g: Gesture | null = null;
  let pending: { x: number; y: number } | null = null;
  let lastTap = { t: 0, x: 0, y: 0 };

  const local = (e: PointerEvent | WheelEvent): { x: number; y: number } => {
    const r = wrap.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const twoPoints = (): { mx: number; my: number; dist: number } => {
    const [a, b] = [...pts.values()];
    return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  wrap.addEventListener('pointerdown', (e) => {
    if (!imgW || (e.target as HTMLElement).closest('.map-ctl, .map-empty')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const p = local(e);
    pts.set(e.pointerId, p);
    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {
      /* 取れなくても操作は続ける */
    }
    if (pts.size === 1) {
      const t = e.target as HTMLElement;
      const base = { sx: p.x, sy: p.y, lx: p.x, ly: p.y, moved: false };
      pending = null;
      const pinId = t.closest<HTMLElement>('[data-pin]')?.dataset.pin;
      const movable = pinId && mode === 'place' && !fixedByGrid(state.circles.find((c) => c.id === pinId));
      g = { ...base, kind: movable ? 'pin' : 'pan', pinId };
    } else if (pts.size === 2 && g) {
      // 2本目の指: 拡大縮小に切り替える
      const t = twoPoints();
      g = { ...g, kind: 'pinch', moved: true, lx: t.mx, ly: t.my, dist: t.dist };
    }
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!g || !pts.has(e.pointerId)) return;
    const p = local(e);
    pts.set(e.pointerId, p);
    if (g.kind === 'pinch' && pts.size >= 2) {
      const t = twoPoints();
      zoomAt(t.mx, t.my, t.dist / (g.dist ?? t.dist));
      vp.tx += t.mx - g.lx;
      vp.ty += t.my - g.ly;
      apply();
      g.lx = t.mx;
      g.ly = t.my;
      g.dist = t.dist;
      return;
    }
    if (!g.moved && Math.hypot(p.x - g.sx, p.y - g.sy) < 6) return;
    g.moved = true;
    if (g.kind === 'pin' && g.pinId) {
      // ピンをドラッグ中: 見た目だけ動かし、指を離したときに保存
      pending = toImage(p.x, p.y);
      const el = pinLayer.querySelector<HTMLElement>(`[data-pin="${CSS.escape(g.pinId)}"]`);
      if (el) el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
    } else {
      vp.tx += p.x - g.lx;
      vp.ty += p.y - g.ly;
      vp.fitted = false;
      apply();
    }
    g.lx = p.x;
    g.ly = p.y;
  });

  const end = (e: PointerEvent): void => {
    if (!pts.has(e.pointerId)) return;
    const p = local(e);
    pts.delete(e.pointerId);
    if (!g) return;
    if (g.kind === 'pinch') {
      // 指が1本残ったら、そのまま移動に切り替える
      if (pts.size === 1) {
        const [rest] = [...pts.values()];
        g = { kind: 'pan', sx: rest.x, sy: rest.y, lx: rest.x, ly: rest.y, moved: true };
      } else if (pts.size === 0) g = null;
      return;
    }
    if (pts.size > 0) return;
    const done = g;
    g = null;
    if (e.type === 'pointercancel') return;
    if (done.kind === 'pin' && done.moved && done.pinId && pending) {
      const id = done.pinId;
      target = id;
      void setCirclePos(id, pending, multi() ? gridRec?.id : undefined);
      return;
    }
    if (done.moved) return;
    // ---- タップ ----
    const pinId = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-pin]')
      ?.dataset.pin;
    onTap(p.x, p.y, pinId ?? done.pinId, lastTap);
    lastTap = { t: Date.now(), x: p.x, y: p.y };
  };
  wrap.addEventListener('pointerup', end);
  wrap.addEventListener('pointercancel', end);

  wrap.addEventListener(
    'wheel',
    (e) => {
      if (!imgW) return;
      e.preventDefault();
      const p = local(e);
      zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
}

function onTap(x: number, y: number, pinId: string | undefined, last: { t: number; x: number; y: number }): void {
  if (mode === 'place') {
    // 置こうとしているサークルにまだピンが無いときは、他のピンの上でもそこに置く
    // (ピンが混み合っていても置けるように)。置き済みなら、タップしたピンに対象を切り替える
    const t = state.circles.find((c) => c.id === target);
    const targetPlaced = !!(t && posOf(t));
    if (pinId && (!target || targetPlaced)) {
      target = pinId;
      renderAll();
      return;
    }
    if (!target) {
      toast('先に下の一覧からサークルを選んでください');
      return;
    }
    if (fixedByGrid(t)) {
      toast(multi() ? `このサークルは「${sheetName(sheetIdOf(t!))}」で位置が決まっています` : 'このサークルは会場データで位置が決まっています');
      return;
    }
    const pos = toImage(x, y);
    if (pos.x < 0 || pos.x > 1 || pos.y < 0 || pos.y > 1) return; // 会場図の外
    const placed = target;
    target = nextUnplaced(placed);
    void setCirclePos(placed, pos, multi() ? gridRec?.id : undefined);
    return;
  }
  if (pinId) {
    selected = selected === pinId ? null : pinId;
    renderAll();
    return;
  }
  // 何もないところのダブルタップで拡大
  if (Date.now() - last.t < 320 && Math.hypot(x - last.x, y - last.y) < 30) {
    zoomAt(x, y, 2);
    return;
  }
  if (selected) {
    selected = null;
    renderAll();
  }
}

/** 「ピンを置く」の一覧: 別のシートにあるサークルは出さない */
function placeList(): CircleRec[] {
  return sortedCircles().filter((c) => !multi() || !sheetIdOf(c) || sheetIdOf(c) === gridRec?.id);
}

/** 配置順で次の、位置がまだ決まっていないサークル */
function nextUnplaced(after: string): string | null {
  const list = placeList();
  const i = list.findIndex((c) => c.id === after);
  const rest = [...list.slice(i + 1), ...list.slice(0, Math.max(0, i))];
  return rest.find((c) => !posOf(c))?.id ?? null;
}

// ---------------------------------------------------------------- ボタン

function onClick(e: Event): void {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-mact]');
  if (!el || el.tagName === 'INPUT') return;
  const w = wrap.clientWidth / 2;
  const h = wrap.clientHeight / 2;
  switch (el.dataset.mact) {
    case 'zoom-in':
      zoomAt(w, h, 1.6);
      break;
    case 'zoom-out':
      zoomAt(w, h, 1 / 1.6);
      break;
    case 'fit':
      fit(nextFitAxis());
      apply();
      break;
    case 'place-start':
      mode = 'place';
      selected = null;
      target = placeList().find((c) => !posOf(c))?.id ?? placeList()[0]?.id ?? null;
      renderAll();
      break;
    case 'place-done':
      mode = 'view';
      target = null;
      renderAll();
      break;
    case 'target':
      target = el.dataset.id ?? null;
      renderAll();
      break;
    case 'unpin':
      if (target) void setCirclePos(target, null);
      break;
    case 'card-next':
      if (el.dataset.id) {
        selected = el.dataset.id;
        renderAll();
        focusCircle(selected);
      }
      break;
    case 'route-menu':
      openActionMenu(
        el,
        [
          { value: 'plan', label: '順番を計算' },
          { value: 'edit', label: '順番を編集', disabled: !state.circles.length },
        ],
        (v) => {
          // 順番を決めたら線と番号が見えるように、動線をオンにする
          if (!routeOn) {
            setRouteOn(true);
            renderAll();
          }
          if (v === 'plan') openRoutePlanDialog(routeMap(), () => planInput(routeMap()), routeOpts());
          if (v === 'edit') openRouteEditDialog(state.circles.filter(onThisSheet), (c) => (posOf(c) ? '' : '地図に位置なし'), routeOpts());
        },
      );
      break;
    case 'grid-use':
      void openGridPicker();
      break;
    case 'sheet':
      if (el.dataset.id) switchSheet(el.dataset.id);
      break;
    // ---- 動線 ----
    case 'route-next':
      if (routeData?.rr.next) {
        selected = routeData.rr.next;
        renderAll();
        focusCircle(selected);
      }
      break;
  }
}

function onChange(e: Event): void {
  const el = e.target as HTMLInputElement;
  if (el.dataset.mact === 'filter') setFilter(el.checked ? 'todo' : 'all');
  if (el.dataset.mact === 'route') {
    setRouteOn(el.checked);
    renderAll();
  }
}

/**
 * 右上の「⋯」メニューの「会場図」の中身(会場データのシート)。
 * マップをまだ開いていない日でも使えるよう、先にその日の会場図を読み込む。
 * close: メニューを閉じる / reopen: 「会場図」を開いたままメニューを開き直す(並べ替えの後など)
 */
export async function mapMenuPart(ctx: { close: () => void; reopen: () => void }): Promise<{ html: string; bind: (el: HTMLElement) => void }> {
  if (!root) build();
  await loadMapIfNeeded();
  const grid = gridRec;
  const res = gridRes;
  const sheetList = multi()
    ? `
        <ol class="sheet-list">${sheets
          .map(
            (v, i) => `
          <li class="${v.rec.id === grid?.id ? 'on' : ''}">
            <button type="button" class="sl-name" data-act="s-show" data-id="${esc(v.rec.id)}">${esc(v.rec.name || '(名前なし)')}${
              v.rec.hall ? `<small>${esc(v.rec.hall)}</small>` : ''
            }${v.rec.id === grid?.id ? '<small>表示中</small>' : ''}</button>
            <button type="button" class="btn small" data-act="s-up" data-id="${esc(v.rec.id)}"${i === 0 ? ' disabled' : ''} aria-label="上へ">↑</button>
            <button type="button" class="btn small" data-act="s-down" data-id="${esc(v.rec.id)}"${i === sheets.length - 1 ? ' disabled' : ''} aria-label="下へ">↓</button>
          </li>`,
          )
          .join('')}</ol>`
    : '';
  const gridSec =
    grid && res
      ? `
      <section class="data-sec">
        <h3>会場データ(マス目)${multi() ? `・${sheets.length}枚` : ''}</h3>
        ${sheetList}
        <button type="button" class="btn wide" data-act="g-change">シートを追加・CSVを読み込む</button>
        <p class="note small">ホールごとなど、1日に何枚でも追加できます(マップの上のタブで切り替え)。Excelで直したCSVは、同じシート名で読み込むと中身が置き換わります。</p>
      </section>
      <section class="data-sec">
        <h3>${multi() ? '表示中のシート' : 'この会場データ'}</h3>
        <p class="note"><strong>${esc(grid.name || '(名前なし)')}</strong>${grid.hall ? `・ホール ${esc(grid.hall)}` : ''}・ブロック ${res.blocks.length}個・スペース ${spaceCount(res)}</p>
        ${blocksHtml(res)}
        ${issuesHtml(res)}
        <label class="check-line"><input type="checkbox" data-act="g-color"${gridColorOn() ? ' checked' : ''}>組ごとに色分けする</label>
        <button type="button" class="btn wide" data-act="g-rename">ブロック名・色を変更</button>
        <button type="button" class="btn wide" data-act="g-export">CSVで書き出す(Excelで編集)</button>
        <button type="button" class="btn danger wide" data-act="g-remove">${multi() ? 'このシートを外す' : 'この日の会場データを外す'}</button>
        <p class="note small">${multi() ? 'このシートに手で置いたピンは、最初のシートに移ります。' : '外しても、手で置いたピンはそのまま残ります。'}</p>
      </section>`
      : `
      <section class="data-sec">
        <h3>会場データ(マス目)</h3>
        <button type="button" class="btn primary wide" data-act="g-use">会場データ(マス目)を使う</button>
        <p class="note small">配置番号からピンの位置が自動で決まります。ホールごとに何枚も持てます。</p>
      </section>`;
  /** マップ画面へ移る(リストから開いたとき) */
  const toMap = (): void => {
    if (state.view !== 'map') setView('map');
  };
  const bind = (el: HTMLElement): void => {
    el.querySelector('[data-act=g-color]')?.addEventListener('change', (e) => {
      setGridColor((e.target as HTMLInputElement).checked);
      void loadMapIfNeeded();
    });
    el.addEventListener('click', async (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act === 'g-use' || act === 'g-change') void openGridPicker();
      if (act === 'g-rename' && grid) void openBlockRename(grid);
      if (act === 'g-export' && grid) exportGridCsv(grid);
      if (act === 'g-remove' && grid && confirm(multi() ? `シート「${grid.name || '(名前なし)'}」を外しますか?` : 'この日の会場データを外しますか?')) {
        await deleteGrid(grid.id);
        ctx.close();
      }
      const sid = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (act === 's-show' && sid) {
        ctx.close();
        switchSheet(sid);
        toMap();
      }
      if ((act === 's-up' || act === 's-down') && sid && state.dayId) {
        const ids = sheets.map((v) => v.rec.id);
        const i = ids.indexOf(sid);
        const j = act === 's-up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await reorderGrids(state.dayId, ids);
        await loadMapIfNeeded();
        ctx.reopen();
      }
    });
  };
  return { html: gridSec, bind };
}
