# 開発ガイド

- 画面は [App.tsx](src/web/App.tsx)、API は [app.ts](src/worker/app.ts) から辿れる。構成は [設計資料](docs/architecture.md) を参照。
- 部品一覧の UI は [parts/list](src/web/components/parts/list)、検索・集計・保存は [features/parts](src/worker/features/parts) にある。単位変換など画面と API で共通の処理は [shared](src/shared) に置く。
- 基本の確認は `pnpm lint`、`pnpm test`、`pnpm build`。データを書き込む API・ブラウザテストにはローカルのテスト用 DB を使う。
