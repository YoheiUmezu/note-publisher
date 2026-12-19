# SPEC.md — note.com 自動投稿パイプライン（日→英 トレンド記事自動生成システム）

| 項目 | 値 |
|---|---|
| 文書バージョン | 0.1.0（レビュー用ドラフト） |
| 作成日 | 2026-12-07 |
| ステータス | 実装フェーズ移行前・レビュー待ち |
| 対象読者 | 実装エンジニア（本人） |

---

## 0. 目的とスコープ

日本の一次情報（PR TIMES、ニュース、Reddit の r/JapanTravel 等）を自動収集し、英語圏向けの SEO 記事とアイキャッチ画像を Cloudflare Workers 上で生成、Cloudflare Tunnel 経由でローカル macOS 環境の Playwright に連携し、**note.com へ下書き（draft）保存する**までを 24 時間サイクルで自動化する。

**スコープ外**: 記事の公開（publish）操作（初期は人間が手動で公開）、note.com 以外への投稿、Web フロントエンド、収益化・広告運用。

**最重要の安全方針**: 投稿は常に **下書き保存固定**。`NOTE_DRAFT_ONLY` を `false` にする変更は本仕様書のレビュー承認を前提とし、コード上もビルド時に別途明示的な環境変数がない限り draft になるよう二重化する。

---

## 1. システム全体構成とデータフロー

### 1.1 技術選定（確定事項）

| 領域 | 選定 | 理由 |
|---|---|---|
| 記事生成 LLM | **Cloudflare Workers AI `@cf/meta/llama-3.3-70b-instruct-fp8-fast`（Markdown 出力）** | Workers 内完結で外部 API 呼び出し・シークレット管理・レイテンシの問題を回避。フォールバックは将来の拡張として Gemini API を `LLM_PROVIDER` env で切替可能な構造にする（Phase 3 実装時点では Workers AI のみ） |
| 画像生成 | **Workers AI `@cf/black-forest-labs/flux-1-schnell`** | 高速・低コスト。出力 1024×576（16:9）で note 見出し画像に適する |
| 一時画像保管 | **Cloudflare R2** | Base64 直送の 4〜6MB 制約を回避。署名付き URL（TTL 1 時間）でローカルへ受け渡し |
| ローカル Webhook サーバー | **Hono（Node.js 22 / TypeScript）** | 軽量、Zod 連携が素直、型安全 |
| ブラウザ自動化 | **Playwright + Chromium**（`auth.json` = storageState） | セッション再利用でログイン回数を最小化し bot 検知を回避 |
| 状態管理 | **Workers KV** | seen_urls の重複排除、run state、デッドレター |
| スケジュール | **Cron Triggers `0 0 * * *`（UTC）= 毎日 09:00 JST** | JST 固定。夏時間のない日本では UTC+9 固定で問題ない |

### 1.2 構成図

```
┌──────────────────────── Cloudflare ────────────────────────┐
│  Cron Trigger (09:00 JST)                                   │
│      │                                                      │
│  Workers (note-auto-publisher)                              │
│      ├─ fetch RSS / Reddit JSON  ──► KV seen_urls 重複排除  │
│      ├─ Workers AI (Llama 3.3 70B) ──► 英語記事 JSON       │
│      ├─ Workers AI (FLUX schnell) ──► R2 アイキャッチ画像   │
│      └─ POST Webhook ──(Cloudflare Tunnel: cloudflared)──┐  │
└──────────────────────────────────────────────────────────┼──┘
                                                           ▼
                              ┌────── ローカル macOS ─────────────────┐
                              │ Hono サーバー (:8788)                │
                              │   ├─ 認証ヘッダ検証 + Zod バリデーション│
                              │   └─ articles/queue/<ulid>.json 保存  │
                              │        │ (npm run post 単発実行)      │
                              │        ▼                            │
                              │ Playwright (Chromium + auth.json)   │
                              │   └─ editor.note.com/new へ下書き保存│
                              │        ├─ 成功 → 本文と画像を削除し受領だけ残す
                              │        └─ 失敗 → screenshot + 通知    │
                              └─────────────────────────────────────┘
```

### 1.3 時系列フロー（1 サイクル）

1. `T+0s` Cron Trigger 発火 → `run:state` に `running` を書き込み（前回 `running` のままなら異常検知して通知）
2. `T+10s` RSS/Reddit を並列 fetch（`Promise.allSettled`）、URL 正規化・ハッシュ化して `seen:url:*` と照合
3. `T+20s` 未処理ネタが 0 件 → 正常終了（`lastStatus: "NO_TOPIC"`）。1 件選定（スコアリングは Phase 3 で実装、初期は最新 1 件を採用）
4. `T+30s` LLM で Markdown 本文を生成し、Zod 検証後にコードで最終 JSON を組み立てる（不整合なら最大 2 回リトライ）
5. `T+2min` FLUX で画像生成 → 1024×576 JPEG（品質 80、目標 300KB 以下）に変換 → R2 へ `images/YYYY/MM/DD/<ulid>.jpg` で PUT。公開はしない（presigned URL 発行）
6. `T+3min` ローカル Webhook へ POST（ペイロード全体 1MB 以下に抑える、画像は URL 参照のみ）。成功(200)で `run:state` を `posted` に更新
7. ローカル側で Hono が受信 → キュー保存 → **即時レスポンス 200**（投稿処理は非同期的に行わない。Playwright 実行は別プロセス `npm run post` を手動/別 cron で起動する設計 ※）
8. `npm run post` がキュー先頭 1 件を Playwright で下書き保存 → 成功で本文 JSON と画像を削除し、`posted/` には id・下書き URL・時刻・topic URL だけの受領を残す。失敗で screenshot + 通知 + キューに残す（自動リトライしない）

