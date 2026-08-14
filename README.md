# ほりほりドリル 全埋め配置ソルバー

設計図の対象マスを、利用可能な鉱石で隙間なく埋める配置を、利用者のブラウザ内だけで計算する静的Webアプリです。必須属性を指定した場合は、選択した全属性を各1個以上含む解だけを一致解として数えます（AND条件）。0個選択は条件なしです。後段フィルターは保持した解IDだけが対象で、探索時の必須属性とは別です。解の詳細は IndexedDB へ解IDだけを保持し、表示時に鉱石マスターから復元します。

公開URL: https://rakua-laqua.github.io/horihori/

探索処理は GitHub Pages のサーバーでは実行しません。ページは HTML / CSS / JavaScript / Worker / 鉱石JSON を配信するだけです。

## セットアップ

```bash
npm install
```

このリポジトリは GitHub Pages のサブパス `/horihori/` で動作します。開発サーバーも同じベースパスを使います。

```text
http://localhost:5173/horihori/
```

## コマンド

```bash
npm run dev          # 開発サーバー
npm test             # Vitest（仕様書26章の自動テスト）
npm run typecheck    # TypeScript 検査
npm run build        # 本番ビルド
npm run preview      # ビルド結果の確認
```

## 設計

- `src/data/ores.v1.json` が35鉱石の単一マスターです。外部サイトのスクレイピングは行いません。
- 許可する変形は原形と左右反転のみです。回転と上下反転は生成しません。
- ソルバー本体（`src/solver`）は DOM / Worker / IndexedDB に依存しない純粋関数です。MRV、合法配置の事前生成、セル候補索引、TypedArray による被覆状態を使います。
- 探索は `src/workers` の module Worker プールで実行します。上位分岐を決定的に分割するため、Worker 数が変わっても解ID集合は一致します。共有メモリは使いません。
- 一致解のIDは既定2000件バッチで IndexedDB へ保存します。保持上限（既定5000、最大50000）は全Worker共通で、SearchSession の直列保存だけが上限を裁きます。stop は上限で探索停止、count はID保持を止めて一致総数を最後まで数えます。
- UI は終端・ページ・フィルター変更時だけ結果ページを読みます。全解をメインメモリや DOM に保持しません。
- 完走かつ条件一致数と保持数が一致するときだけ「条件に合う全配置」と表示します。保持上限での停止は総数未確定であり、全探索完了や全配置とは表示しません。
- Vite の `base` は `/horihori/` です。ルーターは使いません。

## 計算の実行場所

全探索は開いているブラウザの CPU だけで行います。解の保存もその端末の IndexedDB です。サーバーへ盤面や結果を送りません。
