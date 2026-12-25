# Changelog

All notable changes to this project are documented in this file.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.11.1] - 2026-12-26

### Fixed
- Claude Code plugin: the first session after installing or updating no longer
  fails with `node_modules/.bin/tsc: No such file or directory` /
  `TAR_ENTRY_ERROR`. The three `SessionStart` hooks ran in parallel and
  installed into the same `node_modules`; they are now one script that works
  in a staging directory and moves the result into place. Sessions starting
  together wait for each other, and an interrupted or failed setup is retried
  at the next session start instead of being taken as done. Dependencies now
  live in the plugin directory; `${CLAUDE_PLUGIN_DATA}` is no longer used.

## [0.11.0] - 2026-12-13

### Added
- HTTP 429 (`RESOURCE_EXHAUSTED`) is now retried automatically, on both the
  Vertex AI (ADC) and API-key paths. On Vertex AI a 429 means the shared
  capacity pool (Dynamic Shared Quota) is busy, not that the project is out of
  quota, and it can hit even one sequential request. The CLI waits about 10s,
  20s, 40s, 60s, 60s (with jitter; a server-sent retry delay is honoured up to
  60s) and prints one `[retry] …` line to stderr per wait. Only 429 is
  retried; other errors still fail immediately.
- `--retries <n>` on `generate` and `upscale` (default `5`, `0` disables and
  restores the previous fail-fast behaviour).
- History records gain a `retries` field when a call had to retry.

### Changed
- `google-auth-library` 10.7.0 → 10.9.1. Upstream now honours
  `CLOUDSDK_CONFIG` when locating the ADC well-known file and adds
  `GOOGLE_APPLICATION_CREDENTIALS` context to credential load errors. The
  11.x line requires Node ≥ 22, so this package stays on 10.x while
  `engines.node` is `>=18`.

## [0.10.1] - 2026-12-09

### Changed
- README / README.ja, the Claude Code skill description and the npm / plugin
  metadata now state Nano Banana 3 (`gemini-nano-banana-3`) support up front,
  alongside Nano Banana Pro. The skill also triggers for editing requests
  (transparent background, layers, SVG, masked edits, upscaling). No behaviour
  change; the default model is still `gemini-3-pro-image`.

## [0.10.0] - 2026-12-09

### Added
- Nano Banana 3 (`gemini-nano-banana-3`, GA 2026-12-08) is supported via
  `--model gemini-nano-banana-3`. The default model is unchanged
  (`gemini-3-pro-image`). Verified against both Vertex AI (ADC) and the
  Gemini API (API key).
- `--size 8K` (`gemini-nano-banana-3` only).
- `--aspect` accepts `4:5`, `1:4`, `4:1`, `1:8` and `8:1`. The valid set
  depends on the model; `gemini-nano-banana-3` rejects `9:21` with an API
  error that lists the accepted values.
- `--background transparent|opaque` mapped to `imageConfig.background`.
  `transparent` returns an RGBA PNG with native alpha.
- `--thinking minimal|medium|high` mapped to
  `generationConfig.thinkingConfig.thinkingLevel`.
- Multi-image responses (layer decomposition, multi-object cutouts) are saved
  in full: the output path is numbered from 0 in response order
  (`layers-0.png`, `layers-1.png`, …) and the completion line reports
  `images=<n>`. Single-image calls write to the path as given, as before.
- `--svg` (`imageConfig.task = "SVG_LAYERING"`): saves the layered, editable
  SVG and its PNG preview as `<output>.svg` / `<output>.png`.
- Masked editing — inpainting / outpainting: `--image <path>` + `--mask <png>`
  (white = regenerate, black = keep), sent as `BASE_IMAGE` / `MASK` parts.
- `upscale` subcommand (`imageConfig.task = "UPSCALE"`): `-i <image>`,
  `-s 2K|4K|8K`; no prompt, keeps the source aspect ratio, defaults to
  `gemini-nano-banana-3`.
- Embedded PNG metadata gains `Background:` / `Thinking:` / `Edit: masked` /
  `Task: upscale`, and the history record gains `background`, `thinking`,
  `svg`, `task`, `image`, `mask` and `outputs` — each only when used.