> ※設計判断: Webhook 受信処理の中で Playwright を起動すると、Worker のフェッチタイムアウト（`fetch` に明示 timeout なしでも Tunnel 経由の長時間接続は不安定）とブラウザ障害が混ざるため、**受信と投稿は分離**する。ローカルは `launchd`（macOS）で毎時 0 分に `npm run post` を起動し、キューが空なら即終了（0 秒で return）する運用とする。
>
> Cron を使わず 1 本だけ作る場合は `local-poster` で `npm run draft -- brief.json`。入力はニュース記事ではなく編集ブリーフ（`category` が `"01"` `"02"` `"03"` `"04"`、`theme`、`angle`、出典付き `facts` 最低 3 件、`observations`、`term`、任意の `seaAngle`、`sceneKey`）である。英語はリードと 4 セクションを分割生成し、見出しは `The habit itself` / `What it quietly protects` / `The logic beneath it` / `Living with it` をコードが付ける。システムプロンプトは `SYSTEM_PROMPT` の蒸留版をそのまま使う。日本語版は英語の逐語訳ではなく、同じ事実と観察から別生成で編集し直す。アイキャッチは毎回 Workers AI の FLUX Schnell で、固定の視覚テンプレートに `sceneKey` のシーンだけを足して新規生成する。タイトルも本文も画像プロンプトに入れない。FLUX は画像バイトが返るまで最大 2 回（失敗時の再試行 1 回）で、成功後や Playwright の再試行では再生成しない。画像と `brief.json` は成功・失敗のどちらでも終了時に削除する。`data/` に残るのは `auth.json` と `ledger.jsonl`（出典 URL を並べた文字列の sha256、draftUrl、日時、status。30 日で削除）だけである。失敗ログとスクリーンショットは 7 日以内かつ最新 3 件まで。本文・ブリーフ・プロンプト全文はログに残さない。絵文字、感嘆符、煽り、一般化、架空の体験談、観光モチーフはコードでも検証する。公開操作は作らない。

---

## 2. リポジトリ構成（モノレポ）

```
note-auto-publisher/
├── package.json                 # workspaces ルート。scripts は各パッケージへ委譲
├── tsconfig.base.json
├── .gitignore                   # auth.json, .env, articles/, screenshots/ 等
├── README.md
├── SPEC.md                      # 本書
├── .github/workflows/ci.yml     # lint / typecheck / test（Phase 3〜）
│
├── worker/                      # ── Cloudflare Workers（生成・スケジューリング）
│   ├── package.json
│   ├── wrangler.toml
│   ├── src/
│   │   ├── index.ts             # エントリ: scheduled() / fetch() のルーティング
│   │   ├── config.ts            # 環境変数の型付きラッパー (Env interface)
│   │   ├── pipeline/
│   │   │   ├── orchestrator.ts  # 1 サイクルの制御（run:state 管理含む）
│   │   │   ├── crawler.ts       # RSS / Reddit 収集 + 正規化
│   │   │   ├── dedup.ts         # KV seen_urls 照合・登録
│   │   │   ├── scorer.ts        # ネタ選定（初期: 最新1件固定）
│   │   │   └── notify.ts        # Workers 側の通知（失敗時）
│   │   ├── generator/
│   │   │   ├── article.ts       # LLM 呼び出し + JSON スキーマ検証 + リトライ
│   │   │   ├── prompt.ts        # システム/ユーザプロンプトの組み立て（定数集約）
│   │   │   ├── image.ts         # FLUX 呼び出し + sharp(WASM) で JPEG 変換・圧縮
│   │   │   └── schema.ts        # 生成 JSON の Zod スキーマ（型の単一情報源）
│   │   ├── delivery/
│   │   │   ├── r2.ts            # R2 へ画像 PUT、presigned URL 発行
│   │   │   └── webhook.ts       # ローカル Webhook POST（シークレットヘッダ付き）
│   │   └── types.ts
│   └── test/
│       ├── crawler.test.ts
│       ├── article.test.ts      # プロンプト出力のスキーマ検証テスト（固定フィクスチャ）
│       └── webhook.test.ts      # ペイロード生成テスト（MSW or fetch mock）
│
└── local-poster/                # ── ローカル macOS（Webhook受信 & 投稿）
    ├── package.json
    ├── .env.example
    ├── data/                    # gitignore（絶対パスは環境変数 DATA_DIR で上書き可）
    │   ├── articles/
    │   │   ├── queue/           # 未投稿の記事 JSON（ULID.json）
    │   │   ├── posted/          # 成功受領のみ（本文・画像は残さない）
    │   │   └── failed/          # 失敗済み（screenshot 参照つきメタ付与）
    │   ├── screenshots/         # 失敗時スクリーンショット（保持 30 日）
    │   └── .lock/               # 二重起動防止ロック（mkdir 方式）
    ├── src/
    │   ├── server.ts            # Hono サーバー起動（node --watch 開発時）
    │   ├── config.ts            # env 読み込み + Zod 検証
    │   ├── webhook/
    │   │   ├── routes.ts        # POST /api/v1/articles, GET /health
    │   │   ├── auth.ts          # 共有シークレット検証ミドルウェア
    │   │   └── article.schema.ts# Webhook 受信 Zod スキーマ
    │   ├── queue/
    │   │   ├── store.ts         # キューの読み書き（tmp+rename で原子書き込み）
    │   │   └── lock.ts          # 二重起動防止（mkdir 排他 + stale 検知）
    │   ├── poster/
    │   │   ├── post.ts          # 単発投稿エントリ (npm run post)
    │   │   ├── auth.ts          # storageState 読み込み、セッション切れ事前チェック
    │   │   ├── fill.ts          # フォーム入力ロジック
    │   │   ├── selectors.ts     # ★ DOM セレクタの単一集約ファイル
    │   │   └── session-guard.ts # /login リダイレクト検知・即中断
    │   ├── auth/
    │   │   └── login.ts         # npm run auth：初回手動ログイン用スクリプト
    │   └── notify/
    │       └── notify.ts        # Slack/Discord Webhook 通知
    └── test/
        ├── article.schema.test.ts
        └── queue.store.test.ts
```

