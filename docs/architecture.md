# アーキテクチャ

## 全体構成

```mermaid
flowchart TB
  subgraph client [Tauri App]
    WebView[Next.js on WebView]
    RustCore[Rust Core]
  end

  subgraph atproto [AT Protocol]
    PDS_A[User A PDS]
    PDS_B[User B PDS]
  end

  subgraph backend [Lightweight Backend]
    Indexer[Indexer API]
    OGP[OGP Generator]
  end

  WebView -- "XRPC putRecord / getRecord" --> PDS_A
  WebView -- "XRPC getRecord" --> PDS_B
  WebView -- "GET /api/thread/:uri" --> Indexer
  Browser[Browser / SNS Crawler] -- "GET /thread/:id" --> OGP

  Indexer -. "subscribeRepos (Firehose)" .-> PDS_A
  Indexer -. "subscribeRepos (Firehose)" .-> PDS_B
```

### レイヤーの役割

| レイヤー | 技術 | 責務 |
|---|---|---|
| **アプリシェル** | Tauri (Rust) | ウィンドウ管理、ネイティブ API（ファイルアクセス、通知等）、将来のモバイル対応 |
| **フロントエンド** | Next.js (React) | UI 描画、PDS への XRPC 通信、状態管理。Tauri の WebView 内で SSG / CSR として動作 |
| **データ保存** | AT Protocol PDS | 各ユーザーの PDS にカスタム Lexicon レコードを読み書き |
| **軽量バックエンド** | Hono + Cloudflare Workers / Vercel | OGP の動的生成、Public Event の投稿集約（インデクサー） |

## AT Protocol との関わり方

### 設計方針

- **Bluesky 標準の Lexicon (`app.bsky.*`) は使わない**。投稿データはすべてカスタム Lexicon に閉じる。これにより Bluesky のタイムラインを一切汚染しない。
- **クロスポストは例外**。ユーザーが任意で実行する「シェア投稿」のみ `app.bsky.feed.post` を使い、Trailcast スレッドの URL をリンクとして含める。
- **リプライ・リアクションは持たない**。データモデルをシンプルに保ち、他ユーザーの PDS へのデータ分散による複雑さを排除する。
- **位置情報 (`location`) はデバイスの現在地のみ**。投稿時に位置情報トグルが ON の場合に Geolocation API / ネイティブ GPS で取得する。写真の EXIF 位置情報とは独立して管理し、EXIF の読み取りはユーザーの任意（オプトイン）とする。
- **Bluesky 投稿からのインポートをサポート**。自分の過去の `app.bsky.feed.post` を選択してチェックポイントに変換できる。インポート元の AT URI を `sourceRef` に保持し、Web 閲覧版で元投稿へのリンクを表示可能にする。インポート時は位置情報なし。

### 認証

Web 版は AT Protocol OAuth（Public client、DPoP）を使う。SDK（`@atproto/oauth-client-browser` 0.5.22 / `@atproto/oauth-client` 0.10.2）が IndexedDB の `@atproto-oauth-client`（v1）の `session` にトークンと鍵を保持する。`@atproto/oauth-client-browser` 0.3.41 と同じ形式で、データの書き換えは不要。更新時のタブ間排他は SDK の Web Locks に委ねる。

起動時は OAuth コールバック（fragment または query）を優先して一度だけ処理する。通常は localStorage に保存した直近の DID（`trailcast:last-did`） を使い `restore(did)` で復元する。未移行なら SDK の入口キー（`@@atproto/oauth-client-browser(sub)`）にある DID を退避してから `init()` を呼ぶ。これにより一時エラーで SDK の入口キーが消えても再試行できる。認証に成功してから Agent を作成し、直近の DID を保存する。

ログイン状態を確認できない間は書き込みを許可しない。「もう一度試す」または `online` イベントで初期化をやり直し、処理中だけ Promise を共有する。「ログインし直す」を選ぶと復元用の DID を消してログイン画面に進む。公開スレッドとプロフィールでは本文を表示したまま、画面上部に案内を出す。保存済み DID がなく、認可コールバックでもない場合は、`client-metadata.json` の取得に失敗しても未ログインで閲覧できる。

