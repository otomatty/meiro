# エージェント向けの手引き

作業の前に [README.md](README.md) のディレクトリ構成を読んでください。

## 使う道具

- パッケージ管理には Bun を使う。npm、pnpm、yarn は使わない。
- Node.js の版は `.node-version`、Bun の版は `package.json` の `packageManager` で決める。
- ビルド・整形・リント・テストには Vite+（`vp`）を使う。ESLint や Prettier は使わない。
- インデントはタブ、コードのコメントは英語、文書は日本語で書く。

## 変更したら必ず実行する

```sh
bun run check
bun run test
```

整形の指摘は `bun run format` で直す。コミット前フックはステージ済みファイルの整形・リント、全体の型チェック、ステージ済みの無効化コメントの検査を行う。`--no-verify` でフックを飛ばさない。

テストは `test/` に書き、DOM や three.js に依存しない計算を確かめる。不具合を直すときは、先に再現するテストを書く。

## 設計の決まり

- `prototypes/shibuya/src/shared/` は three.js・DOM・Node.js に依存させない。
- 同じ入力には同じ結果を返す。乱数が必要なときは `shared/random.ts` の `createRandom` を使う。
- ゲーム内の文章は `prototypes/shibuya/src/escape/content.ts` に置く。

## 決まっていること

- 舞台は実在する東京の街で、最初は渋谷。建物・道路・都市設備・橋は国土交通省 PLATEAU、標高は国土地理院の標高タイルを加工して使う。出典を画面と文書に書く。
- リポジトリと公開先には汎用の壁で作った公開用データ（`prototypes/shibuya/public/chunk-public/`）だけを置く。実物の外観（看板など）を含む手元専用データ（`prototypes/shibuya/public/chunk/`）はコミット・配布・公開しない。
- 低スペックの PC のブラウザで動くことを目標にする。
- いまの遊びは、ホラー要素のある脱出ゲーム「夜明けまでの区画」（実時間で約 30 分）。
- 既存の作品のキャラクター・絵・名前・画面を写さない。

## TypeScript の設定

各設定は `tsconfig.base.json` を読み込む。ファイルの置き場所で適用される設定が決まる。

| ファイル                  | 対象                                      | 使える型                                                 |
| ------------------------- | ----------------------------------------- | -------------------------------------------------------- |
| `tsconfig.prototype.json` | `prototypes/shibuya/src/`                 | DOM                                                      |
| `tsconfig.test.json`      | `test/`、`prototypes/shibuya/src/shared/` | ECMAScript と既存のテスト・共通処理に必要な共通 API の型 |
| `tsconfig.node.json`      | `scripts/`、Vite・Vitest の設定ファイル   | Node.js                                                  |

Lint では `any` とその危険な使い方、非 null アサーション（`!`）、根拠のない `as`、`@ts-ignore`、待っていない Promise や Promise の誤用、`switch` の分岐漏れを禁止する。`@ts-expect-error` には説明を書く。外から来るデータは `unknown` で受けて検査する。

## Lint のルール

Oxlint のプラグインは `typescript`、`unicorn`、`oxc`、`import`、`promise`、`vitest` を使う。
`correctness`、`suspicious`、`perf`、`pedantic` はエラーにし、警告が出たときも検査を失敗させる。
`style` と `restriction` には書き方の好みに関わる規則が多いため、種類ごとの有効化はしない。

| 無効にしたルール                             | 理由                                                    |
| -------------------------------------------- | ------------------------------------------------------- |
| `typescript/prefer-readonly-parameter-types` | three.js のオブジェクトなど、引数を更新する処理がある。 |
| `eslint/max-lines`                           | ファイルの行数上限は別の issue で決める。               |
| `eslint/max-lines-per-function`              | 関数の行数上限は別の issue で決める。                   |
| `eslint/max-depth`                           | ネストの深さの上限は別の issue で決める。               |
| `eslint/max-classes-per-file`                | ファイルごとのクラス数上限は別の issue で決める。       |
| `import/max-dependencies`                    | ファイルごとの依存数上限は別の issue で決める。         |
| `eslint/no-inline-comments`                  | 描画の数値などは同じ行に補足があると読みやすい。        |
| `vitest/no-conditional-in-test`              | 地形の探索やテストデータの前提確認に分岐を使う。        |

無効化が必要な行の直前に `// oxlint-disable-next-line <ルール名> -- <理由>` と書く。理由は英語で書く。
`bun run check` は理由のない無効化、ファイルや範囲の無効化、使われていない無効化を検出する。