---

## 3. Cloudflare Workers 側詳細設計

### 3.1 wrangler.toml（雛形）

```toml
name = "note-auto-publisher"
main = "src/index.ts"
compatibility_date = "2026-11-01"   # リリース時に最新値へ更新

[ai]
binding = "AI"

[[kv_namespaces]]
binding = "KV"
id = "xxxxxxxxxxxxxxxx"            # wrangler kv namespace create note-auto-kv で発行
preview_id = "yyyyyyyyyyyyyyyy"

[[r2_buckets]]
binding = "R2"
bucket_name = "note-auto-images"
preview_bucket_name = "note-auto-images-dev"

[triggers]
crons = ["0 0 * * *"]              # 09:00 JST

[vars]
ENVIRONMENT = "production"
LLM_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell"
IMAGE_WIDTH = "1024"
IMAGE_HEIGHT = "576"
LOCAL_WEBHOOK_URL = "https://hook.<your-tunnel-subdomain>.trycloudflare.com/api/v1/articles"
NOTIFY_WEBHOOK_URL = "https://hooks.slack.com/services/..."   # または Discord
NEWS_SOURCES_JSON = '[{"name":"prtimes","url":"https://prtimes.jp/index.rdf"},{"name":"reddit-japantravel","url":"https://www.reddit.com/r/JapanTravel/new.json?limit=25"}]'

# Secrets（wrangler secret put で設定。toml に書かない）:
#   LOCAL_WEBHOOK_SECRET  … ローカル Webhook 認証用共有シークレット
```

> **Workers の cron は UTC**。「09:00 JST」= `0 0 * * *` (UTC)。運用後に JST 実行時刻を変えたい場合は vars `CRON_JST_HOUR` を参照する実装にはせず、wrangler.toml の crons を直接変更する（単一情報源）。

### 3.2 環境変数・Secrets 一覧

| 名前 | 種別 | 用途 |
|---|---|---|
| `AI`, `KV`, `R2` | binding | Workers AI / KV / R2 |
| `LLM_MODEL` | var | 記事生成モデル ID |
| `IMAGE_MODEL` | var | 画像生成モデル ID |
| `NEWS_SOURCES_JSON` | var | 収集ソース配列（上記雛形参照） |
| `LOCAL_WEBHOOK_URL` | var | Tunnel 公開 URL |
| `LOCAL_WEBHOOK_SECRET` | **secret** | `X-Webhook-Secret` ヘッダ値。32 バイト以上ランダム（`openssl rand -hex 32`） |
| `NOTIFY_WEBHOOK_URL` | var（URL なので secret 扱いでも可） | 失敗通知先 |

### 3.3 KV キー設計

| キー | 値 (JSON) | TTL / 備考 |
|---|---|---|
| `run:state` | `{"runId":"ulid","status":"running\|posted\|no_topic\|failed\|dry_run","startedAt":"ISO8601","articleId":"ulid\|null","error":null,"dryRun":true\|false}` | 永続。次回実行時に `running` 残留を検知したら前回クラッシュとして通知 |
| `seen:url:<sha256(normalizedUrl)>` | `{"title":"...","source":"prtimes","firstSeenAt":"ISO8601"}` | TTL **30 日**。期限切れは再投稿可能になる（許容） |
| `dl:<ulid>` | Webhook 送信に失敗した記事ペイロード全文と R2 キー | デッドレター。既存 R2 オブジェクトの再署名による手動再送のみ |
| `run:metrics:<runId>` | トークン使用量、再生成回数・理由、FLUX 呼出回数、素材圧縮率 | 実行ごとに一意。本文・秘密情報・署名付き URL は保存しない |

