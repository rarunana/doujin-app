// 会場図の「描画用データ」: 外壁・建物・施設・柱・ホール名。
// 通行判定(動線)とピンの位置は会場データ(CSV のマス目)だけで決まり、ここの内容は見た目にしか使わない。
// 座標の単位はマス(x: 左から、y: 上から。小数も可)。CSV と同じ大きさのマス目に重ねる。
// ファイルは CSV と同じ名前の「〇〇.draw.json」。

export type DrawKind =
  | 'building' // 建物・立入不可(重なったものは1つの形にまとめて描く)
  | 'wall' // 壁の線
  | 'opening' // 壁の切れ目(用途が分からない所。点線)
  | 'pillar' // 柱
  | 'wc' // トイレ
  | 'door' // 出入口(用途が確かな所だけ)
  | 'info' // インフォメーション
  | 'counter' // サークル窓口
  | 'shop' // 画材などの販売
  | 'hq' // 地区本部
  | 'aid' // 救護室
  | 'ev' // エレベーター
  | 'stairs' // 階段
  | 'place' // その他の目印
  | 'hall'; // ホール名(大きな文字)

const KINDS: DrawKind[] = ['building', 'wall', 'opening', 'pillar', 'wc', 'door', 'info', 'counter', 'shop', 'hq', 'aid', 'ev', 'stairs', 'place', 'hall'];

export interface DrawShape {
  k: DrawKind;
  x: number;
  y: number;
  w: number;
  h: number;
  t?: string; // 表示する名前
  round?: boolean; // 丸い柱
  dir?: 'u' | 'd' | 'l' | 'r'; // 出入口の矢印の向き(人の流れる向き)
  pts?: [number, number][]; // 斜めの形: 建物は多角形、壁・切れ目は折れ線(x,y,w,h は外枠)
}

export interface VenueDraw {
  cols: number; // 対応する会場データの大きさ(違う会場データには使わない)
  rows: number;
  padTop: number; // 図の上に足す余白(マス)。ホール名を書く場所。マス目の位置は変わらない
  shapes: DrawShape[];
}

const MAX_SHAPES = 2000;

/** ファイルや書き出しデータから読む(形の合わないものは捨てる) */
export function parseDraw(v: unknown): VenueDraw | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 10_000 ? x : null);
  const cols = n(o.cols);
  const rows = n(o.rows);
  if (!cols || !rows || !Array.isArray(o.shapes)) return null;
  const shapes: DrawShape[] = [];
  for (const s of o.shapes.slice(0, MAX_SHAPES)) {
    if (typeof s !== 'object' || s === null) continue;
    const k = KINDS.find((x) => x === s.k);
    const [x, y, w, h] = [n(s.x), n(s.y), n(s.w), n(s.h)];
    if (!k || x === null || y === null || w === null || h === null || w < 0 || h < 0) continue;
    const shape: DrawShape = { k, x, y, w, h };
    if (typeof s.t === 'string' && s.t) shape.t = s.t.slice(0, 20);
    if (s.dir === 'u' || s.dir === 'd' || s.dir === 'l' || s.dir === 'r') shape.dir = s.dir;
    if (s.round === true) shape.round = true;
    if (Array.isArray(s.pts)) {
      const pts = s.pts.slice(0, 100).map((q: unknown) => (Array.isArray(q) ? [n(q[0]), n(q[1])] : [null, null]));
      if (pts.length > 1 && pts.every((q: (number | null)[]) => q[0] !== null && q[1] !== null)) shape.pts = pts as [number, number][];
    }
    shapes.push(shape);
  }
  return { cols, rows, padTop: Math.min(20, Math.max(0, n(o.padTop) ?? 0)), shapes };
}

/** この会場データ(マス目の大きさ)に使える描画用データか */
export const drawFits = (d: VenueDraw | undefined, cols: number, rows: number): d is VenueDraw => !!d && d.cols === cols && d.rows === rows;

const C = {
  building: '#e9ebef',
  wall: '#959ba5',
  opening: '#c3c8d0',
  pillar: '#b4b9c2',
  pillarLine: '#959ba5',
  hall: '#5b6270',
};

