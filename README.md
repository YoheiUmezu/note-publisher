# note-auto-publisher

日本の一次情報から英語記事とアイキャッチ画像を生成し、note.com に**下書きだけ**を保存するモノレポです。公開操作は実装していません。

記事は独立系エディトリアルメディア **JAPAN, THROUGH HER** の編集方針で生成します。日本在住の編集者の視点から、美容・美意識・文化・伝統・日常を、静かな英語で海外女性読者へ伝えます。Workers AI は全文一括ではなく、リードと 4 セクションを分割生成し、見出しはカテゴリー別テンプレートからコードが固定します。記事プロンプトと全記事共通のアイキャッチ用 `EYECATCH_IMAGE_PROMPT` の単一情報源は `worker/src/generator/prompt.ts` です。画像は日本の朝のスキンケアを題材にした固定の quiet editorial photograph で、記事 LLM には画像プロンプトを生成させません。

## 構成

- `worker/`: Cloudflare Workers の日次 Cron、RSS/Reddit 収集、Workers AI、R2、Webhook 送信
- `local-poster/`: Hono の Webhook 受信、画像保存、ファイルキュー、Playwright の下書き保存

Node.js 22.13 以上が必要です。

```bash
npm install
npx playwright install chromium
npm run lint
npm run typecheck
npm test
npm run build
npm run validate
```

## ローカル設定

```bash
cd local-poster
cp .env.example .env
openssl rand -hex 32
```

生成した値を `.env` の `WEBHOOK_SHARED_SECRET` に設定します。`.env`、`data/auth.json`、記事キュー、画像、スクリーンショットは Git 管理外です。

初回ログインは headed Chromium で行います。

```bash
npm run auth
npm run post
```

`npm run auth` では note.com への手動ログイン後に Enter を押し、セッションを `data/auth.json` に保存します。`SESSION_EXPIRED` または `SESSION_REAUTH_FAILED` が通知されたら同じ手順で再認証します。`npm run post` はキュー先頭 1 件だけを処理し、空なら終了します。通常投稿が失敗した記事は `articles/failed/` へ移動し、自動再試行しません。セッション切れの記事だけはキューに残ります。

### 自動再ログイン・1回再試行

`.env` に `NOTE_AUTO_RELOGIN`、`NOTE_EMAIL`、`NOTE_PASSWORD` を設定すると、セッション切れ・認証状態の欠損/破損時に自動再ログインできます。認証情報は Git 管理外の `.env` にのみ設定し、コード・ログへは記録しません。

- セッション切れ時は自動再ログイン後、同じキュー記事を1回だけ再試行
- 2回目のセッション切れ、通常の投稿失敗では自動再試行しない
- 自動ログイン失敗後は `SESSION_REAUTH_COOLDOWN_MINUTES` の間、自動ログインを停止
- 2段階認証・CAPTCHA・認証情報不備時は `npm run auth` による手動復旧
- 自動再ログイン成功時は `data/auth.json` を原子置換し、cooldown を解除

**Phase 1 の実 DOM 検証は未実施です。** `src/poster/selectors.ts` は候補セレクタなので、実運用前に `npm run auth` でログインし、エディタ上でタイトル・本文・画像・タグ・下書き保存・公開キャンセルの各セレクタを確認してください。公開ダイアログが出た場合はキャンセルして失敗します。

### Webhook

```bash
npm run dev
```

- `GET /health`: 認証不要のヘルスチェック
- `POST /api/v1/articles`: `X-Webhook-Secret` と `X-Article-Id` が必要

受信時に Zod で検証し、R2 の画像を 15 秒以内に `data/images/` へ保存してからキューへ登録します。画像取得失敗は 502 を返し、キューへ保存しません。

### launchd