### 3.4 クローリングと重複排除の仕様

- **RSS**: `fetch` で XML 取得し、**軽量な独自 XML パーサ（`fast-xml-parser` 相当の自前実装、または `fast-xml-parser`（Workers 動作確認済み・軽量）を採用）** で `<item>` を抽出。`jsdom` / `cheerio` / `node-fetch` 等の重い依存は禁止。
- **Reddit**: `https://www.reddit.com/r/<sub>/new.json?limit=25` の JSON API を利用（スクレイピング不要）。
- **共通仕様**:
  - `User-Agent`: `note-auto-publisher/0.1 (+https://github.com/<you>/note-auto-publisher)` を必ず付与（Reddit は UA なしだと 429 になりやすい）
  - タイムアウト: `AbortSignal.timeout(10_000)`
  - 取得上限: ソースあたり最大 25 件
- **URL 正規化**（ハッシュ化前に適用）: `utm_*` / `fbclid` / `gclid` パラメータ除去、`#fragment` 除去、末尾スラッシュ統一、小文字化（ドメイン部分のみ）
- **選定**: 重複排除後の未処理ネタから**最新 1 件**を採用（scorer.ts は Phase 3 では `pickLatest()` のみ実装。キーワード重み付けは将来拡張でインターフェースを壊さないこと）

### 3.5 英語記事生成プロンプトの要件

**編集ブランド**: 独立系エディトリアルメディア `JAPAN, THROUGH HER` として、日本在住の編集者の視点で英語記事を作成する。読者は欧米・豪州および英語圏東南アジアの 28〜40 歳女性で、slow beauty・quiet luxury・スキンケア・日常の美学に関心を持つ。観光客向けの紹介や日本マニア向けの内容にはしない。

- 4 カテゴリー（`01 BEAUTY & THE JAPANESE WAY` / `02 STYLE & AESTHETICS` / `03 CULTURE & TRADITIONS` / `04 EVERYDAY JAPAN`）をコード側で選定する。JSON 項目としては追加しない
- 見出しはモデルに自由生成させず、カテゴリー別テンプレート（`HEADING_TEMPLATES`）から選ぶ
- 上品で静かな英語、短い文と余白のある段落を使う
- 事実と考察を区別し、日本人女性の一般化・日本の美化・架空の人物や体験談を禁止する
- 絵文字・派手な装飾・煽り・感嘆符、富士山・桜・鳥居などの観光パンフレット的な定型表現を避ける
- 日本の概念は初出時に `romaji (漢字) — gloss` 形式で一度だけ説明し、以降はローマ字のみ。コードでも検証する
- Cron の収集記事は英語のみ生成し、過去記事全文は出力しない。手元の `npm run draft` は英語を主原稿とし、同じ事実と観察から日本語版を別生成で編集し直して下書き本文の後半に付ける。逐語訳はしない
- 本文で announcement / release says / readers can / observation suggests / interpretive / verification / framing device などのメタ語彙を禁止する
- 価格・容量・販売チャネル・会社情報は本文に散らさず、コードが付与する `## Product memo` に寄せる。不明点・留保は `## Editorial memo` へ回し、記事全体のソフトな留保は最大 1 回
- リードは Bottom line / TL;DR を使わず、習慣や場面から入る
- 単独の新商品発表だけのプレス素材は原則不採用。文化・習慣のテーマ事実が複数ある場合のみ採用（`isEditorialEligibleTopic`）

**生成方式（セクション分割）**: 1 回で全文を書かせない。構成はリード（2〜3 文）＋セクション 4 つ。各セクションは 2 段落、各段落はおおむね 5〜6 文、1 文は短め（目安 15〜22 語）。本文全体は 800〜1,100 語を目標とする。セクション役割は固定:

1. **The habit itself**（習慣・風習そのもの。事実中心）
2. **What it quietly protects**（背景の価値観）
3. **The logic beneath it**（美意識・文化的意味。観察は観察として）
4. **Living with it**（読者の暮らしへの接続。`seaAngle` があればここで使う）

各セクションには割り当てた事実と観察だけを渡し、同じ事実を複数セクションに渡さない（`generator/brief.ts`）。

**呼び出し**: `AI.run(LLM_MODEL, { messages, max_tokens, temperature })` とし、JSON mode は使わない。既定は `temperature` 0.35（許容 0.3〜0.4）、リード `max_tokens` 150、セクション `max_tokens` 450、タイトル `max_tokens` 80。モデル名は `LLM_MODEL` で変更可能。LLM にはリード／各セクション段落／短いタイトルだけを生成させ、見出し・ハッシュタグ・読了時間・ID・meta・Sources・imagePrompt・最終 JSON をコードで組み立てる。

**システムプロンプト**（`generator/prompt.ts` の蒸留版 `SYSTEM_PROMPT` を単一情報源とする）: セクション単位で Markdown 段落のみを返すこと、事実のみ使用、観察と事実の分離、一般化禁止、ペルソナ禁止、観光モチーフ禁止を明示する。

