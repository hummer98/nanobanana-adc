import { writeFile, mkdir } from 'node:fs/promises';
import { dirname, extname } from 'node:path';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { resolveAuth, type AuthResult } from './auth.js';
import { insertTextChunkBeforeIend } from './png.js';
import {
  assertMaskIsPng,
  assertTotalInlineSize,
  buildContentParts,
  loadReferenceImages,
  type EditInputs,
  type ReferenceImage,
} from './reference.js';
import {
  appendHistory,
  buildHistoryRecord,
  isHistoryEnabled,
  resolveHistoryPath,
  type HistoryEnv,
} from './history.js';
import {
  DEFAULT_RETRIES,
  RateLimitError,
  parseRetryInfo,
  retryAfterFromResponse,
  withRateLimitRetry,
} from './retry.js';

type AdcAuth = Extract<AuthResult, { mode: 'adc' }>;
type ApiKeyAuth = Extract<AuthResult, { mode: 'api-key' }>;

export const GENERATE_SIZES = ['1K', '2K', '4K', '8K'] as const;

/** `8K` is accepted by Nano Banana 3 (`gemini-nano-banana-3`) only. */
export type GenerateSize = (typeof GENERATE_SIZES)[number];

export type GenerateAspect =
  | '1:1'
  | '16:9' | '9:16'
  | '4:3'  | '3:4'
  | '3:2'  | '2:3'
  | '21:9' | '9:21'
  | '5:4'  | '4:5'
  | '1:4'  | '4:1'
  | '1:8'  | '8:1';

export const PERSON_GENERATION_MODES = [
  'ALLOW_ALL',
  'ALLOW_ADULT',
  'ALLOW_NONE',
] as const;

export type PersonGeneration = (typeof PERSON_GENERATION_MODES)[number];

/**
 * `imageConfig.background`. `transparent` returns an RGBA PNG (native alpha);
 * omitting the flag leaves the model default (`auto`). Nano Banana 3 only.
 */
export const BACKGROUND_MODES = ['transparent', 'opaque'] as const;

export type Background = (typeof BACKGROUND_MODES)[number];

/** `generationConfig.thinkingConfig.thinkingLevel`; omitted = model default. */
export const THINKING_LEVELS = ['minimal', 'medium', 'high'] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

export interface GenerateOptions {
  prompt: string;
  aspect: GenerateAspect;
  size: GenerateSize;
  model: string;
  output: string;
  apiKey?: string;
  personGeneration?: PersonGeneration;
  background?: Background;
  thinking?: ThinkingLevel;
  /**
   * Ask for a layered, editable SVG (`imageConfig.task = "SVG_LAYERING"`).
   * The response carries the SVG plus a flattened PNG preview; both are saved.
   * Nano Banana 3 only.
   */
  svg?: boolean;
  /**
   * The image to edit. With `mask` it is a masked edit (inpainting /
   * outpainting); with `upscale` it is the image to upscale.
   */
  image?: string;
  /** PNG mask for `image`: white pixels are editable. Requires `image`. */
  mask?: string;
  /**
   * Upscale `image` to `size` (`imageConfig.task = "UPSCALE"`). Takes no
   * prompt and no aspect ratio — the source ratio is kept. Nano Banana 3 only.
   */
  upscale?: boolean;
  embedMetadata: boolean;
  /** Reference image paths for character-consistent generation (max 14). */
  references?: string[];
  /** Append a line to the history file. Default on; `--no-history` sets false. */
  history?: boolean;
  /** CLI version stamped into the history record. */
  cliVersion?: string;
  /**
   * How many times to retry after an HTTP 429 (exponential backoff, 10s up to
   * 60s). Default 5; 0 fails on the first 429.
   */
  retries?: number;
}

