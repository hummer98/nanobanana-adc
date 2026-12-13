---
name: nanobanana-adc
description: Generate and edit images with Google's Nano Banana Pro (Gemini 3 Pro Image) and Nano Banana 3 using Application Default Credentials (ADC) or a GEMINI_API_KEY. Use this when the user asks to create, generate, draw, or render an image via Google / Vertex AI / Gemini, or to edit one — transparent background / cutout / sticker, layer decomposition, layered SVG, masked inpaint / outpaint, or upscaling to 2K / 4K / 8K.
---

# nanobanana-adc

Image generation and editing CLI built on Gemini 3 Pro Image (Nano Banana Pro,
the default) and Nano Banana 3 (`-m gemini-nano-banana-3`). Unlike other
Claude Code image skills, this one works with **Application Default Credentials
(ADC)** on Vertex AI — required in enterprise / CI / Cloud Run / Cloud Build
environments where `GEMINI_API_KEY` is not available.

## When to use

Trigger this skill when the user wants to:
- Create / generate / draw / render an image via Google or Vertex AI.
- Use Gemini 3 Pro Image (`gemini-3-pro-image`) from a corporate GCP
  project that uses ADC instead of a bare API key.
- Edit an existing image with Nano Banana 3 (`gemini-nano-banana-3`): remove
  the background / make a transparent PNG, split it into layers, produce a
  layered SVG, regenerate a masked region (inpaint / outpaint), or upscale it.
- Fall back to `GEMINI_API_KEY` when ADC is not set up.

## Quick examples

```bash
# ADC mode (default — uses gcloud / metadata server)
nanobanana-adc --prompt "a cat astronaut on mars, cinematic" --output cat.png

# 16:9 2K
nanobanana-adc --prompt "futuristic tokyo skyline" --aspect 16:9 --size 2K -o tokyo.png

# API key mode (explicit override)
nanobanana-adc --prompt "..." --api-key "$GEMINI_API_KEY" -o out.png

# Reference image — same character, new shot (repeat -r for up to 14 images)
nanobanana-adc --prompt "the same person, surprised. bust shot" \
  -r master.png --aspect 3:4 -o surprised.png

# --- Nano Banana 3 only (-m gemini-nano-banana-3) ---
# Transparent cutout / sticker (RGBA PNG)
nanobanana-adc -m gemini-nano-banana-3 --prompt "a banana sticker" --background transparent -o sticker.png

# Layer decomposition: writes layers-0.png (background), layers-1.png, ...
nanobanana-adc -m gemini-nano-banana-3 -r photo.jpg --thinking high \
  --prompt "Decompose this image into numbered full-canvas layers." -o layers.png

# Editable layered SVG: writes poster.svg + poster.png
nanobanana-adc -m gemini-nano-banana-3 --svg --prompt "a flat vector poster" -o poster.svg

# Masked edit (inpaint / outpaint): white mask pixels are regenerated
nanobanana-adc -m gemini-nano-banana-3 -i photo.jpg --mask mask.png \
  --prompt "Replace the masked area with a pear." -o edited.png

# Upscale to 2K / 4K / 8K (no prompt)
nanobanana-adc upscale -i small.jpg -s 4K -o large.png
```

## Options

| Flag            | Default                      | Notes                                                                             |
|-----------------|------------------------------|-----------------------------------------------------------------------------------|
| `-p, --prompt`  | (required)                   | Prompt text.                                                                      |
| `-o, --output`  | `output.png`                 | Output file path.                                                                 |
| `-a, --aspect`  | `1:1`                        | `1:1` / `16:9` / `9:16` / `4:3` / `3:4` / `3:2` / `2:3` / `21:9` / `9:21` / `5:4` / `4:5` / `1:4` / `4:1` / `1:8` / `8:1` (valid set depends on the model). |
| `-s, --size`    | `1K`                         | `1K` / `2K` / `4K` / `8K` (`8K`: `gemini-nano-banana-3` only).                    |
| `-m, --model`   | `gemini-3-pro-image` | Override model id.                                                                |
| `--api-key`     | —                            | Gemini API key. Falls back to `GEMINI_API_KEY` then ADC when omitted.             |
| `-r, --reference` | —                          | Reference image for character-consistent generation. Repeatable, max 14 (PNG / JPEG / WebP). |
| `--background`  | —                            | `transparent` (RGBA PNG cutout / sticker) or `opaque`. Needs `-m gemini-nano-banana-3`. |
| `--svg`         | —                            | Layered editable SVG + PNG preview. Needs `-m gemini-nano-banana-3`. |
| `-i, --image` + `--mask` | —                   | Masked edit: image plus PNG mask (white = regenerate). Always together. Needs `-m gemini-nano-banana-3`. |
| `--thinking`    | —                            | `minimal` / `medium` / `high`. Needs a model with configurable thinking, e.g. `gemini-nano-banana-3`. |
| `--retries`     | `5`                          | Retries after an HTTP 429 (backoff 10s → 60s, one `[retry]` line on stderr per wait). `0` disables. |

## Environment variables

| Variable                         | Required (ADC) | Purpose                                          |
|----------------------------------|----------------|--------------------------------------------------|
| `GOOGLE_CLOUD_PROJECT`           | ✓              | GCP project id.                                  |
| `GOOGLE_CLOUD_LOCATION`          | ✓              | Region (e.g. `us-central1`).                     |
| `GOOGLE_GENAI_USE_VERTEXAI`      | ✓              | Must be `true`.                                  |
| `GOOGLE_APPLICATION_CREDENTIALS` | optional       | Path to ADC key file (else falls back to gcloud).|
| `GEMINI_API_KEY`                 | fallback       | Used when ADC is not configured.                 |

## Authentication priority

1. `--api-key` flag
2. `GEMINI_API_KEY` env var
3. ADC (`google-auth-library`)

## Troubleshooting

- **`Could not load the default credentials`** — run `gcloud auth application-default login` and ensure `GOOGLE_CLOUD_PROJECT` / `GOOGLE_CLOUD_LOCATION` / `GOOGLE_GENAI_USE_VERTEXAI=true` are set.
- **`PERMISSION_DENIED`** — ensure the ADC principal has `roles/aiplatform.user` on the project, and that Vertex AI image generation is enabled.
- **No image returned / unexpected model error** — confirm the model id (`--model gemini-3-pro-image`) is available in your region, or explicitly fall back to an API key with `--api-key "$GEMINI_API_KEY"`.