**出力 JSON スキーマ**（`generator/schema.ts` が単一情報源。ローカル側の受信スキーマと同じものを shared にしない — 両者は別パッケージであり、バージョン `version: "1"` で互換性を管理する）:

```json
{
  "version": "1",
  "id": "01JXXXXXXXXXXXXXXXXXXXXXX",
  "generatedAt": "2026-12-07T00:02:11Z",
  "article": {
    "title": "string (60〜100 chars, quiet editorial, no clickbait)",
    "lead": "string (習慣・場面から入る 2〜3 文。Bottom line / TL;DR 禁止)",
    "bodyMarkdown": "string (800〜1100 words before Sources; exactly 4 templated H2 + 2 paragraphs each; Product memo / Editorial memo はコード付与)",
    "hashtags": ["string, 3〜5 個, 英語 lowercase, #なし"],
    "sources": [{ "title": "string", "url": "string(https)" }],
    "estimatedReadMinutes": 5
  },
  "imagePrompt": "string (コード固定の FLUX 用プロンプト。記事生成 LLM には出力させない)",
  "meta": {
    "topicUrl": "string (収集元URL)",
    "topicTitle": "string",
    "source": "prtimes | reddit-japantravel | ..."
  }
}
```

**検証とリトライ**: リード・各セクション・最終組立を `schema.ts` の Zod で検証。ピース単位で最大 2 回リトライ（`MAX_LLM_RETRIES=2`）。修復時は当該ピースの不正出力・短い検証エラー・割り当て済み事実／数値だけを送り、新しい事実・URL・数値の追加を禁止する。見出し数・段落数・語数・繰り返し・用語集形式・煽り／観光モチーフを Zod で検証する。ID・meta・Sources・imagePrompt はコードで付与する。トークン使用量と再生成理由を `run:metrics:<runId>` に記録する。それでも失敗なら `run:state = failed` + 通知し、記事を送信しない。連続失敗 3 回で LLM 呼び出し自体をスキップするサーキットブレーカーは Phase 4 以降の拡張。

### 3.6 画像生成とローカルへの受け渡し

- **固定プロンプト**: Cron 経路は `EYECATCH_IMAGE_PROMPT` を全記事で使用し、記事生成 LLM には画像プロンプトを出力させない。手元の `npm run draft` は `EYECATCH_VISUAL_TEMPLATE` に `sceneKey` のシーンだけを足す。どちらもタイトルと本文は入れない。女性の手、自然光、左側の余白、ivory/washi beige/ink black、細い deep bordeaux のシルクコードを指定する。顔・文字・ロゴ・ラベル・富士山・桜・鳥居・ネオン・観光地は禁止する
- **生成**: `AI.run(IMAGE_MODEL, { prompt: imagePrompt, steps: 4 })` → Base64 画像。FLUX Schnell には `width`・`height` を渡さない。生成成功は 1 記事 1 回。FLUX 呼出失敗・画像未取得の場合だけ 1 回再試行（合計最大 2 回）し、変換失敗・Webhook 再送・受信再試行・Playwright 失敗では再生成しない
- **変換・圧縮**: Workers 対応 WASM 画像処理で目標アスペクト比へ中央 crop してから 1024×576 へリサイズし、JPEG q80 へ変換（正方形画像の引き伸ばしを防ぐ）。**目標 300KB 以下**。超過時は q70 → 960×540 と段階的に下げる
- **アップロード**: R2 キー `images/YYYY/MM/DD/<ulid>.jpg`。**バケットは非公開**とし、署名付き URL（`r2.createPresignedUrl`、**TTL 3600 秒**）を発行してペイロードに含める
- **受け渡し方式の決定**: **R2 経由（presigned URL）を採用**。Base64 直送は採用しない — 理由: ① Worker のペイロード組み立てメモリ圧力 ② Tunnel 経由の大ボディは切断リスク ③ 再送時の再送コスト。Webhook ペイロードには画像のメタ情報のみ（`r2Key`, `url`, `width`, `height`, `bytes`）を含め、本文+画像メタ合計 **1MB 以下**を強制（超過時は即 `run:state = failed`）
- 画像の残滓対策: presigned URL の TTL 1 時間で自然にアクセス不能になる運用とする（R2 ライフサイクルルールの設定は Phase 4）

### 3.7 Webhook POST 仕様（Workers → ローカル）

- `fetch(LOCAL_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json", "X-Webhook-Secret": LOCAL_WEBHOOK_SECRET, "X-Article-Id": id }, body, signal: AbortSignal.timeout(30_000) })`
- 再送・人手再送でも同一 `X-Article-Id` を維持する
- 200 以外・タイムアウト・接続失敗 → 最大 2 回リトライ（指数バックオフ 10s, 60s）。全滅なら記事ペイロードと R2 キーを `dl:<id>` に保存 + 通知。手動再送は既存 R2 オブジェクトの再署名のみで、記事・画像を再生成しない

---

## 4. ローカル側詳細設計（Webhook サーバー & Playwright）

### 4.1 Webhook エンドポイント仕様