`com.note-auto-publisher.plist.example` の 3 箇所のパスを実際の絶対パスへ置き換え、`~/Library/LaunchAgents/com.note-auto-publisher.plist` へコピーして有効化します。

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.note-auto-publisher.plist
launchctl kickstart gui/$(id -u)/com.note-auto-publisher.post
```

毎時 0 分に `npm run post` が実行されます。

### 毎朝の下書き

`npm run draft:daily` は、日本時間の日付でカテゴリ 01〜04 を一日ずつ回し、記事と FLUX のアイキャッチを作ってから note の下書きを保存します。公開はしません。同じ日の再実行は、保存済みなら新しい下書きを作りません。

この作業環境の cron は時刻を UTC で読むため、`0 0 * * *`（UTC 0:00、日本時間 9:00）で `scripts/note-daily.sh` を起動します。Cloudflare の認証情報はリポジトリの外（`~/.note-daily.env`）に置き、エディタは仮想ディスプレイ上で `HEADLESS=false` にします。ヘッドレスだと note の編集画面が描画されず、アイキャッチを付けられません。

## Workers 設定

`worker/wrangler.toml` の KV ID を実際の値へ置き換えます。R2 バケットは非公開のままにします。

```bash
cd worker
npx wrangler secret put LOCAL_WEBHOOK_SECRET
npx wrangler secret put NOTIFY_WEBHOOK_URL
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
```

`LOCAL_WEBHOOK_SECRET` はローカルの `WEBHOOK_SHARED_SECRET` と同じ値です。R2 の Access Key には対象バケットへの読み書き権限だけを付与します。

R2 binding 自体は presigned URL を発行できないため、binding で画像を PUT し、`aws4fetch` と S3 互換認証情報で TTL 1 時間の GET URL に署名します。`NOTIFY_WEBHOOK_URL` は Slack Incoming Webhook または Discord Webhook を設定できます。

```bash
npm run dev
curl "http://localhost:8787/__scheduled?cron=0+0+*+*+*"
npm run build
npx wrangler deploy
```

Cron は `0 0 * * *`（UTC、毎日 09:00 JST）です。Phase 3 のローカル結合時は `LOCAL_WEBHOOK_URL=http://127.0.0.1:8788/api/v1/articles`、本番では Named Tunnel の HTTPS URL を使います。Tunnel は `cloudflared` で `http://localhost:8788` へ転送してください。

## トークン最小化・検証モード

日常運用は Cloudflare Cron とローカルプロセスだけで動き、Kimi Code・Kimi API は呼び出しません。Workers AI の素材はコードで圧縮し、見出し・ID・meta・Sources・imagePrompt をコードで付与します。既定は `LLM_TEMPERATURE=0.35`、リード `LLM_LEAD_MAX_TOKENS=150`、セクション `LLM_SECTION_MAX_TOKENS=450`、タイトル `LLM_TITLE_MAX_TOKENS=80` です。モデルは `LLM_MODEL` で切り替えます。出典は別途コードで付きます。

各実行のトークン実測値（Workers AI が返す場合）または推定値、再生成回数・理由、FLUX 呼出回数、素材圧縮率は `run:metrics:<runId>` に保存します。本文・秘密情報・署名付き URL はメトリクスへ保存しません。

`DRY_RUN=true` では、Workers は R2 アップロード・Webhook 送信・seen URL 登録を行わず、ローカル受信は画像取得・キュー投入を行いません。`npm run post` はブラウザを起動せず、キューを消費しません。モックだけを使う検証は次のコマンドです。

```bash
npm run validate
```

手元で 1 本だけ作るときは、`local-poster` で `npm run draft -- brief.json` を使います。入力は編集ブリーフです。英語本文は `SYSTEM_PROMPT` のまま、リードと 4 セクション（The habit itself / What it quietly protects / The logic beneath it / Living with it）を分割生成し、見出しはコードが組み立てます。日本語版は逐語訳ではなく、同じ事実と観察から別の呼び出しで編集し直します。アイキャッチは毎回 `@cf/black-forest-labs/flux-1-schnell` に、固定の視覚テンプレートと `sceneKey` のシーンだけを渡して新規生成します。タイトルと本文は画像プロンプトに入れません。保存済みの JPEG やプレス写真は使いません。FLUX の API が失敗したときだけ 1 回再試行し、画像が返ったあとは再生成しません。Playwright がセッション切れで 1 回再試行するときも、同じ本文と画像を使います。