SDK はそのままの `TypeError` を保存データの破損と判断するため、`fetch` と応答本文の読み取りで発生した `TypeError` は `cause` を保持した別の `Error` でラップする。投稿の自動再送はしない。処理済みの認可コードは再送せず、交換に失敗したら再ログインを案内する。

ログアウト・アカウント切り替え時は旧 DID を破棄する。回復不能なセッション失効（`invalid_grant` など）や対象 DID の削除通知では、他タブを含めて Agent と認証状態を解除し、再ログインを案内する。遅れて完了した復元やプロフィール取得で古い状態を戻さない。

再ログインの原因を切り分けるため、認証の段階と結果の分類だけを端末内（localStorage、最大 100 件）に残す（`src/lib/auth-diagnostics.ts`）。DID・URL・トークン・例外の文言は保存せず、外部にも送らない。設定画面でコピーと消去ができる。

ログは同じ端末のタブで共有する。SDK の更新・削除の通知（`onSessionUpdated` / `onSessionDeleted`）は、起きたタブに加えて別タブにも届くが、記録するのは起きたタブだけとする。したがって `refresh` の `count` は、別タブからの通知を含まない実際の更新回数になる（ログイン時の最初の保存は `callback` に含める）。ただし、複数のタブが別々の出来事を同時に書いたときは、片方が失われることがある。SDK は入口キーを消してから削除を通知するので、`delete` の `entryKeyBefore` は未観測（`null`）とする。

### 画面遷移と共通ヘッダ

画面遷移は Next.js のルータを使わず、`src/lib/use-navigation.ts` が history API を直接扱う。アプリ内の「戻る」が戻ってよい画面は `src/lib/nav-history.ts` が追跡する。

- 画面の並びはメモリに持ち、`history.state` には画面の id（`trailcastScreenId`）だけを入れる。Next.js の管理キーとモーダルの印（`modal` / `modalIds`）は残す。モーダルのエントリは開いた画面の id を引き継ぐので、画面の数に入らない
- 戻るのは、同じタブの今回の読み込みで積んだと確認できる画面だけ。直リンク・新しいタブ・再読み込みのあとはホームへ replace する。ブラウザの戻る/進むには手を加えない
- `replace` は元の戻り先を引き継ぐ。ログイン・ログアウト・削除のあとは `reset: true` で遷移先を起点にする

ホーム以外の画面の先頭には `src/components/ui/app-header.tsx` を置く。戻り先がホームのときは「戻る」とホームへのリンクを「ホームへ」1 つにまとめる。スレッド詳細は `overlayProgress` を渡し、高さ 56px の固定行として本文に重ねる。ホーム・LP・認証コールバック（/auth/callback）には置かない。

詳細の固定行には「共有」と、本人なら「編集」、他のユーザーのスレッドなら星付きの「保存」（40rem 以上では「ブックマーク」）を置く。21rem 未満で固定タイトルを隠し、19rem 未満で固有操作を「操作」シートにまとめる。本文の見出しは省略しない。未認証時は「共有」と「ログイン」を表示し、認証の復元に失敗したときは「共有」を残してログイン導線を案内帯に集約する。

## カスタム Lexicon 設計 (`net.shino3.trailcast`)

スレッドごとの記録項目（`thread.fields` / `post.fields`）の仕様は [custom-fields.md](./custom-fields.md) を参照。
記録項目を使った絞り込み・記録帳・ふりかえりの仕様は [record-mode.md](./record-mode.md) を参照。
残 issue（#64 / #74 / #62）の実装仕様は [remaining-spec.md](./remaining-spec.md) を参照。

### `net.shino3.trailcast.thread`

スレッド（イベント）の親レコード。作成者の PDS に保存される。