/** Injection points for tests; production callers pass nothing. */
export interface GenerateDeps {
  resolveAuth?: (apiKey?: string) => Promise<AuthResult>;
  /** Env consulted for the history location / opt-out. Default: process.env. */
  historyEnv?: HistoryEnv;
  cwd?: string;
  /** Vertex AI transport. Default: global `fetch`. */
  fetch?: typeof fetch;
  /** Wait between 429 retries. Default: `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
}

export const ASPECT_MAP: Record<GenerateAspect, string> = {
  '1:1':  '1:1',
  '16:9': '16:9',
  '9:16': '9:16',
  '4:3':  '4:3',
  '3:4':  '3:4',
  '3:2':  '3:2',
  '2:3':  '2:3',
  '21:9': '21:9',
  '9:21': '9:21',
  '5:4':  '5:4',
  '4:5':  '4:5',
  '1:4':  '1:4',
  '4:1':  '4:1',
  '1:8':  '1:8',
  '8:1':  '8:1',
};

export const SIZE_PX: Record<GenerateSize, number> = {
  '1K': 1024,
  '2K': 2048,
  '4K': 4096,
  '8K': 8192,
};

export function assertAspect(value: string): asserts value is GenerateAspect {
  if (!(value in ASPECT_MAP)) {
    throw new Error(
      `[generate] unsupported aspect: ${value}. supported: ${Object.keys(ASPECT_MAP).join(', ')}`,
    );
  }
}

export function assertPersonGeneration(
  value: string,
): asserts value is PersonGeneration {
  if (!(PERSON_GENERATION_MODES as readonly string[]).includes(value)) {
    throw new Error(
      `[generate] unsupported personGeneration: ${value}. supported: ${PERSON_GENERATION_MODES.join(', ')}`,
    );
  }
}

export interface ParametersStringOptions {
  prompt: string;
  sizePx: number;
  model: string;
  aspect: GenerateAspect;
  personGeneration?: PersonGeneration;
  background?: Background;
  thinking?: ThinkingLevel;
  referenceCount?: number;
  /** Masked edit: adds `Edit: masked` and drops `Aspect` (the source's is kept). */
  masked?: boolean;
  /** Upscale: adds `Task: upscale` and drops `Aspect` (the source's is kept). */
  upscale?: boolean;
}

export function buildParametersString(opts: ParametersStringOptions): string {
  const parts = [
    'Steps: 1',
    'Sampler: gemini',
    `Size: ${opts.sizePx}x${opts.sizePx}`,
    `Model: ${opts.model}`,
    ...(opts.upscale ? ['Task: upscale'] : []),
    ...(opts.upscale || opts.masked ? [] : [`Aspect: ${opts.aspect}`]),
  ];
  if (opts.personGeneration) {
    parts.push(`Person generation: ${opts.personGeneration}`);
  }
  if (opts.background) {
    parts.push(`Background: ${opts.background}`);
  }
  if (opts.thinking) {
    parts.push(`Thinking: ${opts.thinking}`);
  }
  if (opts.referenceCount) {
    parts.push(`References: ${opts.referenceCount}`);
  }
  if (opts.masked) {
    parts.push('Edit: masked');
  }
  return `${opts.prompt}\n${parts.join(', ')}`;
}

// The AI Studio v1beta endpoint (api-key path) rejects
// `imageConfig.personGeneration` with `400 Unknown name "personGeneration"`,
// so the value is only applied on the Vertex AI (ADC) path.
export function resolvePersonGeneration(
  mode: AuthResult['mode'],
  requested: PersonGeneration | undefined,
): { personGeneration: PersonGeneration | undefined; warning: string | null } {
  if (!requested || mode === 'adc') {
    return { personGeneration: requested, warning: null };
  }
  const warning =
    `[generate] warning: --person-generation ${requested} is ignored under ` +
    'API-key auth; ADC (Vertex AI) is required for this flag';
  return { personGeneration: undefined, warning };
}

export interface ImageConfig {
  /** Absent on the upscale task, which keeps the source aspect ratio. */
  aspectRatio?: string;
  imageSize: GenerateSize;
  personGeneration?: PersonGeneration;
  background?: 'TRANSPARENT' | 'OPAQUE';
  imageOutputOptions?: { mimeType: OutputMimeType };
  task?: 'SVG_LAYERING' | 'UPSCALE';
}

export type OutputMimeType = 'image/png' | 'image/jpeg';

/**
 * The encoding to ask Vertex AI for, taken from the output file extension.
 * Nano Banana 3 returns JPEG unless told otherwise, which would rename the
 * default `output.png` to `.jpg` and drop the PNG-only metadata; asking for
 * the format the user named keeps `-o x.png` a PNG on every model. Unknown or
 * missing extensions leave the choice to the model.
 */
export function outputMimeTypeForPath(path: string): OutputMimeType | undefined {
  const ext = extname(path).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  return undefined;
}

export interface ImageConfigOptions
  extends Pick<
    GenerateOptions,
    | 'aspect'
    | 'size'
    | 'personGeneration'
    | 'background'
    | 'svg'
    | 'upscale'
    | 'mask'
  > {
  /** Vertex AI only — see `resolveOutputMimeType`. */
  outputMimeType?: OutputMimeType;
}