| 項目 | 値 |
|---|---|
| URL | `POST http://127.0.0.1:8788/api/v1/articles`（Tunnel 経由では `https://<tunnel>/api/v1/articles`） |
| 認証 | ヘッダ `X-Webhook-Secret: <32bytes hex>` が `WEBHOOK_SHARED_SECRET` と完全一致（timingSafeEqual）。不一致は一律 401、詳細を返さない |
| 成功レスポンス | `200 {"ok":true,"queuedAs":"<ulid>"}` |
| バリデーション失敗 | `400 {"ok":false,"error":"VALIDATION","issues":[...]}`（Worker 側で即通知される設計） |

**リクエストボディ例**:

```json
{
  "version": "1",
  "article": {
    "title": "Japan's New Limited-Edition Kit Kat Flavor Has Travelers Booking Flights",
    "lead": "...",
    "bodyMarkdown": "## Why it matters\n\n...",
    "hashtags": ["japan", "travel", "food"],
    "sources": [{ "title": "PR TIMES リリース", "url": "https://prtimes.jp/..." }],
    "estimatedReadMinutes": 6
  },
  "image": {
    "r2Key": "images/2026/12/07/01jxx.jpg",
    "url": "https://<account>.r2.cloudflarestorage.com/note-auto-images/...?X-Amz-Signature=...",
    "width": 1024, "height": 576, "bytes": 243210
  },
  "meta": { "topicUrl": "https://...", "topicTitle": "...", "source": "prtimes" }
}
```

**Zod スキーマ**（`local-poster/src/webhook/article.schema.ts`）: 上記各フィールドを `z.string().min(1)` / `z.array(...).min(1)` / `z.literal("1")` で厳密定義。`image.url` は `z.string().url()`、`bytes ≤ 1_000_000`、`version` は未知の値なら拒否（後方互換のため "1" のみ受理）。**検証後に画像を即時ダウンロード**（presigned URL から `data/` 配下 `images/<ulid>.jpg` へ、タイムアウト 15s、失敗したらキュー保存せず 502 を返す — Worker が再送する設計）。

### 4.2 キュー管理

- ファイル名: `<ulid>.json`（同一記事の二重受信対策に `meta.topicUrl` の sha256 付加: `<ulid>__<sha8>.json`）
- 書き込み: `<ulid>.tmp` に書き → `rename` で原子移動
- ステータス遷移: `queue/` → 成功時は本文と `images/<ulid>.jpg` を削除し、`posted/YYYY-MM/` に受領（`version: "receipt"`、id、draftUrl、postedAt、topicUrl）だけを書く / 失敗時 `failed/` へ移動（JSON に `{"error": {...}, "screenshot": "..."}` を追記）
- **二重起動防止**: 起動時に `data/.lock/` を `mkdir`（既存なら stale 判定: 内の `pid` ファイルのプロセス存在確認。生存なら exit 2）し、終了時に削除
- **受信冪等性**: 同じロック配下で `queue/`・`posted/`・`failed/` を確認し、重複判定・画像保存・キュー投入を原子的に行う。`posted/` の受領は再キューせず、`failed/` は `npm run recover -- <ulid>` の明示操作でのみ再キューする

### 4.3 初回手動ログイン（`npm run auth`）

```bash
cd local-poster
cp .env.example .env   # WEBHOOK_SHARED_SECRET 等を設定
npm run auth           # src/auth/login.ts
```

動作: headed Chromium で `https://note.com/login` を開き、**ユーザーが手動でログイン**（2 段階認証含む）→ エンターキーで保存 → `playwright` の `context.storageState()` を一時ファイル経由で `data/auth.json` に原子保存して終了。`auth.json` は **gitignore 必須**。note.com のセッションはおおよそ 2〜4 週間で失効する。`NOTE_AUTO_RELOGIN=true` と `NOTE_EMAIL`・`NOTE_PASSWORD` を設定した場合は自動再ログインを試行し、2 段階認証・CAPTCHA・自動認証失敗時は `npm run auth` による手動復旧へ戻る。

### 4.4 Playwright 投稿フロー（`npm run post` = `src/poster/post.ts`）

1. ロック獲得 → `queue/` 先頭 1 件読み込み
2. `data/auth.json` を storageState として Chromium 起動（headless: **false 推奨**。初期検証は headed で動作確認し、安定後に `HEADLESS=true` env で切替可能とする）
3. `https://editor.note.com/new` 遷移 → **セッションガード**: URL が `/login` 系へリダイレクトしたら中断・スクリーンショット撮影。自動再ログイン有効時は認証情報で再認証し、同じ記事を 1 回だけ再試行する。無効・再認証失敗・2 回目のセッション切れは `SESSION_EXPIRED` または `SESSION_REAUTH_FAILED` 通知、exit 3（キューはそのまま保持）
4. タイトル入力 → 本文貼り付け（Markdown は note エディタの変換に依存。変換不整合が多い場合のフェイルセーフとして、**本文は見出し付きプレーンテキスト貼り付け + 手動整形の妥協案**も Phase 1 で検証する — 確定は検証後）
5. 画像設定: 見出し画像は **presigned URL からダウンロード済みのローカルファイル**をアップロード（setInputFiles）。アップロード完了を `waitForResponse`/`waitForSelector` で確認（タイムアウト 60s）
6. ハッシュタグ入力（note のタグ欄へ逐次入力 + Enter）
7. **保存ボタン押下（下書き保存）**。`NOTE_DRAFT_ONLY !== "false"` の場合、公開ボタンは選択しない。万が一「公開」ダイアログが出たらキャンセル
8. 成功確認: 保存後 URL が `/notes/<id>/edit` 等になることを `waitForURL` で検証 → 本文と画像を削除して受領だけ `posted/` に残す、`POST_DRAFT_SAVED` 通知（記事タイトル・下書きURL 付き）
9. 失敗: スクリーンショット `screenshots/<ulid>_<reason>_<timestamp>.png` → `failed/` へ移動・`POST_FAILED` 通知 → **自動リトライしない**（次回サイクルで人間が確認）