| フィールド | 型 | 必須 | 説明 |
|---|---|---|---|
| `title` | string | Yes | スレッドのタイトル（最大 100 文字） |
| `description` | string | No | 概要テキスト（最大 500 文字） |
| `visibility` | string (enum) | Yes | `private` / `public` |
| `coverImage` | blob | No | カバー画像 |
| `createdAt` | datetime | Yes | 作成日時 |
| `defaultView` | string | No | スレッド詳細を開いたときの表示。`timeline`（省略時）/ `log`（記録帳）/ `review`（ふりかえり）。表示の設定のみで投稿には影響しない |

### `net.shino3.trailcast.post`

スレッド内のチェックポイント（投稿）レコード。投稿者の PDS に保存される。

| フィールド | 型 | 必須 | 説明 |
|---|---|---|---|
| `thread` | ref (at-uri) | Yes | 紐づく `thread` レコードの AT URI |
| `text` | string | No | テキスト（最大 200 文字） |
| `images` | array of blob | No | 画像（最大 4 件） |
| `location` | object | No | デバイスの現在地。位置情報トグル ON 時のみ記録。`{ latitude: string, longitude: string, altitude?: string }`（WGS84 の 10 進度を 10 進文字列で。例 `"35.6812362"`）。2026-10 以前の record は number を持つことがあり、読み取りは両方を受ける（`src/lib/location.ts`、#64） |
| `checkpointAt` | datetime | Yes | チェックポイント時刻（初期値は投稿時刻、あとから編集可） |
| `exif` | object | No | 写真から抽出したメタデータ（撮影位置・時刻等）。ユーザーが任意で付与（オプトイン）。意図的に削除可能。`location` とは独立したデータ |
| `sourceRef` | ref (at-uri) | No | Bluesky 投稿からインポートした場合の元投稿 AT URI |
| `createdAt` | datetime | Yes | 投稿日時 |

### `net.shino3.trailcast.bookmark`

他ユーザーのスレッドをお気に入り登録するレコード。閲覧者の PDS に保存される。

| フィールド | 型 | 必須 | 説明 |
|---|---|---|---|
| `subject` | ref (at-uri) | Yes | ブックマーク対象の `thread` レコードの AT URI |
| `createdAt` | datetime | Yes | ブックマーク日時 |

### レコード間のリレーション

```mermaid
erDiagram
  THREAD ||--o{ POST : "has many"
  THREAD ||--o{ BOOKMARK : "bookmarked by"

  THREAD {
    string title
    string description
    string visibility
    blob coverImage
    datetime createdAt
  }

  POST {
    at_uri thread
    string text
    blob[] images
    object location
    datetime checkpointAt
    object exif
    at_uri sourceRef
    datetime createdAt
  }

  BOOKMARK {
    at_uri subject
    datetime createdAt
  }
```

## Tauri アプリ構成

### Next.js の役割

Tauri の WebView 内で動作するフロントエンドとして Next.js を使用する。

- **SSG (Static Site Generation)** でビルドし、Tauri にバンドルする
- ルーティングやコンポーネント設計には App Router を活用
- PDS との通信はクライアントサイド（CSR）で `@atproto/api` を使用

Tauri 内での利用のため、SSR / API Routes は使用しない。サーバーサイドの処理が必要な場合は軽量バックエンド側に委譲する。

### Rust Core の役割

- OAuth トークンのセキュアな保持・更新
- ファイルシステムアクセス（写真の EXIF 読み取り等）
- 将来的なモバイル対応時のネイティブ機能ブリッジ

## 軽量バックエンド

### 必要な理由

1. **OGP 生成**: SNS クローラーは JavaScript を実行しないため、`trailcast.shino3.net/thread/:id` へのリクエストに対してサーバーサイドで `<meta>` タグを含む HTML を返す必要がある
2. **Public Event の投稿集約**: Public スレッドでは複数ユーザーの PDS にデータが分散するため、それらを束ねるインデクサーが必要

### 技術選定（候補）

