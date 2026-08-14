# ほりほりドリル 全埋め配置ソルバー

設計図の対象マスを、利用可能な鉱石で隙間なく埋める**すべての配置**を、利用者のブラウザ内だけで計算する静的Webアプリです。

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
- 解は 200 件前後のバッチで IndexedDB へ保存し、UI は表示ページ付近だけを読みます。全解をメインメモリや DOM に保持しません。
- 完走（全 Worker 終了かつ全バッチ保存成功）のときだけ「全配置」「全探索完了」と表示します。停止・容量不足・Worker異常・再読込は未完了です。
- Vite の `base` は `/horihori/` です。ルーターは使いません。

## 計算の実行場所

全探索は開いているブラウザの CPU だけで行います。解の保存もその端末の IndexedDB です。サーバーへ盤面や結果を送りません。
