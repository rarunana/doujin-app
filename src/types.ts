// データは「イベント > 開催日 > サークル > 頒布物」の4階層。
// それとは別に、イベントごとの全サークル一覧(カタログ)を持てる。

import type { VenueDraw } from './venueDraw.js';

export type Venue = 'bigsight' | 'trc' | 'other';

export interface EventRec {
  id: string;
  name: string; // 例: C107
  venue: Venue;
  budget: number; // 円。イベント全体(全日程)の予算
  createdAt: number;
  catalogInfo?: CatalogInfo; // カタログ(全サークル一覧)を取り込んだ記録
}

export interface CatalogInfo {
  importedAt: number;
  source: string; // 取り込んだファイル名など
}

/**
 * 会場データ(マス目)の1枚(シート)。CSV のマスの中身をそのまま持つ(書き方は venueGrid.ts)。
 * 1日に何枚も持てる(コミケの東1〜3・東7・西・南のように、ホールごとに分けるため)。
 * マップではマス目を表示し、配置番号からピンの位置を決める。
 */
export interface GridRec {
  id: string;
  dayId: string;
  eventId: string;
  name: string; // シートの名前(例: 東京流通センター(GSF/SSF基準)、東1〜3ホール)
  hall?: string; // ホール(例: 東)。あれば、ホールの違うサークルはこのシートで探さない
  draw?: VenueDraw; // 描画用データ(外壁・建物・施設)。見た目だけで、動線やピンの位置には使わない
  colors?: Record<string, number>; // 色分けの指定: ブロック名 → 色の番号(BLOCK_PALETTE)。無いブロックは名前から自動
  tokens: string[][];
  order: number; // 1日の中のシートの並び
  updatedAt: number;
}

/** カタログ: イベントの全サークル一覧の1件。買い物リスト(CircleRec)とは別に持つ */
export interface CatalogRec {
  id: string;
  eventId: string;
  dayId: string;
  hall: string;
  block: string;
  number: string;
  name: string;
  penName: string;
  tags: string; // 作品・キャラなど(GSFなら「プロデュースアイドル」)
  homeUrl: string;
  xHandle: string;
}

export interface DayRec {
  id: string;
  eventId: string;
  label: string; // 例: 1日目
  date: string; // YYYY-MM-DD(空でも可)
  order: number;
  route?: RouteMeta; // 動線: 回る順番を計算したときの設定(順番そのものは各サークルの order)
}

/** 動線の設定 */
export interface RouteMeta {
  start: string; // スタート地点: 'auto' / 'marker:入口'
  mustFirst: boolean; // 必須を先に回る
  updatedAt: number; // 計算した日時
}

export type Priority = 'must' | 'want';

export interface CircleRec {
  id: string;
  dayId: string;
  name: string;
  penName?: string; // ペンネーム(作家名)
  hall: string; // 例: 東
  block: string; // 例: ア
  number: string; // 例: 01a
  priority: Priority;
  order: number; // 回る順番(動線機能で使用)
  memo: string;
  xHandle?: string; // X(Twitter)のアカウント名(@なし)。リンクは表示時に作る
  x?: number; // 会場図上の位置。画像の幅・高さに対する割合(0〜1)
  y?: number;
  sheet?: string; // 手で置いたピンのシート(会場データが何枚もある日)。無ければ最初のシート
}

export type ItemStatus = 'todo' | 'bought' | 'soldout' | 'skip';

export interface ItemRec {
  id: string;
  circleId: string;
  dayId: string; // 日単位でまとめて読むために持たせる
  name: string;
  price: number; // 円
  qty: number;
  status: ItemStatus;
  order?: number; // サークル内での並び順(入力した順)。古いデータには無い
}

export const VENUE_LABEL: Record<Venue, string> = {
  bigsight: '東京ビッグサイト',
  trc: '東京流通センター',
  other: 'その他',
};

export const STATUS_LABEL: Record<ItemStatus, string> = {
  todo: '未購入',
  bought: '購入済み',
  soldout: '売り切れ',
  skip: '見送り',
};
