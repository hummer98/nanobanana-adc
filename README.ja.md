# nanobanana-adc

[English](./README.md) · 日本語

![nanobanana-adc — Application Default Credentials (ADC) で動く Gemini 画像 CLI（Nano Banana Pro / Nano Banana 3）](docs/generated/readme-hero.png)

> **Nano Banana Pro**（`gemini-3-pro-image`、既定）と **Nano Banana 3**（`gemini-nano-banana-3`）に対応した Gemini 画像 CLI。ADC（Application Default Credentials）を第一級サポートし、CI・Cloud Run・gcloud 認証済みワークステーションから API キーを配布せずに Vertex AI を利用できます。
>
> **Nano Banana 3 対応**（0.10.0 以降）: 透過背景、レイヤー分解、レイヤー付き SVG、マスク編集（inpaint / outpaint）、最大 8K のアップスケールを ADC 経路で利用できます。詳細は [Nano Banana 3](#nano-banana-3-透過レイヤーsvgマスク編集アップスケール) を参照してください。

## なぜ ADC？ なぜこの CLI？

Application Default Credentials（ADC）は、長寿命のシークレットをアプリケーションに埋め込まずに認証情報を取得するための Google Cloud 公式の方法です。本 CLI が ADC を主軸にしているのは次の 5 つの具体的な理由からです。

- **長寿命の秘密情報を持たない**。リポジトリ・CI 変数・コンテナイメージに API キーを焼き付ける必要がありません。認証情報は実行時にホスト環境から解決されます。
- **短命の access token**。ADC は要求の都度、短命の OAuth access token を発行します。漏洩時の影響範囲は数か月ではなく数分に閉じ込められます。
- **IAM で集中統制**。誰が／どの workload が Vertex AI を呼べるかを Google Cloud IAM で集中管理でき、principal 単位の監査ログが Cloud Logging に残ります。
- **Workload Identity に親和的**。Cloud Run / GKE / Cloud Build / GitHub Actions から Workload Identity Federation・OIDC でディスク上に鍵ファイルを置かずに認証できます。
- **gcloud ユーザーならそのまま動く**。`gcloud auth application-default login` 済みの開発機では、追加設定 0 で本 CLI が動きます。

## 関連背景・公式リンク

ADC と Vertex AI の前提知識（リンクは英語ドキュメント）:

- [Application Default Credentials — 概要](https://cloud.google.com/docs/authentication/application-default-credentials) — ADC とは何か、Google のクライアントライブラリが認証情報をどう検出するか。
- [ADC のセットアップ](https://cloud.google.com/docs/authentication/provide-credentials-adc) — ローカル開発・サーバ・CI での ADC の与え方。
- [Vertex AI generative AI ドキュメント](https://cloud.google.com/vertex-ai/generative-ai/docs) — Vertex AI の生成系モデル一覧。画像生成も含む。
- [Gemini 3 Pro Image (Nano Banana Pro) on Vertex AI](https://cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/3-pro-image) — 本 CLI が既定で呼び出すモデル。
- [Nano Banana 3 on Vertex AI](https://docs.cloud.google.com/gemini/platform/models/gemini/nano-banana-3) — `gemini-nano-banana-3`。`--model` で指定します。編集系の機能に必要です。
- [google-auth-library-nodejs](https://github.com/googleapis/google-auth-library-nodejs) — 本 CLI が ADC トークン取得に使う公式 Node.js ライブラリ。
- [Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation) — GitHub Actions / GitLab / AWS など外部ワークロードからの鍵レス認証。

## なぜ nanobanana-adc なのか

Gemini 画像生成向けの既存 Claude Code skill（cc-nano-banana、ccskill-nanobanana、skill-nano-banana など）はいずれも `GEMINI_API_KEY` のみを受け付けます。API キーの取り扱いが推奨されず、Vertex AI と ADC による認証が求められる企業環境・CI/CD パイプライン・Cloud Run デプロイにおいては、このままでは使えません。

**nanobanana-adc はこのギャップを埋めるために存在します。** ADC 対応が唯一の差別化軸です。`gcloud auth application-default login` を設定済み、ワークロードにサービスアカウントをアタッチ済み、または `GOOGLE_APPLICATION_CREDENTIALS` が JSON キーを指している場合、この CLI が自動で検出します。キーの取り回しは不要です。

## 特徴

- `google-auth-library` による ADC 認証（既定）。
- `GEMINI_API_KEY` フォールバック（軽量セットアップ向け）。
- 10 種類のアスペクト比: 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9, 9:21, 5:4。
- 3 種類の解像度: 1K, 2K, 4K。
- AIview / Automatic1111 互換の `tEXt parameters` を生成 PNG に埋め込み
  （`--no-embed-metadata` で無効化）。Google の C2PA / SynthID provenance
  チャンクは保持されます。
- ローカル履歴ログ: `generate` の呼び出しごとに、プロンプト・設定・出力
  パス・トークン使用量を `~/.local/state/nanobanana-adc/history.jsonl` に
  追記（`--no-history` または `NANOBANANA_ADC_NO_HISTORY=1` で無効化）。
  [履歴（history）](#履歴history) を参照。
- 同一リポジトリから npm バイナリと Claude Code plugin の両方を配布。
- TypeScript、strict モード、Node.js ≥ 18。

## インストール

### Claude Code plugin として

```bash
/plugin marketplace add hummer98/nanobanana-adc
```

plugin の `SessionStart` hook（[`scripts/plugin-setup.sh`](scripts/plugin-setup.sh)）が初回起動時に、plugin のディレクトリ内で依存のインストールと CLI のビルドを行います。追加セットアップは不要です。`npm` とネットワーク接続が必要で、失敗した場合は次のセッション開始時にやり直します。

### スタンドアロン CLI として（npm install -g）

```bash
npm install -g nanobanana-adc
# インストールせずに実行する場合:
npx nanobanana-adc --prompt "a cat in space"
```

## クイックスタート

```bash
export GOOGLE_CLOUD_PROJECT=my-project
export GOOGLE_CLOUD_LOCATION=us-central1
export GOOGLE_GENAI_USE_VERTEXAI=true
gcloud auth application-default login

nanobanana-adc --prompt "a cat in space" --output cat.png
```

> `gcloud auth application-default login` の詳細は [Set up Application Default Credentials](https://cloud.google.com/docs/authentication/provide-credentials-adc) を参照。

## 使い方

### 使用例

```bash
# 1. 基本
nanobanana-adc --prompt "a cat in space" --output cat.png

# 2. アスペクト比とサイズ
nanobanana-adc -p "neon skyline at dusk" -a 16:9 -s 2K -o skyline.png

# 3. 縦長・4K
nanobanana-adc -p "a lone lighthouse in a storm" --aspect 9:16 --size 4K

# 4. モデル上書き
nanobanana-adc -p "retro poster art" --model gemini-3.1-flash-image

# 5. API キーでのフォールバック
nanobanana-adc -p "a cat in space" --api-key "$GEMINI_API_KEY"

# 6. 人物生成の制御
nanobanana-adc -p "にぎやかな広場" --person-generation ALLOW_ADULT

# 7. 参照画像 — 同一人物のまま別カットを生成
nanobanana-adc -p "同じ人物が驚いた表情。バストショット" \
  --reference master.png --aspect 3:4 -o surprised.png

# 8. 参照画像を複数指定（最大 14 枚）
nanobanana-adc -p "同じ部屋にいる二人。引きの構図" \
  -r alice.png -r bob.png -o scene.png
```

### オプション一覧

| フラグ | 別名 | 既定値 | 説明 |
|--------|------|--------|------|
| `--prompt` | `-p` | —（必須） | プロンプト文字列。 |
| `--output` | `-o` | `output.png` | 出力ファイルパス。 |
| `--aspect` | `-a` | `1:1` | アスペクト比。1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9, 9:21, 5:4, 4:5, 1:4, 4:1, 1:8, 8:1 のいずれか。有効な比率はモデルによって異なります（例: `gemini-nano-banana-3` は 9:21 を拒否）。API のエラーに受け付ける値の一覧が出ます。 |
| `--size` | `-s` | `1K` | 画像サイズ。1K, 2K, 4K, 8K のいずれか。8K は `gemini-nano-banana-3` のみ。 |
| `--model` | `-m` | `gemini-3-pro-image` | モデル ID。 |
| `--api-key` | — | — | 明示的に渡す Gemini API キー（環境変数・ADC より優先）。 |
| `--reference` | `-r` | — | キャラクター一貫性のための参照画像パス。複数回指定可能、最大 14 枚（PNG / JPEG / WebP）。 |
| `--person-generation` | — | — | 人物生成の制御。`ALLOW_ALL` / `ALLOW_ADULT` / `ALLOW_NONE` のいずれか（大文字小文字を問わず受け付け）。未指定時はモデル既定。**現状は Vertex AI (ADC) 経路専用** — API キー認証では警告を出して無視されます。 |
| `--background` | — | — | `transparent` でネイティブアルファ付きの RGBA PNG を出力、`opaque` で不透明な背景を強制。未指定時はモデル任せ。`gemini-nano-banana-3` のみ。 |
| `--thinking` | — | — | thinking レベル。`minimal` / `medium` / `high`。未指定時はモデル既定。thinking を設定できるモデル（`gemini-nano-banana-3` など）向けで、thinking トークンは課金対象です。 |
| `--svg` | — | — | 編集可能なレイヤー付き SVG と PNG プレビューを返す（`<出力名>.svg` + `<出力名>.png`）。`gemini-nano-banana-3` のみ。 |
| `--image` | `-i` | — | 編集対象の画像。`--mask` と組で指定します。`gemini-nano-banana-3` のみ。 |
| `--mask` | — | — | `--image` 用の PNG マスク。白い部分がプロンプトに従って再生成され、黒い部分は保持されます。 |
| `--no-embed-metadata` | — | 埋め込む | PNG への AIview 互換 `tEXt parameters` チャンクの埋め込みを無効化。JPEG 出力では元々埋め込みません（本リリースでは JPEG への埋め込みは対象外）。 |
| `--no-history` | — | 追記する | この呼び出し（プロンプトを含む）を[履歴ファイル](#履歴history)に追記しない。 |
| `--retries` | — | `5` | HTTP 429 のときに再試行する回数。`0` で無効。[レート制限と再試行](#レート制限と再試行http-429)を参照。 |

### レート制限と再試行（HTTP 429）

Vertex AI（ADC）では、Gemini のモデルは
[Dynamic Shared Quota](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/resources/throughput-quota)
で動きます。プロジェクトごとの固定の上限はなく、HTTP 429 `RESOURCE_EXHAUSTED` は
「共有の処理容量がいま混んでいる」という意味で、プロジェクトの quota を使い切った
わけではありません。1 本ずつ順に呼んでいても起こり、並列で呼ぶとさらに起こりやすく
なります。Google の案内は「再試行すること」です。

CLI がこれを自動で行います。429 を受けると待ってから再試行し、`--retries` 回
（既定 5 回）まで繰り返します。待ち時間はおよそ 10 秒・20 秒・40 秒・60 秒・60 秒で、
合計 3 分強です（並列の呼び出しが重ならないよう、少しばらつきを加えます）。待つたびに
stderr に 1 行出します:

```
[retry] HTTP 429 (resource exhausted); retrying in 10s (1/5)
```

- 再試行するのは 429 だけです。429 は処理が始まる前に断られているので、再試行しても
  二重に課金されません。それ以外のエラー（5xx・ネットワーク障害）は従来どおり即座に
  失敗します。
- `--retries 0` で、従来の「すぐ失敗する」挙動に戻ります。独自の再試行を持つ CI
  ジョブなどで使ってください。
- API キー経路でも同じです。こちらの 429 は多くの場合 tier ごとのレート制限
  （1 分あたりのリクエスト数・画像数）です。サーバーが待ち時間を返した場合は、
  60 秒を上限にそれに従います。
- 429 が何時間も続く場合は、Google の
  [error code 429](https://cloud.google.com/vertex-ai/generative-ai/docs/error-code-429)
  のページを参照してください。容量を確保するには Provisioned Throughput が必要です。

### 参照画像（`--reference`）

Gemini 3 Pro Image は 1 リクエストあたり **最大 14 枚** の参照画像を受け取り、
最大 **5 人** の人物の同一性を維持できます。同一人物の表情差分・バストショット・
立ち絵などの素材制作に使えます。

```bash
nanobanana-adc \
  --prompt "同じ人物が驚いた表情。バストショット、昭和後期の写真調" \
  --reference master.png \
  --aspect 3:4 --output surprised.png
```

- `--reference` / `-r` は画像 1 枚につき 1 回指定します。15 枚以上はエラーになります。
- PNG / JPEG / WebP に対応。mime type はマジックバイトから判定し、判定できない場合は
  拡張子にフォールバックします。
- 画像は `inline_data` パートとしてプロンプトテキストの **前** に並べて送信されます
  （ADC / Vertex AI 経路・API キー / AI Studio 経路の両方）。
- エンコード後の合計サイズは 20 MB までです。超える場合は画像を縮小してください。
- 参照画像を使うと、PNG メタデータに `References: <n>` フィールドが追加され、
  完了行にも `references=<n>` が出力されます。

これは参照画像を条件にした**新規生成**であり、マスクベースの編集ではありません。
inpainting / outpainting は下記の `--image` + `--mask` を使ってください。

> `--person-generation` についての注記: 現状は Vertex AI (ADC) 経路でのみ受理されます。`--api-key` / `GEMINI_API_KEY` 経路で利用される AI Studio v1beta エンドポイントは、v0.6.0 時点の Gemini 3 Pro Image においてこのフィールドを認識せず `400 Unknown name "personGeneration"` を返しました。また、AI Studio の一部 API キー Tier では `ALLOW_ALL` が 400 エラーで弾かれるとの報告もあります（Gemini API 経路での再現は未確認）。そのため API キー認証時、CLI はこのフィールドを送信しません。stderr に `[generate] warning: ...` を 1 行出力してフラグを無視し、モデル既定のまま生成します。フラグを有効にしたい場合は ADC 経路を利用してください。

### Nano Banana 3: 透過・レイヤー・SVG・マスク編集・アップスケール

以下は `--model gemini-nano-banana-3` が必要で、Vertex AI（ADC）経路と API キー経路の両方で
動作確認済みです。API キー経路では、`--background transparent` と `--svg` を除き出力は JPEG
（`.jpg` として保存）になります。

```bash
# 透過ステッカー / 切り抜き（RGBA PNG）
nanobanana-adc -m gemini-nano-banana-3 -p "笑顔のバナナのステッカー" \
  --background transparent -o sticker.png

# レイヤー分解 — レイヤーごとに 1 ファイル: layers-0.png（背景）、
# layers-1.png, layers-2.png, ...（透過の前景レイヤー）
nanobanana-adc -m gemini-nano-banana-3 -r photo.jpg --thinking high \
  -p "Decompose this image into numbered full-canvas layers: layer 0 the inpainted background, then one transparent layer per foreground object." \
  -o layers.png

# 複数オブジェクトの切り抜き — 指定した順に 1 オブジェクト 1 枚の透過 PNG
nanobanana-adc -m gemini-nano-banana-3 -r photo.jpg --background transparent \
  -p "りんごとカップを、その順で別々の切り抜き画像として抽出して" -o cutout.png

# 編集可能なレイヤー付き SVG（+ PNG プレビュー）: poster.svg と poster.png
nanobanana-adc -m gemini-nano-banana-3 --svg \
  -p "'FRESH APPLES' という見出しのフラットなベクターポスター" -o poster.svg

# マスク編集（inpainting / outpainting）: マスクの白い部分が再生成される
nanobanana-adc -m gemini-nano-banana-3 -i photo.jpg --mask mask.png \
  -p "マスク部分を熟した洋梨に置き換えて" -o edited.png

# 既存画像を 2K / 4K / 8K にアップスケール（プロンプト不要）
nanobanana-adc upscale -i small.jpg -s 4K -o large.png
```

- **1 回の応答に複数の画像**（レイヤー・切り抜き）が含まれる場合はすべて保存します。
  出力パスは応答順に 0 始まりで連番になり（`-o layers.png` → `layers-0.png`,
  `layers-1.png`, …）、完了行に `images=<n>` が出ます。1 枚だけの場合は従来どおり
  指定したパスにそのまま保存します。
- **`--svg`** は、指定した拡張子にかかわらず `<出力名>.svg` と `<出力名>.png` を
  書き出します。単発リクエスト専用で、1 分程度かかります。
- **`--image` と `--mask`** は必ず組で指定します。マスクは元画像と同じ寸法の PNG で、
  白 = 編集対象、黒 = 保持です。
  結果は元画像のキャンバスを保ち、`--aspect` は送信されません。outpainting では、元画像を目的のキャンバスサイズに
  自分で余白付きに広げ、新しい領域を白く塗ったマスクを用意します。マスクなしで
  画像を条件として渡したい場合は `--reference` を使ってください。
- **`upscale`** の既定モデルは `gemini-nano-banana-3`（このタスクを持つ唯一のモデル）で、
  プロンプトは取らず、元画像のアスペクト比を保ちます。
- レイヤー分解と SVG は 1〜2 分かかることがあります。thinking トークンは課金対象で、
  返ってきた画像は 1 枚ごとに出力画像として課金されます。

### モデル一覧

`--model` は任意の Gemini 画像モデル ID を受け付けます。CLI 側に許可リストは
持たないため、新しく公開された ID もアップグレードなしで指定できます。現行の
画像生成モデル:

| モデル ID | 通称 | 備考 |
|-----------|------|------|
| `gemini-nano-banana-3` | Nano Banana 3 | 2026-12-08 GA。最大 8K、ネイティブ透過（`--background transparent`）、thinking レベル指定（`--thinking`）。Vertex AI では **global エンドポイント専用**。Gemini API に無料枠はありません。 |
| `gemini-nano-banana-2.1` | Nano Banana 2.1 | Flash 級の速度とコスト。最大 4K。 |
| `gemini-3-pro-image`（既定） | Nano Banana Pro | GA。推論重視・最大 4K。Vertex AI では **global エンドポイント専用**（`GOOGLE_CLOUD_LOCATION=global` が必要）。 |
| `gemini-3.1-flash-image` | Nano Banana 2 | Pro より低コスト・低レイテンシ。 |
| `gemini-3.1-flash-lite-image` | Nano Banana 2 Lite | 最速・最安。出力は 1K。 |
| `gemini-2.5-flash-image` | Nano Banana | GA。前世代。 |

旧 preview エイリアス `gemini-3-pro-image-preview` は現在も解決されますが、
上記の GA ID に置き換えられています。`imagen-4.0-generate` は非推奨、
`gemini-2.0-flash-image-generation-preview` /
`gemini-2.5-flash-image-generation-preview` は 2026 年 3 月に廃止され
`gemini-2.5-flash-image` に統合されました。

対応リージョンはモデルごとに異なります。既定以外のモデルが ADC 経路で失敗する
場合は、まず `GOOGLE_CLOUD_LOCATION` で利用可能かを確認してください。

## メタデータ

既定では、生成された PNG ファイルには Automatic1111 / AIview 互換の
`tEXt` チャンク（キーワード `parameters`）が埋め込まれます。本体は 2 行
の文字列で、1 行目がプロンプト、2 行目が CLI オプションのカンマ区切り
リストです:

```
<プロンプト>
Steps: 1, Sampler: gemini, Size: 1024x1024, Model: gemini-3-pro-image, Aspect: 1:1[, Person generation: ALLOW_ADULT]
```

`Person generation` は、値が実際に API に送信された場合（Vertex AI (ADC)
経路）にのみ記録されます。

`Steps: 1, Sampler: gemini` は AIview の `parsePrompt`（`Steps:` で分割）
が期待するプレースホルダです。チャンクは `IEND` の直前に挿入され、
Google の C2PA（`caBX`）、IPTC（`zTXt`）、XMP（`iTXt`）チャンクは
バイト単位で保持されます。

無効化するには:

```bash
nanobanana-adc -p "private prompt" --no-embed-metadata -o out.png
```

注意: AI Studio（`--api-key` / `GEMINI_API_KEY`）経路は `image/jpeg` を
返します。その場合、出力拡張子は自動で `.jpg` に補正され、メタデータの
埋め込みはスキップされます（JPEG の APP1/APP13 対応は v0.3.0 では
スコープ外）。

## 履歴（history）

**`generate` を呼ぶたびに、プロンプト全文を含む 1 行の JSON がローカルの
履歴ファイルに追記されます。これは既定で有効です。** バッチ生成のあとで
「どのプロンプトがどの画像になったか」を、どちらの認証経路でも、メタデータ
を埋め込めない JPEG 出力でも追えるようにするための機能です。ファイルは
手元のマシンから外には出ません。API キーとアクセストークンは書き込まれ
ません。

保存先（先に該当したものを使用）:

1. `$NANOBANANA_ADC_HISTORY`（ファイルパス）
2. `$XDG_STATE_HOME/nanobanana-adc/history.jsonl`
3. `~/.local/state/nanobanana-adc/history.jsonl`

ディレクトリは初回書き込み時に作成されます（ディレクトリ `0700`、
ファイル `0600`）。

各行には、入力されたままではなく解決後の値が記録されます:

| フィールド | 内容 |
|------------|------|
| `timestamp` | 呼び出し開始時刻。UTC オフセット付き ISO 8601。 |
| `status`, `error` | `"ok"` または `"error"`。失敗した呼び出しもエラーメッセージ付きで記録されます。 |
| `prompt` | プロンプト全文。 |
| `model`, `aspect`, `size`, `personGeneration` | 生成設定（`personGeneration` は未指定、または API キー認証で無視された場合は `null`）。 |
| `background`, `thinking`, `svg`, `task`, `image`, `mask`, `outputs` | 使用時のみ出力: `--background` / `--thinking` の値、`svg: true`、`task: "upscale"`、`--image` / `--mask` の絶対パス、複数ファイルを書き出した場合の `outputs`（全ファイル。このとき `output` は 1 枚目）。`upscale` とマスク編集の呼び出しでは `aspect` は `source` になります。 |
| `retries` | 呼び出しが HTTP 429 を受けて再試行したときのみ出力: 再試行した回数。`elapsedMs` には待ち時間も含まれます。 |
| `references` | `--reference` 画像の絶対パス。 |
| `output` | 実際に書き込んだ絶対パス（`.png` → `.jpg` 補正後。失敗時は `null`）。 |
| `mime` | API が返した MIME タイプ。 |
| `authRoute` | `api-key-flag` / `api-key-env` / `adc`。 |
| `project`, `location` | ADC 経路のみ。 |
| `cwd`, `elapsedMs`, `version` | 作業ディレクトリ、所要時間、CLI バージョン。 |
| `usage` | レスポンスの `usageMetadata`（トークン数）。課金データとの突き合わせ用。 |

```bash
# 直近 5 件のプロンプトと出力先:
tail -n 5 ~/.local/state/nanobanana-adc/history.jsonl | jq -r '[.timestamp, .output, .prompt] | @tsv'
```

無効化するには:

```bash
nanobanana-adc -p "private prompt" --no-history -o out.png   # この呼び出しだけ
export NANOBANANA_ADC_NO_HISTORY=1                            # すべての呼び出し
```

履歴ファイルに書き込めない場合は `[history] warning: ...` を 1 行出力する
だけで、画像生成そのものと終了コードには影響しません。解決された保存先と
書き込み可否は `nanobanana-adc doctor` で確認できます。`generate` が始まる
前に止まる呼び出し（引数エラー、利用できる認証情報がまったく無い場合）は
記録されません。

## 診断（doctor）

`nanobanana-adc doctor` で、どの認証経路が選ばれるか・GCP 環境変数が揃って
いるか・ADC トークンが実際に取得できるかを 1 コマンドで確認できます。
モデル API は一切呼ばず、課金は発生しません。

```text
$ nanobanana-adc doctor
nanobanana-adc doctor

CLI
  path:                             /usr/local/lib/node_modules/nanobanana-adc/dist/cli.js
  version:                          0.6.0
  install:                          npm-global

Auth route
  selected:                         adc   (GOOGLE_CLOUD_PROJECT + GOOGLE_CLOUD_LOCATION set; ADC path)

API key
  present:                          no

ADC
  probed:                           yes
  status:                           ok
  account:                          user@example.com
  project:                          my-gcp-proj

GCP env
  GOOGLE_CLOUD_PROJECT:             my-gcp-proj
  GOOGLE_CLOUD_LOCATION:            global
  GOOGLE_GENAI_USE_VERTEXAI:        true
  GOOGLE_APPLICATION_CREDENTIALS:   (unset)

Gcloud config dir
  resolved:                         /home/user/.config/gcloud
  source:                           default ($HOME/.config/gcloud)
  presence:
    active_config:                  exists
    configurations/:                exists (1 entry)
    credentials.db:                 exists
    access_tokens.db:               exists
    application_default_credentials.json: exists
    legacy_credentials/:            missing

ADC source
  resolved:                         default (effective default)
  env GOOGLE_APPLICATION_CREDENTIALS: (unset)
  effective default:                /home/user/.config/gcloud/application_default_credentials.json   (exists, 2400 B, 2026-04-26T07:00:00.000Z)
  metadata server:                  not probed (no GCE/Cloud Run env detected)
  type:                             authorized_user
  quotaProjectId:                   my-gcp-proj
  clientId:                         32555940559.apps.googleusercontent.com
  account:                          user@example.com

Model
  default:                          gemini-3-pro-image
  note:                             requires GOOGLE_CLOUD_LOCATION=global on the ADC path

History
  path:                             /Users/me/.local/state/nanobanana-adc/history.jsonl   (default)
  enabled:                          yes
  writable:                         yes

Warnings (0)
  (none)
```

<details>
<summary><code>CLOUDSDK_CONFIG</code> を指定したとき（gcloud 設定 dir 全体を別ディレクトリに切替）</summary>

```text
Gcloud config dir
  resolved:                         /Users/me/git/other-repo/.config/gcloud
  source:                           env CLOUDSDK_CONFIG
  presence:
    active_config:                  exists
    configurations/:                exists (3 entries)
    credentials.db:                 exists
    access_tokens.db:               exists
    application_default_credentials.json: exists
    legacy_credentials/:            missing
  note:                             overrides $HOME/.config/gcloud entirely; gcloud auth list / configurations / ADC are isolated from the OS default

ADC source
  resolved:                         default (effective default)
  env GOOGLE_APPLICATION_CREDENTIALS: (unset)
  effective default:                /Users/me/git/other-repo/.config/gcloud/application_default_credentials.json   (exists, 2400 B, ...)
  ...

Warnings (1)
  ⓘ [CLOUDSDK_CONFIG_OVERRIDE] gcloud config directory is overridden to `/Users/me/git/other-repo/.config/gcloud` via CLOUDSDK_CONFIG; gcloud auth / configurations / ADC are isolated from $HOME/.config/gcloud.
```

</details>

主な使い方:

```bash
# 機械可読 JSON（schema は `nanobanana-adc-doctor/v1` で安定）。
# JSON のキーは camelCase で統一されています（`.adcSource` / `.quotaProjectId`
# など、既存の `.gcpEnv` / `.authRoute` / `.apiKey` と同じスタイル）。
nanobanana-adc doctor --json | jq .

# ADC source セクションだけを覗く:
nanobanana-adc doctor --json | jq .adcSource

# 新規: gcloud 設定 dir の解決先と presence を覗く:
nanobanana-adc doctor --json | jq .gcloudConfigDir

# generate 履歴ログの保存先と書き込み可否:
nanobanana-adc doctor --json | jq .history

# fatal でないことを gate にする:
nanobanana-adc doctor --json | jq -e '.fatal | not' >/dev/null && echo "ready"

# ADC トークンの先頭・gcloud 設定・ランタイム情報を追加出力:
nanobanana-adc doctor --verbose

# GCE / Cloud Run の metadata server を 300ms で probe（opt-in）:
nanobanana-adc doctor --probe-metadata-server
```

`doctor` は **常に exit code 0** を返します（`fatal: true` でも 0）。これは
診断ツールという設計哲学で、ゲートとして使う場合は `--json | jq` を経由して
ください。詳細は [CHANGELOG.md](./CHANGELOG.md) の v0.4.0 / v0.5.0 / v0.6.0 参照。

### v0.5 からの移行

`adcSource.resolved === 'default'` の意味が v0.6 から変わっています。v0.5
では「OS default のパス（`$HOME/.config/gcloud/...`）にファイルがある」を
意味していましたが、v0.6 からは「**effective default**（`CLOUDSDK_CONFIG`
が set ならそのパス、それ以外は OS default）にファイルがある」を意味します。
実際のパスは `adcSource.effectiveDefault.path` を参照してください
（`adcSource.defaultLocation.path` は v0.6.x の互換 alias として残し、
v1.0 で削除予定）。`adcSource.resolved === 'cloudsdk-config'` は v0.6 で
生成停止です — 該当ケースは `'default'` 分岐に流れ、dir 単位の状態は
新設の top-level `gcloudConfigDir` で確認できます。

### Warning コード対訳

Warning の `code` は JSON schema 互換性維持のため英語のまま固定です。
日本語訳は参考情報として以下を併記します:

| code | 日本語訳 |
|------|----------|
| `NO_AUTH_AVAILABLE` | 認証経路が 1 つも使えない（fatal） |
| `GEMINI_API_KEY_SHADOWS_ADC` | `GEMINI_API_KEY` が設定されているので ADC 経路は選ばれません |
| `LOCATION_NOT_GLOBAL` | `GOOGLE_CLOUD_LOCATION` が `global` ではありません |
| `LOCATION_MISSING` | ADC 経路を試そうとしているが `GOOGLE_CLOUD_LOCATION` が未設定 |
| `CREDS_FILE_MISSING` | `GOOGLE_APPLICATION_CREDENTIALS` のパスにファイルが存在しません |
| `USE_VERTEXAI_NOT_TRUE` | `GOOGLE_GENAI_USE_VERTEXAI` が `true` ではありません |
| `API_KEY_FORMAT_SUSPECT` | `GEMINI_API_KEY` が `AIza` で始まっていません |
| `ADC_QUOTA_PROJECT_MISMATCH` | ADC JSON の `quota_project_id` と `GOOGLE_CLOUD_PROJECT` が食い違っています（課金プロジェクトと操作対象がずれます） |
| `ADC_FILE_MISSING` | `GOOGLE_APPLICATION_CREDENTIALS` のパスが存在しない／ディレクトリです（既存の `CREDS_FILE_MISSING` と並列で発火） |
| `ADC_TYPE_UNUSUAL` | ADC JSON の `type` が想定 4 種（`authorized_user` / `service_account` / `external_account` / `impersonated_service_account`）以外です（info） |
| `CLOUDSDK_CONFIG_OVERRIDE` | `CLOUDSDK_CONFIG` が set されています。gcloud auth list / configurations / ADC は `$HOME/.config/gcloud` から分離されています（info） |

> **注意**: `--verbose` 出力には個人のメールアドレス（`gcloud auth list`
> / `gcloud config get-value account`）やローカルパスが含まれることが
> あります。Issue・CI ログ・デモ録画への貼り付けは内容確認の上で行って
> ください。なお、ADC JSON の secret（`private_key` / `private_key_id`
> / `refresh_token`）は `text` / `json` / `--verbose` のどの出力にも
> 一切出ません（`parseAdcMeta` が新しいオブジェクトに必要なフィールド
> だけを詰め替える設計）。

## 認証

### 方式 A — Application Default Credentials（推奨）

```bash
# 1. application-default credentials を 1 コマンドでサインイン。
nanobanana-adc auth login

# auth login サブコマンドは既定で:
#   - CLOUDSDK_CONFIG を --config-dir / $CLOUDSDK_CONFIG（そのまま継承） /
#     $GOOGLE_APPLICATION_CREDENTIALS の dirname / gcloud 既定 から解決
#   - $GOOGLE_CLOUD_PROJECT が設定されていれば
#     `gcloud auth application-default set-quota-project $GOOGLE_CLOUD_PROJECT` を続けて実行
# 上書きするには --config-dir <path> / --quota-project <id> /
# --no-quota-project / --scopes <csv> を渡してください。

# 2. Vertex AI のプロジェクトとリージョンを指定。
export GOOGLE_CLOUD_PROJECT=my-project
export GOOGLE_CLOUD_LOCATION=us-central1
export GOOGLE_GENAI_USE_VERTEXAI=true

# 3. 画像生成 — API キーは不要。
nanobanana-adc --prompt "a cat in space" --output cat.png
```

手動で行う場合:

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project "$GOOGLE_CLOUD_PROJECT"
```

CI や Cloud Run では `nanobanana-adc auth login`（および `gcloud auth application-default login`）は使わず、`GOOGLE_APPLICATION_CREDENTIALS` にサービスアカウント JSON ファイルのパスを設定するか、ワークロードにサービスアカウントをアタッチしてください。ADC が自動で解決します。

#### `auth login` サブコマンド

`nanobanana-adc auth login` は `gcloud auth application-default login` の薄い
ラッパで、`CLOUDSDK_CONFIG` と quota project を `nanobanana-adc doctor` と
同じロジックで解決します。`auth login` 完了後の doctor が示すパスと、ADC が
実際に読みに行くパスが一致するように設計されています。

```bash
# 解決された plan のみを表示（gcloud は起動しない、exit 0）:
nanobanana-adc auth login --dry-run

# spawn する gcloud に渡す argv を表示:
nanobanana-adc auth login --verbose

# scopes を絞る（既定は gcloud の組込み scopes）:
nanobanana-adc auth login --scopes https://www.googleapis.com/auth/cloud-platform

# 解決優先順を含むフル help:
nanobanana-adc auth login --help
```

> **注記**: `--dry-run` は gcloud SDK が未インストールでも動作します
> （gcloud を起動せず、ファイルシステムにも触れません）。実際の
> `auth login` 実行には [gcloud CLI](https://cloud.google.com/sdk/docs/install)
> が `PATH` 上に必要です。

解決優先順（正本は `--help` を参照）:

- `CLOUDSDK_CONFIG`: `--config-dir` → `$CLOUDSDK_CONFIG`（そのまま継承） →
  `$GOOGLE_APPLICATION_CREDENTIALS` の dirname（basename が
  `application_default_credentials.json` のときのみ） → gcloud OS 既定
  （子プロセスでは `CLOUDSDK_CONFIG` を unset）。
- Quota project: `--quota-project <id>` → `--no-quota-project`（skip） →
  `$GOOGLE_CLOUD_PROJECT` → notice 付きで skip。

### 方式 B — API キー（フォールバック）

```bash
export GEMINI_API_KEY=...
nanobanana-adc --prompt "a cat in space" --output cat.png

# またはインラインで渡す:
nanobanana-adc --prompt "a cat in space" --api-key "$GEMINI_API_KEY"
```

### 認証の優先順位

認証情報は次の順序で解決され、最初に一致したものが使われます:

1. `--api-key` CLI フラグ。
2. `GEMINI_API_KEY` 環境変数。
3. `google-auth-library` による ADC（主たる推奨経路）。

## 環境変数

| 変数 | 必須 | 用途 |
|------|------|------|
| `GOOGLE_CLOUD_PROJECT` | ADC モード | GCP プロジェクト ID。 |
| `GOOGLE_CLOUD_LOCATION` | ADC モード | リージョン（例: `us-central1`）。 |
| `GOOGLE_GENAI_USE_VERTEXAI` | ADC モード | `true` に設定して Vertex AI モードを明示。 |
| `GOOGLE_APPLICATION_CREDENTIALS` | 任意 | サービスアカウント JSON キーのパス。未設定時は gcloud ユーザー認証情報にフォールバック。 |
| `GEMINI_API_KEY` | フォールバック | ADC 環境が未設定のときに使用。 |
| `NANOBANANA_ADC_HISTORY` | 任意 | [履歴ファイル](#履歴history)のパス。`$XDG_STATE_HOME` / `~/.local/state` の既定値より優先。 |
| `NANOBANANA_ADC_NO_HISTORY` | 任意 | `1` を設定すると履歴ログを無効化（空 / `0` / `false` 以外の値で無効）。 |
| `XDG_STATE_HOME` | 任意 | 既定の履歴保存先のベースディレクトリ（`$XDG_STATE_HOME/nanobanana-adc/history.jsonl`）。 |

## 開発

```bash
npm install
npm run build
npm test
node dist/cli.js --help
# もしくは `npm link` 後:
nanobanana-adc --help
```

エンドユーザーは Node.js ≥ 18 が必要です（`engines.node`）。
**開発時は Node.js ≥ 20 が必要**です。テストランナーが
`node --test --import tsx` を使用し、`--import` フラグは Node 20+ で
安定しているためです。

## ライセンス

MIT — [LICENSE](./LICENSE) を参照。