### 4.5 `selectors.ts` の分離（単一集約）

`src/poster/selectors.ts` に **すべての DOM 依存を集約**し、他ファイルからセレクタ文字列を直接書かない。note.com の DOM は頻繁に変わるため、変更時はこのファイル 1 箇所のみ修正 + バージョンコメント。

```ts
// selectors.ts（雛形 — 確定値は Phase 1 で実 DOM 検証して記入）
export const SELECTORS = {
  editorVersion: "verified: 2026-12-XX",
  titleInput:    '[data-testid="..."] /* TODO Phase 1 */',
  bodyEditor:    '.nk-editor ... /* TODO */',
  imageFileInput:'input[type="file"][accept*="image"] /* TODO */',
  hashtagInput:  '... /* TODO */',
  draftSaveButton: 'button:has-text("下書き保存") /* TODO */',
  loginIndicator:'a[href="/login"] /* セッション切れ判定に使用 */',
} as const;
```

### 4.6 安全性要件（再掲・確定）

| 要件 | 実装 |
|---|---|
| デフォルト下書き | `NOTE_DRAFT_ONLY`（デフォルト `true`）。`false` でもコード内で二次確認ダイアログ相当の env `ENABLE_PUBLISH_CONFIRM=YES_I_UNDERSTAND` がない限り publish 不可 |
| セッション切れ検知 | 各遷移後に URL/`loginIndicator` を確認。自動再ログイン有効時は 1 回だけ復旧・再試行し、失敗時は通知・exit 3 |
| 失敗時スクリーンショット | 全例外パスで撮影（try/finally）、`screenshots/` に保存 |
| 自動再試行の制限 | セッション切れ時の自動再ログイン後のみ同一記事を 1 回再試行。通常の投稿失敗は自動再試行せず終了 + 通知 |
| 二重起動防止 | `data/.lock/` mkdir 排他 + stale PID 判定 |
| 単発 1 件のみ | `npm run post` は必ず 1 件で終了（複数件一括は将来の拡張でロック前提にする） |
| 検証モード | `DRY_RUN=true` では note 遷移・Webhook 送信・キュー投入・seen URL 登録・R2 保存を行わない。トークンと状態遷移は一意な KV キーへ記録する |

---

## 5. エラーハンドリングと通知設計

### 5.1 通知チャネル

`NOTIFY_WEBHOOK_URL` に Slack Incoming Webhook（または Discord）を設定。**通知メッセージは常にレベル・記事ID・理由・次の手順を含める**。通知失敗自体は警告ログに留め、処理は継続。

### 5.2 イベントカタログ

| コード | 発火側 | レベル | 内容・次の手順 |
|---|---|---|---|
| `POST_DRAFT_SAVED` | ローカル | info | 下書き保存成功。note の下書き一覧で目視確認して手動公開 |
| `ARTICLE_RECEIVED` | ローカル | info | Webhook 受信・キュー保存成功 |
| `SESSION_EXPIRED` | ローカル | **critical** | 自動復旧無効時。即 `npm run auth` を再実行 |
| `SESSION_REAUTH_ATTEMPT` | ローカル | info | セッション切れを検知し、自動再ログインを 1 回試行 |
| `SESSION_REAUTH_SUCCEEDED` | ローカル | info | 自動再ログイン成功。同じ記事を 1 回だけ再試行 |
| `SESSION_REAUTH_FAILED` | ローカル | **critical** | 自動復旧失敗または 2 回目のセッション切れ。cooldown 後の再試行、または `npm run auth` で手動復旧 |
| `POST_FAILED` | ローカル | **critical** | screenshot を確認。selectors.ts 改修が必要な可能性 |
| `WORKER_RUN_FAILED` | Workers | **critical** | `run:state.error` を確認。wrangler tail で追跡 |
| `DEAD_LETTER_CREATED` | Workers | **critical** | ローカルサーバー不通 or バリデーション拒否。手動で `dl:*` を確認 |
| `NO_TOPIC` | Workers | info（通知しない） | 新規ネタなし。サイレント終了 |
| `STALE_RUNNING` | Workers | warn | 前回実行が `running` のまま。多重起動ではなく前回クラッシュ |

### 5.3 エラーカタログ（主要）