| 候補 | 長所 | 短所 |
|---|---|---|
| Hono + Cloudflare Workers + D1 | 低コスト、エッジ実行、D1 で SQL 利用可 | Firehose の常時接続に制約あり |
| Hono + Vercel (Edge Functions) | Next.js との親和性、デプロイ容易 | 長時間の Firehose 接続には不向き |
| 専用の小型サーバー（VPS 等） | Firehose の常時購読が安定 | 運用コスト・管理負荷 |

### インデクサーの動作（採用: Cloudflare D1 + A+C 方式）

Firehose の常時購読は採らない。Workers は長時間接続に向かず、専用サーバの運用コストに見合わないため。代わりに次の 2 経路でインデックスを維持する。

| | 方式 | 役割 |
|---|---|---|
| **A** | クライアント write-through | 投稿・編集・削除の直後にクライアントが `/api/index/post` を叩き、即座に反映する |
| **C** | オンデマンド同期 | 設定画面の「同期」から自分の repo を全走査し、インデックスを作り直す。A の取りこぼしと失敗の回復手段 |

将来 Public スレッドが本格運用され A+C で追いつかなくなったら、Firehose / Jetstream 購読を再検討する。

#### 原則

- **正本は常に PDS。D1 は at-uri の紐付けだけを持つ導出キャッシュ**で、全消ししても各ユーザーの同期で完全に再構築できる。本文・画像・位置情報は D1 に置かない。
- **インデックス対象は Public スレッドのみ。** Private Event はスレッド作成者の PDS に直接 `listRecords` するだけで済むため、インデクサーを通さない。
- **書き込みは必ずサーバ側で検証する。** クライアントは post の at-uri を渡すだけで、Worker が投稿者の PDS に `getRecord` して実在と `thread` フィールド、スレッドの `visibility` を確認してから行を作る。これによりクライアント認証なしで、嘘の紐付けを書き込めない構造になる。
- **読み取りは D1 を優先し、失敗したら PDS 直読みにフォールバック**する。D1 が落ちてもアプリは従来の挙動で動き続ける。
- **インデックスからの削除は PDS からの削除に従属させる。** 「インデックスだけ消す」API は用意しない（本人確認の仕組みが必要になるため）。ユーザーは PDS 上のレコードを消してから同期すれば、世代 GC でインデックスからも落ちる。

#### スキーマ・API

`db/schema.sql`（`post_index` / `sync_state`）と `functions/api/index/*` を参照。

| endpoint | 用途 |
|---|---|
| `GET /api/index/thread?uri=` | スレッドに紐づく post の at-uri を `checkpoint_at` 昇順で返す |
| `POST /api/index/post` | 1 件を検証して upsert。PDS 上に無ければ行を削除（削除の伝播） |
| `POST /api/index/sync` | 指定 repo を 1 ページずつ走査し、走査後に同じ API で GC を行う |
| `GET /api/index/status?did=` | 最終同期日時・インデックス件数 |

同期はクライアントが次の 2 段階で進める。投稿の URI は、要求した DID と投稿コレクションに一致し、有効なレコードキーを持つものだけを受け入れる（個別検証時は PDS 応答の URI とも照合する）。

1. **走査**: 1 回に 20 件ずつ進める。2 ページ目以降は、初回にサーバが発行した `startedAt` と前回の `cursor` を送り、`done: true` まで続ける。走査の終了時点では古い行を一括削除せず、同期日時も更新しない。
2. **GC**: `{ did, phase: "gc", startedAt }` を送る。サーバは `startedAt` を現在時刻以下に制限し、同じ著者の `indexed_at < startedAt` の行を古い順に最大 16 件ずつ PDS で再確認する。Public スレッドの投稿は更新し、削除済み・対象外だけを削除する。残りがあればクライアントが再度 GC を呼ぶ。残りがなくなった時点で初めて `sync_state` を更新し、`done: true` と `postCount` を返す。