// Like `personGeneration`, `imageConfig.imageOutputOptions` is only verified
// against Vertex AI, so it is never sent on the API-key path.
export function resolveOutputMimeType(
  mode: AuthResult['mode'],
  output: string,
  svg = false,
): OutputMimeType | undefined {
  // The SVG task fixes its own encodings (SVG + PNG preview).
  if (svg) return undefined;
  return mode === 'adc' ? outputMimeTypeForPath(output) : undefined;
}

/**
 * Masked edits and upscales work on the canvas of the input image, so no
 * `aspectRatio` is sent — the `--aspect` default (`1:1`) would otherwise be
 * imposed on a non-square source.
 */
export function keepsSourceAspect(
  options: Pick<GenerateOptions, 'upscale' | 'mask'>,
): boolean {
  return Boolean(options.upscale || options.mask);
}

export function buildImageConfig(options: ImageConfigOptions): ImageConfig {
  return {
    ...(keepsSourceAspect(options)
      ? {}
      : { aspectRatio: ASPECT_MAP[options.aspect] }),
    imageSize: options.size,
    ...(options.personGeneration
      ? { personGeneration: options.personGeneration }
      : {}),
    ...(options.background
      ? {
          background: options.background.toUpperCase() as
            | 'TRANSPARENT'
            | 'OPAQUE',
        }
      : {}),
    ...(options.outputMimeType
      ? { imageOutputOptions: { mimeType: options.outputMimeType } }
      : {}),
    ...(options.svg ? { task: 'SVG_LAYERING' as const } : {}),
    ...(options.upscale ? { task: 'UPSCALE' as const } : {}),
  };
}

export interface GenerationConfig {
  responseModalities: ['IMAGE'];
  imageConfig: ImageConfig;
  thinkingConfig?: { thinkingLevel: 'MINIMAL' | 'MEDIUM' | 'HIGH' };
}

/** The `generationConfig` both auth paths send; identical by construction. */
export function buildGenerationConfig(
  options: ImageConfigOptions & Pick<GenerateOptions, 'thinking'>,
): GenerationConfig {
  return {
    responseModalities: ['IMAGE'],
    imageConfig: buildImageConfig(options),
    ...(options.thinking
      ? {
          thinkingConfig: {
            thinkingLevel: options.thinking.toUpperCase() as
              | 'MINIMAL'
              | 'MEDIUM'
              | 'HIGH',
          },
        }
      : {}),
  };
}

const EXT_FOR_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/svg+xml': '.svg',
};

const ACCEPTED_EXTS_FOR_MIME: Record<string, Set<string>> = {
  'image/png': new Set(['.png']),
  'image/jpeg': new Set(['.jpg', '.jpeg']),
  'image/svg+xml': new Set(['.svg']),
};

export function resolveOutputPath(
  userPath: string,
  mimeType: string,
): { path: string; warning: string | null } {
  const expected = EXT_FOR_MIME[mimeType] ?? '.bin';
  const accepted =
    ACCEPTED_EXTS_FOR_MIME[mimeType] ?? new Set<string>([expected]);
  const currentExt = extname(userPath).toLowerCase();
  if (currentExt && accepted.has(currentExt)) {
    return { path: userPath, warning: null };
  }
  const base = currentExt ? userPath.slice(0, -currentExt.length) : userPath;
  const newPath = base + expected;
  const warning =
    `[generate] warning: API returned ${mimeType}; ` +
    `saving to ${newPath} instead of ${userPath}`;
  return { path: newPath, warning };
}

/**
 * Where each image of a response is written.
 *
 * One image keeps the historical behaviour (`resolveOutputPath`, including its
 * extension-correction warning). Several images — layers, multi-object
 * cutouts, an SVG with its PNG preview — each take the user's path with the
 * extension of their own mime type; images that would collide are numbered
 * from 0 in response order (`out-0.png`, `out-1.png`, …), so layer 0 is the
 * background the model returns first.
 */