### Changed
- ADC path: the CLI now asks Vertex AI for the encoding named by the output
  extension (`imageConfig.imageOutputOptions.mimeType`: `.png` → PNG,
  `.jpg` / `.jpeg` → JPEG). `gemini-nano-banana-3` returns JPEG by default,
  which would have renamed the default `output.png` to `.jpg` and skipped the
  PNG metadata. Side effect on every model: `-o out.jpg` now yields a real
  JPEG instead of a PNG saved under a corrected `.png` name. The API-key path
  is unchanged: there `gemini-nano-banana-3` returns JPEG (renamed to `.jpg`)
  except for `--background transparent` and `--svg`.
- Image editing (inpainting / outpainting, layers, upscaling) is no longer out
  of scope (`CLAUDE.md`, `docs/seed.html` §10).
- `doctor`: the `LOCATION_NOT_GLOBAL` warning text now names Nano Banana 3
  alongside Gemini 3 Pro Image.

### Fixed
- Response parts flagged `thought` are no longer eligible to be saved as the
  result image.

## [0.9.0] - 2026-10-06

### Added
- `generate`: history log (issue #17). **Every `generate` call now appends
  one JSON line, including the full prompt text, to a file on disk — on by
  default.** Location: `$XDG_STATE_HOME/nanobanana-adc/history.jsonl`, falling
  back to `~/.local/state/nanobanana-adc/history.jsonl`; override with
  `NANOBANANA_ADC_HISTORY=<path>`. Opt out per call with `--no-history` or
  globally with `NANOBANANA_ADC_NO_HISTORY=1`. Each line records the values
  as resolved: `timestamp`, `status` / `error`, `prompt`, `model`, `aspect`,
  `size`, `personGeneration`, `references` (absolute paths), `output` (the
  path actually written, after the `.png` → `.jpg` correction), `mime`,
  `authRoute` (`api-key-flag` / `api-key-env` / `adc`), `project` /
  `location` (ADC only), `cwd`, `elapsedMs`, `usage` (the response's
  `usageMetadata`) and `version`. Failed calls are logged with
  `status: "error"`; JPEG output and both auth paths are logged the same way.
  The API key and access token are never written, and are scrubbed from
  error text. The file is created with mode `0600` (directory `0700`), each
  entry is a single `appendFile`, and a write failure only prints a
  `[history] warning: ...` line — it never fails the generation or changes
  the exit code. Calls that exit before `generate` runs (argument validation,
  no usable credentials) are not recorded.
- `doctor`: new `History` section / `history` JSON field (`path`, `source`,
  `enabled`, `exists`, `writable`) reporting the resolved history path and
  whether it is writable. Additive only — the `nanobanana-adc-doctor/v1`
  schema id and all existing fields are unchanged.

### Changed
- Dependencies: `google-auth-library` 10.6.2 → 10.7.0. Dev dependencies:
  `typescript` 5.9.3 → 6.0.3, `@types/node` 20.19.39 → 25.9.0, `tsx` 4.21.0 →
  4.22.2. Typecheck, the 173-test suite, the build and a `doctor` ADC probe all
  pass on the new versions; no source changes were needed for TypeScript 6.
- CI: `actions/checkout` and `actions/setup-node` pinned to v7.
- `commander` stays on 14.0.3. 15.0.0 requires Node >= 22.12.0, which would
  break the package's `engines: >=18` contract and the Node 20 CI matrix entry.
  dependabot now ignores commander major bumps until the supported Node floor
  is raised deliberately.

### Fixed
- `--person-generation` no longer fails every `generate` call with
  `400 Unknown name "personGeneration"` on the API-key (AI Studio) path (#13).
  The AI Studio v1beta endpoint does not accept the field, so under API-key
  auth the CLI now leaves it out of the request, prints a one-line
  `[generate] warning: --person-generation <mode> is ignored under API-key
  auth; ADC (Vertex AI) is required for this flag` to stderr, and generates
  with the model default. The ignored value is not written to the embedded
  `parameters` metadata either. The Vertex AI (ADC) path is unchanged and
  still sends `personGeneration`. `--help`, README and README.ja now state
  that the flag is Vertex AI (ADC) only.
- CI: the `validate-plugin` job's version-consistency check read the CLI
  version with a `.version('<x.y.z>')` grep, but `src/cli.ts` has passed a
  `CLI_VERSION` constant to commander since v0.7.0. The grep matched nothing,
  so `$CLI` was empty and the job failed on every push since then (builds were
  always green). It now reads the `CLI_VERSION` declaration, and fails with an
  explicit "the version check is broken, not the versions" message if that
  ever stops matching.

## [0.8.0] - 2026-08-19

### Added
- `generate`: `--reference <path>` / `-r` for reference-image input
  (character-consistent generation, issue #14). Repeatable up to 14 images —
  the per-request limit of Gemini 3 Pro Image, which keeps the identity of up
  to 5 people consistent across references. PNG / JPEG / WebP are accepted;
  the mime type is sniffed from magic bytes with an extension fallback. The
  images are sent as `inline_data` parts ahead of the prompt text on **both**
  the ADC (Vertex AI `generateContent`) and API-key (AI Studio SDK) paths.
  Reference loading fails fast with a `[reference] ...` message on a missing
  file, an empty file, an unsupported format, more than 14 images, or a total
  encoded payload above 20 MB. When references are used, the embedded PNG
  `parameters` metadata gains a `References: <n>` field and the completion
  line reports `references=<n>`. Behaviour without `--reference` is
  unchanged. This is reference-conditioned generation, not mask-based editing
  — inpainting / outpainting stay out of scope (docs/seed.html §10).

### Changed
- Default model is now `gemini-3-pro-image` (GA on Vertex AI since
  2026-05-28) instead of the `gemini-3-pro-image-preview` alias. Affects
  `generate`'s `--model` default, the embedded `parameters` metadata, and
  `doctor`'s `model.default` field (`nanobanana-adc-doctor/v1` schema shape
  is unchanged — only the reported value). The preview id still resolves, so
  `--model gemini-3-pro-image-preview` keeps working for now.
- Default model id is defined once in `src/models.ts` (`DEFAULT_MODEL`) and
  shared by `src/cli.ts` and `src/doctor.ts`.

### Documentation
- README / README.ja.md: "Reference images (`--reference`)" section with
  usage examples and limits; `skills/nanobanana-adc/SKILL.md` option table
  updated. docs/seed.html §10 gained a note distinguishing reference-image
  input from the still-out-of-scope inpainting / outpainting.
- README / README.ja.md: new "Models" section listing the current image
  models (`gemini-3-pro-image`, `gemini-3.1-flash-image`,
  `gemini-3.1-flash-lite-image`, `gemini-2.5-flash-image`) plus deprecated
  endpoints, and a note that `--model` has no allow-list.

## [0.7.0] - 2026-04-27

### Added
- `nanobanana-adc auth login` subcommand. Wraps
  `gcloud auth application-default login` with inline `CLOUDSDK_CONFIG`
  resolution and an optional `set-quota-project` follow-up. Resolves the
  common DX gap from issue #6 (ADC permission setup / 403) by giving users
  a one-shot CLI that lines up with `nanobanana-adc doctor`'s reported
  config dir and quota project.
  - Flags: `--config-dir <path>`, `--quota-project <id>`,
    `--no-quota-project`, `--scopes <csv>`, `--dry-run`, `--verbose`.
  - `CLOUDSDK_CONFIG` resolution priority:
    `--config-dir` → `$CLOUDSDK_CONFIG` (inherited as-is) →
    `$GOOGLE_APPLICATION_CREDENTIALS` dirname (only when its basename is
    `application_default_credentials.json`) → gcloud OS default
    (`CLOUDSDK_CONFIG` unset).
  - Quota project resolution priority: `--quota-project` →
    `--no-quota-project` (skip) → `$GOOGLE_CLOUD_PROJECT` → skip + notice.
  - `auth` subcommand namespace introduced as the home for future
    `auth status` / `auth revoke` commands.

## [0.6.0] - 2026-04-26

### Added
- `Gcloud config dir` section in `nanobanana-adc doctor` text output and a
  corresponding `gcloudConfigDir` object in JSON output. Surfaces the resolved
  gcloud config directory (`$CLOUDSDK_CONFIG` or `$HOME/.config/gcloud`),
  its source (`env-cloudsdk-config` / `default`), and best-effort presence of
  six well-known files / dirs (`active_config`, `configurations/`,
  `credentials.db`, `access_tokens.db`,
  `application_default_credentials.json`, `legacy_credentials/`). Read
  failures surface as `unreadable` rather than crashing the doctor.
- `CLOUDSDK_CONFIG_OVERRIDE` warning (severity `info`): fires when
  `CLOUDSDK_CONFIG` is set, indicating that the entire gcloud config dir
  (auth list, configurations, ADC) is isolated from the OS default.
- `adcSource.effectiveDefault`: the single ADC default location after
  resolving `CLOUDSDK_CONFIG` overrides. The path is
  `$CLOUDSDK_CONFIG/application_default_credentials.json` when that env is
  set and non-empty; otherwise the OS default
  (`$HOME/.config/gcloud/application_default_credentials.json` on Unix or the
  `%APPDATA%\gcloud\...` equivalent on Windows).

### Changed
- `resolveAdcSource` algorithm aligned with `google-auth-library` (and
  `python-genai` / other GCP SDKs). When `CLOUDSDK_CONFIG` is set, the OS
  default `$HOME/.config/gcloud/application_default_credentials.json` is no
  longer consulted — only `$CLOUDSDK_CONFIG/application_default_credentials.json`
  is. Resolution order is now: `env` (`GOOGLE_APPLICATION_CREDENTIALS`) →
  `default` (effective default per `CLOUDSDK_CONFIG`) → `metadata-server`
  (heuristic) → `unknown`.
- `adcSource.resolved === 'default'` semantics: now means "ADC found at the
  *effective* default location" (CLOUDSDK_CONFIG-aware). The actual path is
  in `adcSource.effectiveDefault.path` (and the alias
  `adcSource.defaultLocation.path`).
- `ADC source` text section simplified: the `default location` and
  `CLOUDSDK_CONFIG path` rows are replaced by a single `effective default`
  row. The `resolved:` row reads `default (effective default)` when the kind
  is `default`, so the text output makes the new semantics explicit while the
  JSON `adcSource.resolved` stays the literal `'default'` for backward
  compatibility.

### Deprecated
- `adcSource.resolved === 'cloudsdk-config'` is no longer produced (the kind
  literal remains in the TypeScript type for v1 schema compatibility and will
  be removed in v2).
- `adcSource.cloudsdkConfig` is no longer populated in JSON output (always
  omitted). The dir-level information now lives under the new top-level
  `gcloudConfigDir`. Will be removed in v1.0.
- `adcSource.defaultLocation` is kept as an alias of `effectiveDefault` for
  v0.6.x consumers (same object reference). Will be removed in v1.0; new
  consumers should read `effectiveDefault`.

### Notes
- Schema name remains `nanobanana-adc-doctor/v1`. No fields are deleted in
  v0.6.
- Secret-handling guarantees from v0.5 (T15) are preserved: `parseAdcMeta`
  continues to copy only safe fields; `private_key` / `private_key_id` /
  `refresh_token` are never surfaced. The `LEAK_CANARY_*` regression test in
  `doctor.test.ts` is extended (`#84`) to cover `CLOUDSDK_CONFIG`-overridden
  ADC paths.
- `doctor` remains exit-0 in all error modes added by this release: a missing
  `CLOUDSDK_CONFIG` directory, an `EACCES` on stat, or `gcloud` absent on
  `PATH` all keep the process exit code at 0.

## [0.5.0] - 2026-04-26

### Added
- `nanobanana-adc doctor` now resolves which on-disk file (or metadata server)
  ADC actually reads from. The new `ADC source` text section and `adcSource`
  JSON field cover five resolution kinds — `env` (from
  `GOOGLE_APPLICATION_CREDENTIALS`), `cloudsdk-config` (from `CLOUDSDK_CONFIG`),
  `default` (the OS-standard `application_default_credentials.json`),
  `metadata-server` (Cloud Run / GKE / GAE / Cloud Build heuristics), and
  `unknown`.
- ADC JSON metadata extraction via `parseAdcMeta`: `type` (one of
  `authorized_user` / `service_account` / `external_account` /
  `impersonated_service_account` / `unknown`), `quotaProjectId`, `clientId`,
  and `clientEmail` (service accounts only). Secrets (`private_key`,
  `private_key_id`, `refresh_token`) are never read into memory beyond a
  bounded JSON parse and are never copied to any output buffer (`text`,
  `json`, or `--verbose`).
- `--probe-metadata-server` opt-in flag: probes
  `http://169.254.169.254/computeMetadata/v1/instance/id` with a 300ms
  `AbortController` timeout. Default is off — `doctor` is fast and
  network-free unless this flag is passed.
- Three new warnings:
  - `ADC_QUOTA_PROJECT_MISMATCH` (severity `warn`): `quota_project_id` in the
    ADC JSON differs from `GOOGLE_CLOUD_PROJECT` — billing and operations
    target different projects.
  - `ADC_FILE_MISSING` (severity `warn`): `GOOGLE_APPLICATION_CREDENTIALS`
    points at a path that does not exist (or is a directory).
  - `ADC_TYPE_UNUSUAL` (severity `info`): the ADC JSON parsed but `type`
    is not one of the four recognized values.
- `adcSource.account` resolved via `gcloud auth list --filter=status:ACTIVE
  --format=value(account)` (best-effort). When `gcloud` is missing or there is
  no active account, the field is `accountError = "gcloud unavailable or no
  active account"`.
- `DoctorEnv` extended with five optional keys read from `process.env` in
  `cli.ts`: `K_SERVICE`, `GAE_APPLICATION`, `KUBERNETES_SERVICE_HOST`,
  `CLOUD_BUILD_BUILDID`, and `CLOUDSDK_CONFIG`. The resolution function
  `resolveAdcSource` reads only this typed env, never `process.env`
  directly, so unit tests can drive every branch deterministically.

### Changed
- `doctor` text output gains an `ADC source` section between `GCP env` and
  `Model`. JSON output gains a top-level `adcSource` object. Both are
  additive — schema name remains `nanobanana-adc-doctor/v1` and existing
  fields (`cli`, `authRoute`, `apiKey`, `adc`, `gcpEnv`, `model`,
  `warnings`, `fatal`, `verbose`) are unchanged.

### Notes
- **Secret handling**: `parseAdcMeta` allocates a fresh result object and
  copies only safe fields. The source ADC JSON object is never serialized
  upstream. `doctor.test.ts` includes a `LEAK_CANARY_*` regression test that
  fails the build if any of `private_key`, `private_key_id`, or
  `refresh_token` (as keys or values) ever surface in `text`, `json`, or
  `--verbose` output.
- **JSON naming is camelCase throughout** (`adcSource`, `quotaProjectId`,
  `clientId`, `clientEmail`, `envCredentials`, `defaultLocation`,
  `cloudsdkConfig`, `metadataServer`, `envHeuristic`, `probeOk`,
  `probeError`, `accountError`). This matches the existing `gcpEnv` /
  `authRoute` / `apiKey` style. JSON consumers should grep on
  `.adcSource`, not `.adc_source`.
- **`CREDS_FILE_MISSING` deprecation roadmap**: `ADC_FILE_MISSING` and
  `CREDS_FILE_MISSING` fire **in parallel** when
  `GOOGLE_APPLICATION_CREDENTIALS` points at a missing path, to avoid
  breaking existing JSON consumers and shell pipelines. v1.0 will deprecate
  `CREDS_FILE_MISSING` in favor of `ADC_FILE_MISSING`. New consumers should
  switch to `ADC_FILE_MISSING` now.
- **Unset-key omission**: in `adcSource` JSON, `cloudsdkConfig` is omitted
  when `CLOUDSDK_CONFIG` is unset, and `accountError` / `account` are
  omitted when not applicable. Consumers should test for
  `obj.cloudsdkConfig === undefined` / `obj.accountError === undefined`,
  not `=== null`.
- **Out of scope**: Workload Identity Federation (`external_account`) deep
  parse — `audience` / `subject_token_type` / `credential_source` are not
  decoded. Service-account impersonation chain following — only the top
  type is reported; we do not recursively follow `source_credentials`.
  Both are tracked for a future release.
- The default metadata-server probe path uses `node:http` against the
  link-local IP `169.254.169.254`. Unit tests inject `metadataServerProbe`
  via deps and never touch the network. The probe is gated behind
  `--probe-metadata-server`, so CI runs without GCE / Cloud Run
  environment variables stay completely network-free.

## [0.4.0] - 2026-04-25

### Added
- `nanobanana-adc doctor` subcommand: diagnose the active auth route, GCP
  environment variables, ADC reachability, and known foot-guns
  (`GOOGLE_CLOUD_LOCATION=global` required, `GOOGLE_GENAI_USE_VERTEXAI=true`,
  `GOOGLE_APPLICATION_CREDENTIALS` file existence, API key format) in one
  command. Masks secrets by default: `GEMINI_API_KEY` is shown as prefix 6 +
  length only, the ADC access token is not emitted, and
  `GOOGLE_APPLICATION_CREDENTIALS` is reported as a path only (the JSON is
  never opened).
- `nanobanana-adc doctor --json` emits a machine-readable report with the
  `nanobanana-adc-doctor/v1` schema for pipelines and CI. Shell users who
  want to gate on fatal state can use `doctor --json | jq -e '.fatal | not'`.
- `nanobanana-adc doctor --verbose` / `-v` surfaces the ADC token prefix
  (first 8 characters), `gcloud config get-value account/project`, the
  `application_default_credentials.json` path, Node.js version, and platform.
  Intended for local debugging only — not for CI transcripts or demo
  recordings, since `gcloudAccount` may contain a personal email.
- CLI is now a proper subcommand tree. `nanobanana-adc --help` shows
  `generate` and `doctor`. The previous invocation
  `nanobanana-adc --prompt ...` still works (`generate` is the default
  subcommand), so existing scripts and the Claude Code skill are
  backward-compatible.

### Changed
- `src/cli.ts` is now structured around `program.command('generate', { isDefault: true })`
  + `program.command('doctor')`. The image-generation logic in `src/generate.ts`
  and the auth logic in `src/auth.ts` are untouched.

### Notes
- `doctor` is always exit code `0` — even when `fatal: true` in the report —
  because the tool is diagnostic, not a gate. Shell users who want a hard
  failure can do `doctor --json | jq -e '.fatal | not' >/dev/null` or similar.
  This mirrors `brew doctor` and `gcloud info`, which exit 0 regardless of
  findings. Only an unexpected internal crash (module load failure, etc.)
  returns exit 1 from the Node process.
- `doctor --verbose` is designed for local debugging. It can include personal
  email addresses (`gcloud config get-value account`) and local file paths.
  Do not paste verbose output into issues, CI logs, or demo recordings
  without review.
- `doctor` does **not** call the model — it never issues a billable request.
  ADC is probed only via `google-auth-library` for an access token; no image
  generation happens. A 5s `setTimeout().unref()` timeout prevents the
  command from hanging when ADC is unreachable (e.g., metadata server DNS
  wait on non-GCE networks).
- `CLI_VERSION_STALE` (`npm view nanobanana-adc version` vs the local build)
  is deferred to v0.5.0 or later. v0.4.0 intentionally avoids network calls
  to the npm registry to keep `doctor` fast, offline-friendly, and free of
  corporate-proxy interactions.

## [0.3.0] - 2026-04-24

### Added
- PNG `tEXt` metadata embedding: generated PNGs now carry an Automatic1111 /
  AIview compatible `tEXt` chunk with key `parameters`, containing the original
  prompt and CLI options. Readable by `~/git/AIview`, `exiftool`, and any
  A1111-aware viewer. Google's C2PA (`caBX`), IPTC (`zTXt`), and XMP (`iTXt`)
  chunks are preserved byte-for-byte — the new chunk is inserted just before
  `IEND`.
- `--no-embed-metadata` opt-out flag for privacy-sensitive deployments where
  prompt text should not be persisted to the image. Honored on both the ADC
  and AI Studio paths.

### Fixed
- AI Studio (`--api-key` / `GEMINI_API_KEY`) path: when the response mime type
  is `image/jpeg`, the output path extension is now auto-corrected
  (`output.png` → `output.jpg`) and a warning is printed to stderr. Previously
  the JPEG bytes were silently saved under `.png`, confusing viewers and
  `file(1)`.

### Notes
- JPEG metadata embedding is out of scope for this release. The AI Studio
  path returns JPEG, and since ADC/PNG is the differentiating axis of this
  CLI, investing in a JPEG (APP1/APP13) metadata writer was deprioritized in
  favor of shipping the ADC/PNG path robustly. Use the ADC path for
  PNG + metadata.
- `engines.node` remains `>=18` for end users; CRC32 is computed in-process
  rather than via `zlib.crc32` (Node >=22.2) to preserve Node 18 / 20
  compatibility. **Development** requires Node 20+ because the test runner
  uses `node --test --import tsx`, and `--import` is stable on Node 20+.

## [0.2.0] - 2026-04-24

After verifying against the Vertex AI REST spec, the `@google/genai` SDK's `ImageConfig` interface, and the `gemini-3-pro-image-preview` runtime, only `personGeneration` could be added with both auth paths in mind. Multiple-candidate generation, `seed`, output MIME type, and negative prompts were investigated but deferred (server-side rejection on `gemini-3-pro-image-preview`, missing fields in `ImageConfig`, or AI-Studio-side incompatibility).

### Added
- `--person-generation <mode>` CLI option (`ALLOW_ALL` / `ALLOW_ADULT` / `ALLOW_NONE`, case-insensitive on input) mapped to `generationConfig.imageConfig.personGeneration`. Omit to use the model default. Currently accepted on the Vertex AI (ADC) path; the AI Studio v1beta endpoint used by `--api-key` returns `400 Unknown name "personGeneration"` for `gemini-3-pro-image-preview` at the time of this release.

## [0.1.1] - 2026-04-24

### Changed
- Supply chain hardening: add `.npmrc` with `ignore-scripts=true` (postinstall defense), `audit-level=moderate`, `save-exact=true`. Pin all `dependencies` / `devDependencies` to exact versions so the lockfile and manifest agree on a single resolved version.
- CI (`ci.yml` / `release.yml`): run `npm audit --audit-level=moderate` and `npm audit signatures` before typecheck / build / publish.
- `release.yml`: publish via OIDC Trusted Publishing (first CI-driven release for this package).
- `src/generate.ts`: pick the region-less host `aiplatform.googleapis.com` when `GOOGLE_CLOUD_LOCATION=global`, since Gemini 3 Pro Image is only served at `global`. (Fixes 404 on the ADC path.)

### Added
- `.github/workflows/ci.yml`: typecheck / build / bin smoke test matrixed across Node 20 / 22 / 24.
- `.github/workflows/release.yml`: `v*` tag push → `npm publish --provenance` + GitHub Release from the matching CHANGELOG section.
- `.github/dependabot.yml`: weekly npm + github-actions updates with grouped `google-apis` and `dev-deps` PRs.
- `CONTRIBUTING.md`: repo layout, dev setup, ADC / API-key testing, commit conventions, release flow.
- `CLAUDE.md`: scoped editor guidance for this repo (ADC-first priority, region-less host invariant, file responsibilities).

### Dependencies
- Bump `@google/generative-ai` 0.21.0 → 0.24.1.
- Bump `google-auth-library` 9.15.1 → 10.6.2 (major; ADC path re-verified).
- Bump `actions/checkout` v4 → v6, `actions/setup-node` v4 → v6 (partial).

## [0.1.0] - 2026-04-24

### Added
- Initial release of `nanobanana-adc`.
- Gemini 3 Pro Image (Nano Banana Pro) CLI with first-class **Application Default Credentials (ADC)** support for Vertex AI, enabling use in enterprise / CI / Cloud Run / Cloud Build environments where `GEMINI_API_KEY` is not available.
- Fallback authentication via `--api-key` flag and `GEMINI_API_KEY` env var (AI Studio path).
- CLI options: `--prompt`, `--output`, `--aspect` (10 ratios), `--size` (1K/2K/4K), `--model`, `--api-key`.
- Claude Code plugin distribution: `.claude-plugin/plugin.json` + `marketplace.json`, installable via `/plugin marketplace add hummer98/nanobanana-adc`.
- Standalone CLI distribution: `npm install -g nanobanana-adc`.
- `SessionStart` hooks for zero-setup plugin installation (deps sync, node_modules symlink, dist build fallback).
- Bilingual documentation (English README + Japanese README.ja.md).