/** 施設の色(塗り・線・文字)。サークルスペースより淡くする */
const PLACE: Partial<Record<DrawKind, { fill: string; line: string; ink: string }>> = {
  wc: { fill: '#fbe9ef', line: '#dfb3c2', ink: '#8d4a62' },
  door: { fill: '#3b82e0', line: '#2563b8', ink: '#ffffff' },
  info: { fill: '#e6f0fa', line: '#a9c4de', ink: '#365f86' },
  counter: { fill: '#e6f0fa', line: '#a9c4de', ink: '#365f86' },
  shop: { fill: '#e6f0fa', line: '#a9c4de', ink: '#365f86' },
  hq: { fill: '#e6f0fa', line: '#a9c4de', ink: '#365f86' },
  aid: { fill: '#e6f0fa', line: '#a9c4de', ink: '#365f86' },
  ev: { fill: '#ffffff', line: '#aab0ba', ink: '#5b6270' },
  stairs: { fill: '#ffffff', line: '#aab0ba', ink: '#5b6270' },
  place: { fill: '#f3f4f6', line: '#c3c8d0', ink: '#5b6270' },
};

/** アイコン(24×24)。線は currentColor の代わりに ink で塗る */
function icon(k: DrawKind, ink: string, dir: DrawShape['dir'] = 'r'): string {
  const s = `fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"`;
  switch (k) {
    case 'wc':
      return `<g fill="${ink}"><circle cx="6.5" cy="4" r="2.6"/><path d="M3.5 8h6v7H8.6v7H4.4v-7H3.5z"/><circle cx="17.5" cy="4" r="2.6"/><path d="M15.6 8h3.8l2.6 8h-2.6v6h-3.8v-6H13z"/></g>`;
    case 'info':
      return `<circle cx="12" cy="12" r="11" fill="${ink}"/><circle cx="12" cy="6.6" r="1.8" fill="#fff"/><path d="M12 11v7" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>`;
    case 'counter':
      return `<g ${s}><circle cx="12" cy="6" r="3.6"/><path d="M5 15a7 5.5 0 0 1 14 0"/><path d="M2 16h20v5H2z"/></g>`;
    case 'shop':
      return `<g ${s}><path d="M3 10h18l-2.4 11H5.4z"/><path d="M7 10l4-7M17 10l-4-7"/></g>`;
    case 'hq':
      return `<g ${s}><path d="M6 22V3"/><path d="M6 4h13l-3.5 4.5L19 13H6" fill="${ink}"/></g>`;
    case 'aid':
      return `<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="${ink}"/>`;
    case 'ev':
      return `<g ${s}><rect x="2.5" y="2" width="19" height="20" rx="2"/></g><path d="M8 5.5l3.4 5H4.6zM16 18.5l-3.4-5h6.8z" fill="${ink}"/>`;
    case 'stairs':
      return `<g ${s}><path d="M2 21h5v-5h5v-5h5V6h5"/></g>`;
    case 'door':
      return `<g ${s} transform="rotate(${{ r: 0, d: 90, l: 180, u: 270 }[dir]} 12 12)"><path d="M3 12h17M13 5l7 7-7 7"/></g>`;
    default:
      return '';
  }
}

const f = (n: number): string => String(Math.round(n * 10) / 10);