export function planOutputPaths(
  userPath: string,
  mimeTypes: readonly string[],
): { paths: string[]; warning: string | null } {
  if (mimeTypes.length <= 1) {
    const { path, warning } = resolveOutputPath(
      userPath,
      mimeTypes[0] ?? 'application/octet-stream',
    );
    return { paths: mimeTypes.length === 1 ? [path] : [], warning };
  }
  const currentExt = extname(userPath);
  const base = currentExt ? userPath.slice(0, -currentExt.length) : userPath;
  const exts = mimeTypes.map((mime) => {
    const accepted = ACCEPTED_EXTS_FOR_MIME[mime];
    return accepted?.has(currentExt.toLowerCase())
      ? currentExt
      : (EXT_FOR_MIME[mime] ?? '.bin');
  });
  const perExt = new Map<string, number>();
  for (const ext of exts) perExt.set(ext, (perExt.get(ext) ?? 0) + 1);
  const next = new Map<string, number>();
  const paths = exts.map((ext) => {
    if (perExt.get(ext) === 1) return base + ext;
    const i = next.get(ext) ?? 0;
    next.set(ext, i + 1);
    return `${base}-${i}${ext}`;
  });
  return { paths, warning: null };
}

export function resolveMimeType(
  declared: string | undefined,
  sample: Buffer,
): string {
  if (declared && declared.length > 0) {
    return declared;
  }
  if (
    sample.length >= 8 &&
    sample[0] === 0x89 &&
    sample[1] === 0x50 &&
    sample[2] === 0x4e &&
    sample[3] === 0x47 &&
    sample[4] === 0x0d &&
    sample[5] === 0x0a &&
    sample[6] === 0x1a &&
    sample[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    sample.length >= 3 &&
    sample[0] === 0xff &&
    sample[1] === 0xd8 &&
    sample[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  const head = sample.subarray(0, 256).toString('utf8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) {
    return 'image/svg+xml';
  }
  return 'application/octet-stream';
}

export async function writeImage(
  desiredOutputPath: string,
  imageBytes: Buffer,
  mimeType: string,
  metadataPayload: string | null,
): Promise<{ actualPath: string }> {
  const dir = dirname(desiredOutputPath);
  if (dir && dir !== '.') {
    try {
      await mkdir(dir, { recursive: true });
    } catch (err) {
      throw new Error(
        `[generate] failed to write ${desiredOutputPath}: ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
  const payloadToWrite =
    metadataPayload !== null && mimeType === 'image/png'
      ? insertTextChunkBeforeIend(imageBytes, 'parameters', metadataPayload)
      : imageBytes;
  try {
    await writeFile(desiredOutputPath, payloadToWrite);
  } catch (err) {
    throw new Error(
      `[generate] failed to write ${desiredOutputPath}: ${(err as Error).message}`,
      { cause: err },
    );
  }
  return { actualPath: desiredOutputPath };
}

interface GeneratedImage {
  base64: string;
  mimeType: string | undefined;
}

interface GeneratedResponse {
  /** Every result image, in response order (never empty). */
  images: GeneratedImage[];
  /** `usageMetadata` from the response, passed through for the history log. */
  usage: unknown;
}

interface ResponsePart {
  thought?: boolean;
  inlineData?: { data?: string; mimeType?: string };
}

/**
 * Collect the result images of a response. Interim "thought images" and the
 * non-image parts (text, toolCall / toolResponse on the SVG task) are skipped.
 */
export function collectImages(parts: readonly ResponsePart[]): GeneratedImage[] {
  const images: GeneratedImage[] = [];
  for (const p of parts) {
    if (p.thought) continue;
    const data = p.inlineData?.data;
    if (typeof data === 'string' && data.length > 0) {
      images.push({ base64: data, mimeType: p.inlineData?.mimeType });
    }
  }
  return images;
}

/** What the history record needs from a run, filled in as the run progresses. */
interface GenerateTrace {
  auth?: AuthResult;
  mimeType?: string;
  outputPath?: string;
  /** Every path written; more than one for layers / cutouts / SVG. */
  outputPaths?: string[];
  usage?: unknown;
  /** How many 429 retries the call needed (also set when it gave up). */
  retries?: number;
}

async function generateViaVertexFetch(
  auth: AdcAuth,
  options: GenerateOptions,
  references: readonly ReferenceImage[],
  edit: EditInputs | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<GeneratedResponse> {
  const { accessToken, project, location } = auth;

  const host =
    location === 'global'
      ? 'aiplatform.googleapis.com'
      : `${location}-aiplatform.googleapis.com`;
  const endpoint =
    `https://${host}/v1` +
    `/projects/${project}/locations/${location}` +
    `/publishers/google/models/${options.model}:generateContent`;

  const body = {
    contents: [
      {
        role: 'user',
        parts: buildContentParts(options.prompt, references, edit),
      },
    ],
    generationConfig: buildGenerationConfig({
      ...options,
      outputMimeType: resolveOutputMimeType(
        auth.mode,
        options.output,
        options.svg,
      ),
    }),
  };

  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `[generate] Vertex AI fetch failed: ${(err as Error).message}`,
      { cause: err },
    );
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const message = `[generate] Vertex AI HTTP ${res.status}: ${text.slice(0, 500)}`;
    if (res.status === 429) {
      throw new RateLimitError(message, {
        retryAfterMs: retryAfterFromResponse(
          text,
          res.headers.get('retry-after'),
        ),
      });
    }
    throw new Error(message);
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: ResponsePart[];
      };
    }>;
    usageMetadata?: unknown;
  };

  const images = collectImages(json.candidates?.[0]?.content?.parts ?? []);
  if (images.length === 0) {
    throw new Error('[generate] response contained no image data');
  }
  return { images, usage: json.usageMetadata };
}

async function generateViaSdk(
  auth: ApiKeyAuth,
  options: GenerateOptions,
  references: readonly ReferenceImage[],
  edit: EditInputs | undefined,
): Promise<GeneratedResponse> {
  const client = new GoogleGenerativeAI(auth.apiKey);

  const model = client.getGenerativeModel({
    model: options.model,
    generationConfig: buildGenerationConfig(options) as any,
  });

  let result;
  try {
    result = await model.generateContent([
      ...buildContentParts(options.prompt, references, edit),
    ] as any);
  } catch (err) {
    const message = `[generate] API error: ${(err as Error).message}`;
    // GoogleGenerativeAIFetchError carries the HTTP status and error details.
    const { status, errorDetails } = err as {
      status?: unknown;
      errorDetails?: unknown;
    };
    if (status === 429) {
      throw new RateLimitError(message, {
        retryAfterMs: parseRetryInfo(errorDetails),
        cause: err,
      });
    }
    throw new Error(message, { cause: err });
  }

  const images = collectImages(
    (result.response.candidates?.[0]?.content?.parts ?? []) as ResponsePart[],
  );
  if (images.length === 0) {
    throw new Error('[generate] response contained no image data');
  }
  return { images, usage: result.response.usageMetadata };
}

export async function generate(
  options: GenerateOptions,
  deps: GenerateDeps = {},
): Promise<void> {
  const startedAt = Date.now();
  const trace: GenerateTrace = {};
  let failure: unknown;
  let failed = false;
  try {
    await runGenerate(options, deps, trace, startedAt);
  } catch (err) {
    failed = true;
    failure = err;
  }

  const historyEnv = deps.historyEnv ?? (process.env as HistoryEnv);
  if (isHistoryEnabled(options.history, historyEnv)) {
    const auth = trace.auth;
    const record = buildHistoryRecord({
      startedAt: new Date(startedAt),
      elapsedMs: Date.now() - startedAt,
      cwd: deps.cwd ?? process.cwd(),
      prompt: options.prompt,
      model: options.model,
      // Masked edits and upscales send no aspect ratio; the source's is kept.
      aspect: keepsSourceAspect(options) ? 'source' : options.aspect,
      size: options.size,
      // As resolved: under API-key auth the value is never sent (#13).
      personGeneration: auth
        ? resolvePersonGeneration(auth.mode, options.personGeneration)
            .personGeneration
        : options.personGeneration,
      background: options.background,
      thinking: options.thinking,
      svg: options.svg,
      image: options.image,
      mask: options.mask,
      task: options.upscale ? 'upscale' : undefined,
      references: options.references,
      output: trace.outputPath ?? null,
      outputs: trace.outputPaths,
      mime: trace.mimeType ?? null,
      authRoute: auth?.route ?? null,
      ...(auth?.mode === 'adc'
        ? { project: auth.project, location: auth.location }
        : {}),
      usage: trace.usage,
      retries: trace.retries,
      ...(failed
        ? {
            error:
              failure instanceof Error ? failure.message : String(failure),
          }
        : {}),
      version: options.cliVersion,
      secrets: [
        options.apiKey,
        process.env.GEMINI_API_KEY,
        auth?.mode === 'api-key' ? auth.apiKey : auth?.accessToken,
      ],
    });
    // appendHistory never throws; a failed write only prints a warning.
    await appendHistory(resolveHistoryPath(historyEnv).path, record);
  }

  if (failed) throw failure;
}

async function runGenerate(
  options: GenerateOptions,
  deps: GenerateDeps,
  trace: GenerateTrace,
  startedAt: number,
): Promise<void> {
  if (options.mask && !options.image) {
    throw new Error('[generate] --mask requires --image (the image to edit)');
  }
  if (options.image && !options.mask && !options.upscale) {
    throw new Error(
      '[generate] --image requires --mask; to condition on an image without a mask use --reference',
    );
  }
  if (options.upscale && !options.image) {
    throw new Error('[generate] upscale requires an input image');
  }

  const references = await loadReferenceImages(options.references ?? []);
  let edit: EditInputs | undefined;
  if (options.image) {
    const [base, mask] = await loadReferenceImages(
      options.mask ? [options.image, options.mask] : [options.image],
    );
    if (mask) assertMaskIsPng(mask);
    edit = { base: base!, ...(mask ? { mask } : {}) };
    assertTotalInlineSize([...references, base!, ...(mask ? [mask] : [])]);
  }

  const auth = await (deps.resolveAuth ?? resolveAuth)(options.apiKey);
  trace.auth = auth;

  const { personGeneration, warning: personGenerationWarning } =
    resolvePersonGeneration(auth.mode, options.personGeneration);
  if (personGenerationWarning) {
    process.stderr.write(`${personGenerationWarning}\n`);
  }
  // From here on `personGeneration` is what is actually sent, so the request
  // body and the embedded metadata cannot disagree.
  const { personGeneration: _requested, ...rest } = options;
  const effective: GenerateOptions = {
    ...rest,
    ...(personGeneration ? { personGeneration } : {}),
  };

  const { images, usage } = await withRateLimitRetry(
    () =>
      auth.mode === 'adc'
        ? generateViaVertexFetch(auth, effective, references, edit, deps.fetch)
        : generateViaSdk(auth, effective, references, edit),
    {
      retries: options.retries ?? DEFAULT_RETRIES,
      ...(deps.sleep ? { sleep: deps.sleep } : {}),
      onRetry: (attempt) => {
        trace.retries = attempt;
      },
    },
  );
  trace.usage = usage;

  const decoded = images.map((image) => {
    const bytes = Buffer.from(image.base64, 'base64');
    return { bytes, mimeType: resolveMimeType(image.mimeType, bytes) };
  });
  trace.mimeType = decoded[0]!.mimeType;

  const { paths, warning: pathWarning } = planOutputPaths(
    options.output,
    decoded.map((d) => d.mimeType),
  );
  if (pathWarning) {
    process.stderr.write(`${pathWarning}\n`);
  }

  const payload = options.embedMetadata
    ? buildParametersString({
        prompt: options.prompt,
        sizePx: SIZE_PX[options.size],
        model: options.model,
        aspect: options.aspect,
        ...(personGeneration ? { personGeneration } : {}),
        ...(options.background ? { background: options.background } : {}),
        ...(options.thinking ? { thinking: options.thinking } : {}),
        ...(references.length > 0
          ? { referenceCount: references.length }
          : {}),
        ...(edit?.mask ? { masked: true } : {}),
        ...(options.upscale ? { upscale: true } : {}),
      })
    : null;

  // Only a lone non-PNG result is worth a warning: an SVG next to its PNG
  // preview is the expected shape, not a degraded one.
  if (
    options.embedMetadata &&
    decoded.length === 1 &&
    decoded[0]!.mimeType !== 'image/png'
  ) {
    process.stderr.write(
      '[generate] warning: metadata embedding skipped for non-PNG output ' +
        `(mime=${decoded[0]!.mimeType}); use the ADC path for PNG + metadata\n`,
    );
  }

  const written: string[] = [];
  trace.outputPaths = written;
  for (const [i, image] of decoded.entries()) {
    const { actualPath } = await writeImage(
      paths[i]!,
      image.bytes,
      image.mimeType,
      image.mimeType === 'image/png' ? payload : null,
    );
    written.push(actualPath);
    trace.outputPath ??= actualPath;
  }

  const elapsed = Date.now() - startedAt;
  const referenceField =
    references.length > 0 ? ` | references=${references.length}` : '';
  const imagesField = written.length > 1 ? ` | images=${written.length}` : '';
  console.log(
    `[generate] done | output=${written.join(',')} | model=${options.model}` +
      `${referenceField}${imagesField} | elapsed_ms=${elapsed}`,
  );
}
