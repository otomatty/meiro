# meiro

meiro は、実在する東京の街をドット絵の主人公で歩くブラウザゲームです。最初の舞台は渋谷です。低スペックの PC のブラウザで動くことを目標としています。現在はホラー要素のある脱出ゲーム「夜明けまでの区画」を遊べます。ゲーム内の夜明けまでは実時間で約 30 分です。

## 始め方

Node.js と Bun は `.node-version` と `package.json` に指定された版を使います。リポジトリのルートで実行します。

```sh
bun install
bun run tokyo:dev
```

PC のブラウザで [http://localhost:5180/](http://localhost:5180/) を開きます。遊び方、データ形式、静的サイトへの配置は [渋谷の試作の README](prototypes/shibuya/README.md) を参照してください。

## コマンド

| コマンド                | 用途                                                                 |
| ----------------------- | -------------------------------------------------------------------- |
| `bun run tokyo:dev`     | ポート 5180 で開発サーバーを起動する                                 |
| `bun run tokyo:build`   | 手元専用の渋谷データを生成する。公開用の生成には `--public` を付ける |
| `bun run tokyo:web`     | 公開用の静的サイトを `prototypes/shibuya/dist/` に出力する           |
| `bun run typecheck`     | 画面・テスト・スクリプトと設定ファイルを型チェックする               |
| `bun run check`         | 型、整形、リント、無効化コメントを検査する                           |
| `bun run lint:comments` | リントの無効化コメントを検査する                                     |
| `bun run format`        | コードと文書を整形する                                               |
| `bun run test`          | テストを実行する                                                     |

## ディレクトリ構成

| パス                             | 内容                                             |
| -------------------------------- | ------------------------------------------------ |
| `prototypes/shibuya/`            | 渋谷の試作と公開用データ                         |
| `prototypes/shibuya/src/engine/` | スプライトと画面効果                             |
| `prototypes/shibuya/src/shared/` | ブラウザ、生成スクリプト、テストで使う計算       |
| `prototypes/shibuya/art/`        | 画像の加工手順とデータ生成用の設定               |
| `scripts/tokyo/`                 | 東京の地形や建物などのデータを加工するスクリプト |
| `test/`                          | 地形や移動、脱出ルールなどのテスト               |

## データの扱い

リポジトリと公開先には、汎用の壁で作った `prototypes/shibuya/public/chunk-public/` のデータだけを置きます。看板など実物の外観を含む `prototypes/shibuya/public/chunk/` は手元専用です。コミット・配布・公開はしません。既存の作品のキャラクター・絵・名前・画面は写しません。

## 出典

建物・道路・都市設備・橋は、国土交通省 Project PLATEAU「3D 都市モデル（東京都渋谷区）2025 年度」を加工して使用しています。標高は国土地理院の標高タイル（DEM5A）を加工して使用しています。出典はゲーム画面にも表示します。[PLATEAU の案内と利用条件](https://www.mlit.go.jp/plateau/start-guide/) · [国土地理院の標高タイル](https://maps.gsi.go.jp/development/ichiran.html) · [公開用データの出典](prototypes/shibuya/public/chunk-public/ATTRIBUTION.md)

残りの作業は [meiro の issue](https://github.com/otomatty/meiro/issues) にまとまっています。