`brief.json` は次のオブジェクトです。`category` は `"01"` `"02"` `"03"` `"04"`。`theme`、`angle`、`facts`（`claim` と `sourceUrl` を 3 件以上）、`observations`、`term`（`romaji`、`kanji`、`gloss`）、任意の `seaAngle`、`sceneKey`。観察は事実の欄に書きません。コマンドは終了時にこのファイルを削除します。成功・失敗・dry-run のどれでも残しません。再利用する場合は実行前にコピーを別の場所へ置いてください。`CLOUDFLARE_ACCOUNT_ID` と `CLOUDFLARE_API_TOKEN` が必要です。

本文、ブリーフ、画像はメモリと OS の一時ディレクトリだけで扱い、終了時に削除します。`data/` に残るコンテンツは `auth.json` と `ledger.jsonl` です。台帳の各行は出典 URL を並べた文字列の sha256、`draftUrl`、日時、`status` だけで、30 日より古い行は自動で消します。同じ出典の組み合わせで下書き保存に成功した記録が台帳にあれば、本文と画像は再生成せずその `draftUrl` を返します。失敗ログとスクリーンショットは 7 日以内の最新 3 件までです。ログに本文、ブリーフ、プロンプト全文、秘密情報は出しません。`DRY_RUN=true` でも生成 API は呼びますが、ファイルは残さず note にも保存しません。押すボタンは下書き保存だけです。Cron の収集経路は従来どおりトピックを受けます。手元の 1 本はブリーフだけです。

`npm run draft` の開始時に、以前の `data/articles`（queue / posted / failed）、`data/images`、`data/manual` を削除します。posted や failed から台帳へ写すのは出典のハッシュ、draftUrl、日時、status だけです。自分で消す場合も `auth.json` と `.env` は残してください。

```bash
rm -rf local-poster/data/articles local-poster/data/images local-poster/data/manual
```

Webhook 受信と `npm run post` は、まだキュー上の本文 JSON と画像を使います。この経路を動かしたあとに本文を残したくないときは、上の削除を実行するか、次の `npm run draft` に掃除を任せてください。

`failed/` の記事を人間が明示的に再キューする場合だけ、次を実行します。`posted/` の受領は再キューできません。

```bash
npm run recover --workspace local-poster -- <article-ulid>
```

署名付き URL が期限切れになったデッドレターは、`REDELIVERY_SECRET` を設定した Worker の `POST /admin/redeliver` で人手再送します。本文 JSON は `{"id":"<article-ulid>"}`、認証ヘッダは `X-Redeliver-Secret` です。既存 R2 オブジェクトの再署名と同じ `X-Article-Id` での再送だけを行い、記事・画像は再生成しません。

## Workers AI の互換性

- 記事モデルは `@cf/meta/llama-3.3-70b-instruct-fp8-fast` を使用（`LLM_MODEL` で変更可）
- FLUX Schnell へは `prompt` と `steps` だけを渡し、サイズは生成後の中央 crop とリサイズで調整
- 記事 LLM には JSON mode を使わず、リード・各セクション段落・短いタイトルだけを生成させる
- 見出し・ハッシュタグ・読了時間・Sources・最終 JSON はコードで組み立てる
- 本文は 4 つの固定役割セクション、段落数・語数・用語集形式・繰り返しを検証し、不正な記事は送信しない

実API検証では FLUX の1回生成と JPEG 変換を確認済みです。セクション分割生成により長文一括より構成を安定させ、ピース単位で最大2回修復します。それでも失敗時は通知して停止し、不正な記事を下書きへ送信しないことを優先します。

## 運用上の注意

- 記事は必ず人間が内容と Sources を確認してから公開します。
- 生成記事 5 本の品質レビュー、実際の note 下書き保存、Tunnel 疎通、3 日間の本番監視はデプロイ前後の手動 DoD です。
- `run:state`、`seen:url:*`、`dl:*` は Workers KV で管理します。Webhook 全失敗時の再送は手動です。
- note.com の DOM 変更時は `local-poster/src/poster/selectors.ts` を修正し、headed で再検証します。