/** 施設1つ: 淡い枠の中に、アイコンと名前。縦長の枠なら縦に並べる */
function place(sh: DrawShape, S: number, esc: (s: string) => string): string {
  const c = PLACE[sh.k];
  if (!c) return '';
  const [x, y, w, h] = [sh.x * S, sh.y * S, sh.w * S, sh.h * S];
  const chars = [...(sh.t ?? '')];
  const n = chars.length;
  const out = [`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="6" fill="${c.fill}" stroke="${c.line}" stroke-width="2"/>`];
  const hasIcon = !!icon(sh.k, c.ink);
  const ic = (cx: number, cy: number, size: number): string =>
    hasIcon ? `<g transform="translate(${f(cx - size / 2)} ${f(cy - size / 2)}) scale(${(size / 24).toFixed(3)})">${icon(sh.k, c.ink, sh.dir)}</g>` : '';
  const text = (s: string, cx: number, cy: number, fs: number): string =>
    `<text x="${f(cx)}" y="${f(cy + fs * 0.36)}" font-size="${f(fs)}" text-anchor="middle" fill="${c.ink}" font-weight="700">${esc(s)}</text>`;
  if (!n) out.push(ic(x + w / 2, y + h / 2, Math.min(w, h) * 0.8));
  else if (h > w * 1.4) {
    // 縦長: アイコンを上に、名前は縦書き
    const size = Math.min(w * 0.8, h * 0.3);
    const top = y + 4 + (hasIcon ? size + 3 : 0);
    const fs = Math.min(w * 0.8, (y + h - 4 - top) / n, 40);
    out.push(ic(x + w / 2, y + 4 + size / 2, size));
    const start = top + (y + h - 4 - top - fs * n) / 2;
    chars.forEach((ch, i) => out.push(text(ch === 'ー' ? '｜' : ch, x + w / 2, start + fs * (i + 0.5), fs)));
  } else {
    // 横長: アイコンの右に名前
    const fs = Math.min(h * 0.62, 40, (w - 14) / (n + (hasIcon ? 1.35 : 0)));
    const size = hasIcon ? fs * 1.15 : 0;
    const total = size + (hasIcon ? fs * 0.2 : 0) + fs * n;
    const left = x + (w - total) / 2;
    out.push(ic(left + size / 2, y + h / 2, size), text(sh.t!, left + total - (fs * n) / 2, y + h / 2, fs));
  }
  return out.join('');
}

/** マス目(スペース)の下に敷く分: 建物・壁・柱・施設・ホール名 */
export function drawBase(d: VenueDraw, S: number, esc: (s: string) => string): string {
  const path = (pts: [number, number][]): string => `M${pts.map(([x, y]) => `${f(x * S)} ${f(y * S)}`).join('L')}`;
  const rect = (sh: DrawShape, attrs: string): string =>
    sh.pts ? `<path d="${path(sh.pts)}Z" ${attrs}/>` : `<rect x="${f(sh.x * S)}" y="${f(sh.y * S)}" width="${f(sh.w * S)}" height="${f(sh.h * S)}" ${attrs}/>`;
  const of = (k: DrawKind): DrawShape[] => d.shapes.filter((x) => x.k === k);
  const line = (sh: DrawShape, attrs: string): string =>
    `<path d="${sh.pts ? path(sh.pts) : `M${f(sh.x * S)} ${f(sh.y * S)}h${f(sh.w * S)}v${f(sh.h * S)}`}" fill="none" ${attrs}/>`;
  const out: string[] = [];
  out.push(...of('opening').map((x) => line(x, `stroke="${C.opening}" stroke-width="4" stroke-dasharray="10 10"`)));
  // 建物: 先に全部の輪郭を描き、上から塗りだけを重ねると、重なった建物が1つの形になる
  out.push(...of('building').map((x) => rect(x, `fill="none" stroke="${C.wall}" stroke-width="10" stroke-linejoin="round"`)));
  out.push(...of('wall').map((x) => line(x, `stroke="${C.wall}" stroke-width="6" stroke-linecap="round"`)));
  out.push(...of('building').map((x) => rect(x, `fill="${C.building}" stroke="${C.building}" stroke-width="1"`)));
  for (const p of of('pillar')) {
    out.push(
      p.round
        ? `<ellipse cx="${f((p.x + p.w / 2) * S)}" cy="${f((p.y + p.h / 2) * S)}" rx="${f((p.w / 2) * S)}" ry="${f((p.h / 2) * S)}" fill="${C.pillar}" stroke="${C.pillarLine}" stroke-width="1.5"/>`
        : rect(p, `rx="2" fill="${C.pillar}" stroke="${C.pillarLine}" stroke-width="1.5"`),
    );
  }
  out.push(...d.shapes.map((x) => place(x, S, esc)));
  for (const x of of('hall')) {
    const n = [...(x.t ?? '')].reduce((a, ch) => a + (/[ -~]/.test(ch) ? 0.62 : 1), 0) || 1;
    const fs = Math.min(x.h * S, (x.w * S) / n);
    out.push(
      `<text x="${f((x.x + x.w / 2) * S)}" y="${f((x.y + x.h / 2) * S + fs * 0.36)}" font-size="${f(fs)}" text-anchor="middle" fill="${C.hall}" font-weight="900">${esc(x.t ?? '')}</text>`,
    );
  }
  return out.join('');
}