ページ上限到達や継続に必要な情報の欠落は同期の中断として扱う。

検証のための PDS・DID document の取得は、次の決まりに従う。

- **キャッシュしない。** `cache: "no-store"` で取得し、編集・削除・公開設定の変更をすぐ反映する。1 時間キャッシュする OGP 用の取得とは関数を分ける。DID → PDS の解決結果とスレッドの公開設定は、1 リクエスト内でだけ使い回す。
- **一時的な失敗では消さない。** 「レコードが無い」とみなすのは HTTP 404 と、HTTP 400 の `RecordNotFound` だけ。429・5xx・通信の失敗・DID の解決失敗・不正な応答（URI の不一致、投稿の `thread`・`checkpointAt` の欠落や不正、`public` / `private` 以外の `visibility` など）は「確認できなかった」として、そのリクエスト（1 投稿・走査 1 ページ・GC 1 回）では何も書かず消さず、502 を返す。DID を解決できないときに `bsky.social` へは問い合わせない。このため、スレッド所有者の PDS が長期間止まっていると、そのスレッドへの投稿を含む同期は 502 で止まり、復旧するまで完了しない。
- **外部への呼び出しを 1 実行 50 回以内に収める**（Cloudflare 無料枠の上限）。全件が別スレッド・別所有者でも、走査は 2 + 20 × 2 = 42 回、GC は 1 + 16 × 3 = 49 回。1 回の件数を変えるときは、この計算と `src/lib/index-api.ts` の繰り返し上限（走査 250 回・GC 320 回）も見直す。
- **宛先を公開ドメインに限る。** DID document の `serviceEndpoint` は `https:` だけを許可し、ポート指定・ユーザー情報・IP アドレス（別表記を含む）・`localhost`・`.local`・`.internal`・末尾ドット付きのホスト名は拒否する。`did:web:` のホスト名も同じ基準で調べる。許可しない宛先へは通信せず、「確認できなかった」として扱う。
- **応答を待ちすぎない・読みすぎない。** リダイレクトは追わない（`redirect: "manual"`）。1 回の取得は本文の読み取りまで含めて 5 秒、応答は 2 MB まで。3xx・時間切れ・サイズ超過も「確認できなかった」として扱う。404 も本文を読み切れたときだけ「レコードが無い」とみなす。

#### 入力の上限と無料枠の保護

- **入力に上限を設ける。** `/api/index/*` の POST 本文は 4 KB まで（超えたら 413）。`sync` の `cursor` は 512 文字まで（超えたら 400）。サイズは `Content-Length` だけでなく、実際に読んだバイト数でも確かめる。
- **レート制限は Cloudflare の WAF で行う。** コード側には持たない。`trailcast.shino3.net` の `/api/index/` で始まるパスに、IP 単位で 10 秒 20 回の制限を設定する前提（ダッシュボードで設定する）。
- **`trailcast.pages.dev` への POST は 403 にする。** WAF は独自ドメインにしか掛からないため、`/api/index/*` への直接の POST を拒否する。判定はホスト名の完全一致で、プレビュー（`<hash>.trailcast.pages.dev`）と dev（`trailcast-dev.pages.dev`）は対象外。
- **静的ファイルでは Functions を実行しない。** `public/_routes.json` で、ビルド成果物・アイコン・OGP の既定画像を除外し、Functions の実行回数を抑える。スレッドやプロフィールの URL は OGP の書き換えと SPA フォールバックに Functions が要るので、除外に加えない。

## 未確定事項

- [ ] Next.js の SSG 出力を Tauri にバンドルする具体的なビルドパイプライン
- [ ] Tauri Mobile (iOS / Android) の対応時期と優先度
- [ ] AT Protocol OAuth (DPOP) の Tauri 内での具体的な実装方式
- [ ] Public Event の「参加者」管理の仕組み（招待制 / リンク共有制）
- [ ] Web 閲覧版をフル機能のクライアントにするかどうか（読み取り専用 vs 投稿も可能）
