# Trailcast

旅・オフ会・謎解きなどの記録をスレッド形式で残すアプリ。データは AT Protocol の PDS（Lexicon `net.shino3.trailcast.*`）。
仕様は `docs/`（product / architecture / custom-fields / record-mode / remaining-spec）が正。

## 構成
- Next.js 16（`output: "export"` の静的出力 → `out/`）+ React 19 + zustand + Tailwind 4
- ルーティングはクライアント側（`src/lib/app-routes.ts`）。URL は `/{did|handle}/{rkey}` など。dev では next.config の fallback rewrite で全パスを `/` に戻す
- 戻る・共通ヘッダ: `src/lib/nav-history.ts`、`src/components/ui/app-header.tsx`（決まりは `docs/architecture.md`）
- 画面: `src/components/screens/*`、記録モード: `src/components/record/*`、記録項目入力: `src/components/ui/{fields-entry,field-inputs,tag-input}.tsx`、絞り込み: `src/components/ui/filter-{summary-row,sheet,empty-state}.tsx`（純関数は `src/lib/record-conditions.ts`）
- 記録項目の純関数: `src/lib/fields*.ts`（テストあり）
- Cloudflare Pages Functions（OGP・Public スレッドの集約インデックス、D1）: `functions/`、`wrangler.toml`
- 高さ・角丸・余白・文字・枠線は @theme のトークンを使う。表は `docs/ui-tokens.md`
- `src-tauri/`・`mock/`（Astro の雛形）・`TODO.md` は現状の開発対象外

## 起動（このサーバー）
- `source ~/.nvm/nvm.sh` が必要
- **`npm run dev` は `-H 0.0.0.0` で公開してしまう。使わない。** 代わりに:
  ```bash
  npm run prepare:client-metadata
  NEXT_PUBLIC_API_MOCK=1 npx next dev --turbopack -H 127.0.0.1 -p <空きポート>
  ```
  - `ss -ltnp` で空きを確認してから起動。確認後は PID を確かめて `kill <pid>`
- `NEXT_PUBLIC_API_MOCK=1`: OAuth 無しでログイン済み状態とサンプルデータを再現（`src/lib/api-mock.ts`）。書き込みは保存されない（一部 501）
  - スレッド詳細: `/did:plc:trailcastuimock/3mockthread001`
  - 謎解き（記録項目つき）: `/did:plc:trailcastuimock/3mocknazo000`（0 件）/ `3mocknazo005`（5 件）/ `3mocknazo080`（80 件）
- 実ログイン（OAuth）は `127.0.0.1` 経由が前提。ヘッドレスでは基本モックで確認する

## テスト
- 単体: `npx vitest run <対象ファイル>`（`src/**/*.test.ts`、jsdom なし、TZ=Asia/Tokyo 固定）
- lint: `npx eslint <対象>`
- 全件（`npm test` / `npm run lint` / `npm run build`）は PR 前に 1 回だけ

## UI 確認
- `ui-check` skill の手順。スマホ幅 390 が主
- 主な確認対象: ホーム、スレッド詳細（タイムライン / 記録（分析・一覧））、チェックポイント投稿・編集（記録項目入力）、スレッド編集（記録項目・タググループ定義）、絞り込み（閉じた行・シート）
- 空・少数・多数の状態を見る（謎解きモックの 0 / 5 / 80 件を使う）
- 過去の画面キャプチャは `docs/screenshots/`

## 罠
- worktree では `source ~/.nvm/nvm.sh` が止められることがある → `PATH=$HOME/.nvm/versions/node/v24.20.0/bin:$PATH`
- worktree に node_modules を symlink すると `.gitignore` の `node_modules/` に当たらず未追跡に出る。commit に巻き込まない
- dev で新しく足したトークンの class が CSS に出ないときは、worktree の `.next/dev` と `.next/cache` を消して起動し直す
- タイムラインの日付グループはブラウザのローカル時刻。テストは JST 固定
- `ThreadRecord.sortOrder` などは既定値なら書かない慣習