| 状況 | 検知方法 | 振る舞い |
|---|---|---|
| LLM が不正 JSON を返す | Zod 検証 | 最大 2 回リトライ → 失敗で `WORKER_RUN_FAILED` |
| FLUX 画像生成失敗 | 呼出例外・画像未取得 | 画像取得に失敗した場合だけ 1 回リトライ（合計最大 2 回）。生成後の変換失敗では再生成しない。ダメならテキストのみで投稿しない |
| Tunnel 不通 | fetch 例外/タイムアウト | リトライ 2 回 → `dl:*` 保存 → `DEAD_LETTER_CREATED` |
| ローカル画像ダウンロード失敗 | 15s タイムアウト | 502 返却（Worker 側がリトライ・デッドレター化） |
| note.com レイアウト変更 | セレクタ not found timeout | `POST_FAILED` + screenshot。selectors.ts 改修タスク化 |
| 前回実行の残骸 | `run:state.status === "running"` | `STALE_RUNNING` 通知後、新規実行へ進む（前回は諦める設計） |

---

## 6. 段階的実装フェーズ

### Phase 1 — ローカル基盤と認証（完了目標: 手動投入 JSON が下書き保存される）

- [ ] リポジトリ初期化（workspaces、tsconfig、CI lint/typecheck）
- [ ] `selectors.ts` の確定: `npm run auth` でログイン後、editor.note.com/new の実 DOM を DevTools で検証し全セレクタを確定値で記入
- [ ] `npm run auth` で `data/auth.json` 保存を確認
- [ ] `data/articles/queue/` に固定フィクスチャ JSON を手動配置 → `npm run post` で**手動確認しながら**下書き保存（headless 禁止）
- [ ] DoD: note.com 下書き一覧にタイトル・本文・見出し画像・タグが揃った記事が 1 件存在する

### Phase 2 — ローカルサーバー完成（完了目標: Webhook 受信でキュー → 投稿まで自動）

- [ ] Hono サーバー実装（認証ミドルウェア、Zod、キュー保存、画像ダウンロード）
- [ ] ロック・セッションガード・スクリーンショット・通知の全パス実装
- [ ] `curl` での正/誤リクエストのテスト（シークレット誤り→401、スキーマ違反→400、正常→200+キュー保存）
- [ ] launchd 登録（毎時 0 分 `npm run post`、空キュー即終了）
- [ ] DoD: curl 投入 → 1 時間以内に下書き保存 & 通知、失敗時に screenshot が保存される

### Phase 3 — Workers 生成パイプライン（完了目標: 単体で記事+画像生成 → ローカル curl エンドポイントへ届く）

- [ ] KV/R2/AI 設定、`wrangler dev` での Cron 手動発火（`curl "http://localhost:8787/__scheduled?cron=0+0+*+*+*"`）
- [ ] crawler + dedup + LLM 生成 + FLUX 画像 + R2 + Webhook POST（この Phase では `LOCAL_WEBHOOK_URL` にローカル dev サーバー直 IP:8788 を指定し Tunnel はまだ使わない）
- [ ] プロンプトの品質検証: 生成記事 5 本を目視レビュー（結論ファースト/円ドル併記/固有名詞/ Sources の要件充足）
- [ ] DoD: `wrangler dev` 1 回の実行で、ローカルサーバーの `posted/` に本文なしの受領が残る

### Phase 4 — Tunnel 結合・本番化（完了目標: 無人運用開始）

- [ ] `cloudflared tunnel` 設定（Named Tunnel、 ingress → `http://localhost:8788`）
- [ ] `LOCAL_WEBHOOK_URL` を Tunnel URL に切替、presigned URL 疎通確認
- [ ] `wrangler deploy` + 本番 Cron で 3 日間の監視運用
- [ ] R2 ライフサイクルルール、auth.json 再認証手順書、トラブルシューティング Runbook を README に追記
- [ ] DoD: 3 連続サイクルが `POST_DRAFT_SAVED` まで到達。人間は下書きを目視→公開のみ

---

## 7. リスクと運用上の注意

1. **note.com 利用規約・bot 検知**: アカウント停止リスクは残る。対策: ① 手動セッション再利用によるログイン頻度の最小化 ② 投稿間隔を 1 日 1 回に固定 ③ 下書きのみ自動化し公開は人間判断。本システムの運用継続はユーザー自身の判断・責任で行うこと
2. **DOM 変更リスク**: note のエディタ更新で破綻する。selectors.ts 集約と `POST_FAILED` 通知で早期検知
3. **コスト見積もり（月額概算）**: Workers AI Llama 70B（長文生成 〜50k tokens/日）+ FLUX schnell（1 回/日）+ R2（数十 MB）で **概ね $5〜15/月** 程度を想定。初月は Workers AI ダッシュボードで実測し、`MAX_LLM_RETRIES` や語数上限の調整余地を残す
4. **情報の鮮度と正確性**: LLM は一次情報を誇張しうる。`sources` 掲載は必須要件だが、**公開前の人間レビューは必須運用**とする（これが下書き運用の第二の理由）
5. **著作権・肖像権**: PR TIMES の本文や画像の無断転載は不可。本システムは「話題の言及・要約」の範囲に留め、原文の複写を生成プロンプトで禁止する指示を含める
