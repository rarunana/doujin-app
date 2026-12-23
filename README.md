# 同人即売会お買い物アプリ

同人即売会当日の買い物を、スマホ1台で管理するWebアプリ(PWA)です。
ホーム画面に追加すればアプリのように起動し、一度開けば圏外でも動きます。データは端末の中(IndexedDB)だけに保存され、サーバーには送りません。

## 主な機能

- **買い物リスト**: イベント・開催日ごとにサークルと頒布物(値段・数量)を登録し、購入済み・売り切れ・見送りを記録。予算と購入額の集計
- **一括登録**: 配置番号の一覧の貼り付けや、コミケWebカタログのお気に入りCSVから登録
- **サークル一覧の取り込み**: 公式サイトのサークル一覧(保存した .html・コピーした表・CSV)を取り込み、検索して追加。何回かに分けて追加もできる
- **マップ**: 会場の配置をマス目(CSV)で表し、配置番号からピンを自動で置く。東京流通センター(GSF/SSF)の配置を同梱。コミックマーケット109の4枚(東1〜3・東7・西・南)は、外壁・施設の描画用データ(`〇〇.draw.json`)つき
- **動線**: 通路に沿った道のりが短くなる回り順を計算し、マップに番号と線を表示。計算は C++(WebAssembly)
- **PC⇔スマホ**: JSON で書き出し・読み込み(PCで作ったリストをスマホへ移す、バックアップ)

## ビルド

[Node.js](https://nodejs.org/)(LTS)が必要です。

```sh
npm install       # 初回のみ
npm run build     # dist/ に出力
npm run serve     # http://localhost:8080 で確認
```

`cpp/route.cpp` を変えたときだけ `npm run build:wasm` で `public/route.wasm` を作り直します(clang か Emscripten が必要)。

## 公開(GitHub Pages)

`main` に push すると `.github/workflows/deploy.yml` がビルドして GitHub Pages に公開します(Settings → Pages の Source を「GitHub Actions」に)。
公開URLをスマホで開き、ホーム画面に追加して使います。

## 構成

```
public/    静的ファイル(index.html, style.css, 同梱の会場データ venues/, route.wasm)
src/       TypeScript(画面は views/、動線は route/)
cpp/       動線の計算(C++ → WebAssembly)
scripts/   ビルド(public のコピー、Service Worker の生成、wasm のコンパイル)
tools/     同梱の会場データの生成スクリプト
```

外部ライブラリは使っていません(開発時の TypeScript のみ)。

## 注意

取り込んだサークル一覧や公式カタログの画像などは他の人の情報のため、アプリに同梱せず、リポジトリにも入れません(端末側で読み込む)。
