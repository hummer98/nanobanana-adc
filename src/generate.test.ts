import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

import {
  ASPECT_MAP,
  SIZE_PX,
  buildGenerationConfig,
  collectImages,
  generate,
  planOutputPaths,
  buildImageConfig,
  buildParametersString,
  outputMimeTypeForPath,
  resolveOutputMimeType,
  resolvePersonGeneration,
  resolveOutputPath,
  resolveMimeType,
  writeImage,
} from './generate.js';
import { parsePng, serializePng } from './png.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeMinimalPngBuffer(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(Buffer.from([0x00, 0xff, 0x00, 0x00]));
  return serializePng(PNG_SIGNATURE, [
    { type: 'IHDR', data: ihdr },
    { type: 'IDAT', data: idat },
    { type: 'IEND', data: Buffer.alloc(0) },
  ]);
}

test('buildParametersString: minimal case (prompt + 1K + aspect 1:1)', () => {
  const s = buildParametersString({
    prompt: 'a cat',
    sizePx: 1024,
    model: 'gemini-3-pro-image',
    aspect: '1:1',
  });
  assert.equal(
    s,
    'a cat\nSteps: 1, Sampler: gemini, Size: 1024x1024, Model: gemini-3-pro-image, Aspect: 1:1',
  );
});

test('buildParametersString: personGeneration token appended when provided', () => {
  const s = buildParametersString({
    prompt: 'a cat',
    sizePx: 1024,
    model: 'gemini-3-pro-image',
    aspect: '1:1',
    personGeneration: 'ALLOW_ADULT',
  });
  assert.equal(
    s,
    'a cat\nSteps: 1, Sampler: gemini, Size: 1024x1024, Model: gemini-3-pro-image, Aspect: 1:1, Person generation: ALLOW_ADULT',
  );
});

test('buildImageConfig: omits personGeneration when not provided', () => {
  assert.deepEqual(buildImageConfig({ aspect: '16:9', size: '2K' }), {
    aspectRatio: '16:9',
    imageSize: '2K',
  });
});

test('buildImageConfig: includes personGeneration when provided', () => {
  assert.deepEqual(
    buildImageConfig({
      aspect: '1:1',
      size: '1K',
      personGeneration: 'ALLOW_ADULT',
    }),
    { aspectRatio: '1:1', imageSize: '1K', personGeneration: 'ALLOW_ADULT' },
  );
});

test('Nano Banana 3: 8K and the new aspect ratios are accepted', () => {
  assert.equal(SIZE_PX['8K'], 8192);
  for (const aspect of ['4:5', '1:4', '4:1', '1:8', '8:1'] as const) {
    assert.equal(ASPECT_MAP[aspect], aspect);
  }
  assert.deepEqual(buildImageConfig({ aspect: '1:8', size: '8K' }), {
    aspectRatio: '1:8',
    imageSize: '8K',
  });
});

test('buildImageConfig: background is upper-cased, omitted by default', () => {
  assert.equal(
    buildImageConfig({ aspect: '1:1', size: '1K', background: 'transparent' })
      .background,
    'TRANSPARENT',
  );
  assert.equal(
    buildImageConfig({ aspect: '1:1', size: '1K', background: 'opaque' })
      .background,
    'OPAQUE',
  );
  assert.equal(
    'background' in buildImageConfig({ aspect: '1:1', size: '1K' }),
    false,
  );
});

test('buildImageConfig: outputMimeType becomes imageOutputOptions', () => {
  assert.deepEqual(
    buildImageConfig({ aspect: '1:1', size: '1K', outputMimeType: 'image/png' }),
    {
      aspectRatio: '1:1',
      imageSize: '1K',
      imageOutputOptions: { mimeType: 'image/png' },
    },
  );
});

test('outputMimeTypeForPath: follows the extension, undefined when unknown', () => {
  assert.equal(outputMimeTypeForPath('out.png'), 'image/png');
  assert.equal(outputMimeTypeForPath('dir/OUT.PNG'), 'image/png');
  assert.equal(outputMimeTypeForPath('out.jpg'), 'image/jpeg');
  assert.equal(outputMimeTypeForPath('out.jpeg'), 'image/jpeg');
  assert.equal(outputMimeTypeForPath('out.webp'), undefined);
  assert.equal(outputMimeTypeForPath('out'), undefined);
});

test('resolveOutputMimeType: sent on the ADC path only', () => {
  assert.equal(resolveOutputMimeType('adc', 'out.png'), 'image/png');
  assert.equal(resolveOutputMimeType('api-key', 'out.png'), undefined);
});

test('buildGenerationConfig: unchanged request shape when no new flag is used', () => {
  assert.deepEqual(buildGenerationConfig({ aspect: '16:9', size: '2K' }), {
    responseModalities: ['IMAGE'],
    imageConfig: { aspectRatio: '16:9', imageSize: '2K' },
  });
});

test('buildGenerationConfig: thinking maps to thinkingConfig.thinkingLevel', () => {
  assert.deepEqual(
    buildGenerationConfig({ aspect: '1:1', size: '1K', thinking: 'high' })
      .thinkingConfig,
    { thinkingLevel: 'HIGH' },
  );
});

test('buildParametersString: Background / Thinking tokens appended when set', () => {
  const s = buildParametersString({
    prompt: 'a fox',
    sizePx: 1024,
    model: 'gemini-nano-banana-3',
    aspect: '4:5',
    background: 'transparent',
    thinking: 'minimal',
    referenceCount: 2,
  });
  assert.equal(
    s,
    'a fox\nSteps: 1, Sampler: gemini, Size: 1024x1024, Model: gemini-nano-banana-3, Aspect: 4:5, Background: transparent, Thinking: minimal, References: 2',
  );
});

test('resolvePersonGeneration: adc keeps the value and does not warn', () => {
  assert.deepEqual(resolvePersonGeneration('adc', 'ALLOW_NONE'), {
    personGeneration: 'ALLOW_NONE',
    warning: null,
  });
});

test('resolvePersonGeneration: api-key drops the value with one warning line', () => {
  const r = resolvePersonGeneration('api-key', 'ALLOW_ADULT');
  assert.equal(r.personGeneration, undefined);
  assert.ok(r.warning);
  assert.match(
    r.warning,
    /^\[generate\] warning: --person-generation ALLOW_ADULT is ignored/,
  );
  assert.match(r.warning, /API-key auth/);
  assert.match(r.warning, /ADC \(Vertex AI\)/);
  assert.equal(r.warning.includes('\n'), false);
});

test('resolvePersonGeneration: no flag means no warning on either path', () => {
  for (const mode of ['adc', 'api-key'] as const) {
    assert.deepEqual(resolvePersonGeneration(mode, undefined), {
      personGeneration: undefined,
      warning: null,
    });
  }
});

test('api-key path: dropped personGeneration reaches neither the request body nor the metadata', () => {
  const { personGeneration } = resolvePersonGeneration('api-key', 'ALLOW_ALL');
  const config = buildImageConfig({
    aspect: '1:1',
    size: '1K',
    ...(personGeneration ? { personGeneration } : {}),
  });
  assert.equal('personGeneration' in config, false);
  const s = buildParametersString({
    prompt: 'a cat',
    sizePx: 1024,
    model: 'gemini-3-pro-image',
    aspect: '1:1',
    ...(personGeneration ? { personGeneration } : {}),
  });
  assert.equal(s.includes('Person generation'), false);
});

test('buildParametersString: References token appended when references used', () => {
  const s = buildParametersString({
    prompt: 'a cat',
    sizePx: 1024,
    model: 'gemini-3-pro-image',
    aspect: '1:1',
    referenceCount: 2,
  });
  assert.match(s, /Aspect: 1:1, References: 2$/);
});

test('buildParametersString: zero references leaves the token out', () => {
  const s = buildParametersString({
    prompt: 'a cat',
    sizePx: 1024,
    model: 'gemini-3-pro-image',
    aspect: '1:1',
    referenceCount: 0,
  });
  assert.ok(!s.includes('References'));
});

test('buildParametersString: 2K / 4K sizes map to 2048 / 4096', () => {
  const s2 = buildParametersString({
    prompt: 'x',
    sizePx: 2048,
    model: 'm',
    aspect: '1:1',
  });
  assert.match(s2, /Size: 2048x2048/);
  const s4 = buildParametersString({
    prompt: 'x',
    sizePx: 4096,
    model: 'm',
    aspect: '1:1',
  });
  assert.match(s4, /Size: 4096x4096/);
});

test('buildParametersString: non-square aspect surfaced in Aspect field', () => {
  const s = buildParametersString({
    prompt: 'x',
    sizePx: 1024,
    model: 'm',
    aspect: '16:9',
  });
  assert.match(s, /Aspect: 16:9/);
});

test('buildParametersString: non-ASCII prompt is preserved verbatim', () => {
  const s = buildParametersString({
    prompt: 'こんにちは 🌸',
    sizePx: 1024,
    model: 'm',
    aspect: '1:1',
  });
  assert.ok(s.startsWith('こんにちは 🌸\n'));
});

test('buildParametersString: multi-line prompt preserved on first line(s)', () => {
  const s = buildParametersString({
    prompt: 'line1\nline2',
    sizePx: 1024,
    model: 'm',
    aspect: '1:1',
  });
  assert.ok(s.startsWith('line1\nline2\nSteps: 1'));
});

test('resolveOutputPath: .png + image/png stays as-is', () => {
  assert.deepEqual(resolveOutputPath('a.png', 'image/png'), {
    path: 'a.png',
    warning: null,
  });
});

test('resolveOutputPath: .png + image/jpeg rewrites to .jpg + warning', () => {
  const r = resolveOutputPath('a.png', 'image/jpeg');
  assert.equal(r.path, 'a.jpg');
  assert.match(r.warning ?? '', /image\/jpeg/);
  assert.match(r.warning ?? '', /a\.jpg/);
});

test('resolveOutputPath: .jpg + image/jpeg stays as-is', () => {
  assert.deepEqual(resolveOutputPath('a.jpg', 'image/jpeg'), {
    path: 'a.jpg',
    warning: null,
  });
});

test('resolveOutputPath: .jpeg + image/jpeg stays as-is', () => {
  assert.deepEqual(resolveOutputPath('a.jpeg', 'image/jpeg'), {
    path: 'a.jpeg',
    warning: null,
  });
});

test('resolveOutputPath: .PNG (uppercase) + image/jpeg → .jpg + warning', () => {
  const r = resolveOutputPath('dir/a.PNG', 'image/jpeg');
  assert.equal(r.path, 'dir/a.jpg');
  assert.notEqual(r.warning, null);
});

test('resolveOutputPath: no extension + image/png → appends .png + warning', () => {
  const r = resolveOutputPath('a', 'image/png');
  assert.equal(r.path, 'a.png');
  assert.notEqual(r.warning, null);
});

test('resolveOutputPath: mismatched .webp + image/png → .png + warning', () => {
  const r = resolveOutputPath('a.webp', 'image/png');
  assert.equal(r.path, 'a.png');
  assert.notEqual(r.warning, null);
});

test('resolveOutputPath: unknown mime → .bin extension + warning', () => {
  const r = resolveOutputPath('a.png', 'application/octet-stream');
  assert.equal(r.path, 'a.bin');
  assert.notEqual(r.warning, null);
});

test('resolveMimeType: prefers declared mime over magic number', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(resolveMimeType('image/png', pngMagic), 'image/png');
  assert.equal(resolveMimeType('image/jpeg', pngMagic), 'image/jpeg');
});

test('resolveMimeType: falls back to PNG magic number when mime absent', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(resolveMimeType(undefined, pngMagic), 'image/png');
});

test('resolveMimeType: falls back to JPEG magic number when mime absent', () => {
  const jpegMagic = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  assert.equal(resolveMimeType(undefined, jpegMagic), 'image/jpeg');
});

test('resolveMimeType: unknown bytes map to application/octet-stream', () => {
  assert.equal(
    resolveMimeType(undefined, Buffer.from([0x00, 0x00, 0x00])),
    'application/octet-stream',
  );
});

test('writeImage: embeds tEXt parameters in PNG and preserves other chunks', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 't13-png-'));
  const outPath = join(tmp, 'out.png');
  const png = makeMinimalPngBuffer();
  const { actualPath } = await writeImage(
    outPath,
    png,
    'image/png',
    'cat\nSteps: 1, Sampler: gemini, Size: 1024x1024, Model: m, Aspect: 1:1',
  );
  assert.equal(actualPath, outPath);
  const written = readFileSync(actualPath);
  const { chunks } = parsePng(written);
  const types = chunks.map((c) => c.type);
  assert.deepEqual(types, ['IHDR', 'IDAT', 'tEXt', 'IEND']);
  const text = chunks[2]!;
  const nul = text.data.indexOf(0);
  assert.equal(text.data.subarray(0, nul).toString('latin1'), 'parameters');
  assert.ok(
    text.data.subarray(nul + 1).toString('utf8').startsWith('cat\nSteps: 1'),
  );
});

test('writeImage: null payload skips embedding', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 't13-png-noembed-'));
  const outPath = join(tmp, 'out.png');
  const png = makeMinimalPngBuffer();
  const { actualPath } = await writeImage(outPath, png, 'image/png', null);
  assert.equal(actualPath, outPath);
  const written = readFileSync(actualPath);
  assert.ok(written.equals(png), 'null payload must write bytes verbatim');
});

test('writeImage: JPEG mime writes bytes verbatim (no embed)', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 't13-jpeg-'));
  const outPath = join(tmp, 'out.jpg');
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const { actualPath } = await writeImage(
    outPath,
    jpegBytes,
    'image/jpeg',
    'payload that should be ignored',
  );
  assert.equal(actualPath, outPath);
  const written = readFileSync(actualPath);
  assert.ok(written.equals(jpegBytes));
});

test('writeImage: creates parent directory if missing', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 't13-mkdir-'));
  const outPath = join(tmp, 'nested', 'sub', 'out.png');
  const png = makeMinimalPngBuffer();
  await writeImage(outPath, png, 'image/png', null);
  assert.ok(existsSync(outPath));
});

test('collectImages: keeps every result image, skips thoughts and non-image parts', () => {
  const parts = [
    { toolCall: {} },
    { text: 'here are your layers' },
    { thought: true, inlineData: { data: 'VEhPVUdIVA==', mimeType: 'image/png' } },
    { inlineData: { data: 'QQ==', mimeType: 'image/svg+xml' } },
    { inlineData: { data: '', mimeType: 'image/png' } },
    { inlineData: { data: 'Qg==', mimeType: 'image/png' } },
  ];
  assert.deepEqual(collectImages(parts), [
    { base64: 'QQ==', mimeType: 'image/svg+xml' },
    { base64: 'Qg==', mimeType: 'image/png' },
  ]);
  assert.deepEqual(collectImages([{ text: 'no image' } as object]), []);
});

test('planOutputPaths: a single image behaves exactly like resolveOutputPath', () => {
  assert.deepEqual(planOutputPaths('out.png', ['image/png']), {
    paths: ['out.png'],
    warning: null,
  });
  const r = planOutputPaths('out.png', ['image/jpeg']);
  assert.deepEqual(r.paths, ['out.jpg']);
  assert.match(r.warning ?? '', /saving to out\.jpg instead of out\.png/);
});

test('planOutputPaths: several images of one type are numbered from 0', () => {
  assert.deepEqual(
    planOutputPaths('dir/layers.png', ['image/png', 'image/png', 'image/png']),
    {
      paths: ['dir/layers-0.png', 'dir/layers-1.png', 'dir/layers-2.png'],
      warning: null,
    },
  );
});

test('planOutputPaths: SVG + PNG preview share the base name, unnumbered', () => {
  for (const userPath of ['poster.svg', 'poster.png', 'poster']) {
    assert.deepEqual(
      planOutputPaths(userPath, ['image/svg+xml', 'image/png']),
      { paths: ['poster.svg', 'poster.png'], warning: null },
    );
  }
});

test('planOutputPaths: mixed types number only the colliding ones', () => {
  assert.deepEqual(
    planOutputPaths('a.JPEG', ['image/jpeg', 'image/png', 'image/jpeg']).paths,
    ['a-0.JPEG', 'a.png', 'a-1.JPEG'],
  );
});

test('resolveMimeType: sniffs SVG when the mime is absent', () => {
  assert.equal(
    resolveMimeType(undefined, Buffer.from('<?xml version="1.0"?><svg xmlns="x">')),
    'image/svg+xml',
  );
  assert.equal(resolveMimeType(undefined, Buffer.from('  <svg>')), 'image/svg+xml');
});

test('--svg: sets imageConfig.task and never requests an output encoding', () => {
  assert.equal(
    buildImageConfig({ aspect: '1:1', size: '1K', svg: true }).task,
    'SVG_LAYERING',
  );
  assert.equal('task' in buildImageConfig({ aspect: '1:1', size: '1K' }), false);
  assert.equal(resolveOutputMimeType('adc', 'out.png', true), undefined);
});

test('upscale: imageConfig carries the task and no aspect ratio', () => {
  assert.deepEqual(
    buildImageConfig({ aspect: '1:1', size: '4K', upscale: true }),
    { imageSize: '4K', task: 'UPSCALE' },
  );
});

test('buildParametersString: upscale replaces Aspect with Task; masked edit is noted', () => {
  assert.equal(
    buildParametersString({
      prompt: '',
      sizePx: 2048,
      model: 'gemini-nano-banana-3',
      aspect: '1:1',
      upscale: true,
    }),
    '\nSteps: 1, Sampler: gemini, Size: 2048x2048, Model: gemini-nano-banana-3, Task: upscale',
  );
  assert.match(
    buildParametersString({
      prompt: 'a pear',
      sizePx: 1024,
      model: 'gemini-nano-banana-3',
      aspect: '1:1',
      masked: true,
    }),
    /Model: gemini-nano-banana-3, Edit: masked$/,
  );
});

test('generate: --mask without --image and --image without --mask fail before auth', async () => {
  const base = {
    prompt: 'x',
    aspect: '1:1' as const,
    size: '1K' as const,
    model: 'gemini-nano-banana-3',
    output: 'never-written.png',
    embedMetadata: true,
    history: false,
  };
  const deps = {
    resolveAuth: async () => {
      throw new Error('auth must not be reached');
    },
  };
  await assert.rejects(
    generate({ ...base, mask: 'm.png' }, deps),
    /--mask requires --image/,
  );
  await assert.rejects(
    generate({ ...base, image: 'a.png' }, deps),
    /--image requires --mask/,
  );
  await assert.rejects(
    generate({ ...base, upscale: true }, deps),
    /upscale requires an input image/,
  );
});

test('masked edit: no aspectRatio is sent, so a non-square source keeps its canvas', () => {
  assert.deepEqual(
    buildImageConfig({ aspect: '1:1', size: '1K', mask: 'mask.png' }),
    { imageSize: '1K' },
  );
});

// ---- 429 retry (Vertex AI / ADC path) ----

const RETRY_ADC_AUTH = {
  mode: 'adc' as const,
  route: 'adc' as const,
  accessToken: 'ya29.test-token',
  project: 'test-project',
  location: 'global',
};

function vertex429(): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: 429,
        message: 'Resource exhausted. Please try again later.',
        status: 'RESOURCE_EXHAUSTED',
      },
    }),
    { status: 429, headers: { 'content-type': 'application/json' } },
  );
}

function vertexImage(): Response {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              {
                inlineData: {
                  mimeType: 'image/png',
                  data: makeMinimalPngBuffer().toString('base64'),
                },
              },
            ],
          },
        },
      ],
      usageMetadata: { totalTokenCount: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function retryHarness(responses: Array<() => Response>) {
  const tmp = mkdtempSync(join(tmpdir(), 'retry-429-'));
  const sleeps: number[] = [];
  const urls: string[] = [];
  let i = 0;
  const historyPath = join(tmp, 'history.jsonl');
  return {
    tmp,
    sleeps,
    urls,
    historyPath,
    options: {
      prompt: 'x',
      aspect: '1:1' as const,
      size: '1K' as const,
      model: 'gemini-nano-banana-3',
      output: join(tmp, 'out.png'),
      embedMetadata: false,
      history: true,
    },
    deps: {
      resolveAuth: async () => RETRY_ADC_AUTH,
      historyEnv: { NANOBANANA_ADC_HISTORY: historyPath },
      cwd: tmp,
      sleep: async (ms: number) => void sleeps.push(ms),
      fetch: (async (url: unknown) => {
        urls.push(String(url));
        const next = responses[Math.min(i, responses.length - 1)]!;
        i++;
        return next();
      }) as typeof fetch,
    },
  };
}

function readHistory(path: string): Array<Record<string, unknown>> {
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

test('generate (adc): a 429 is retried with backoff and the image is saved', async () => {
  const h = retryHarness([vertex429, vertex429, vertexImage]);
  await generate(h.options, h.deps);

  assert.equal(h.urls.length, 3);
  assert.ok(h.urls.every((u) => u.startsWith('https://aiplatform.googleapis.com/v1/projects/test-project/locations/global/')));
  assert.equal(h.sleeps.length, 2);
  assert.ok(h.sleeps[0]! >= 10_000 && h.sleeps[0]! <= 12_000);
  assert.ok(h.sleeps[1]! >= 20_000 && h.sleeps[1]! <= 24_000);
  assert.ok(existsSync(h.options.output));

  const [record] = readHistory(h.historyPath);
  assert.equal(record!.status, 'ok');
  assert.equal(record!.retries, 2);
});

test('generate (adc): no retry means no retries field in the history record', async () => {
  const h = retryHarness([vertexImage]);
  await generate(h.options, h.deps);
  assert.deepEqual(h.sleeps, []);
  const [record] = readHistory(h.historyPath);
  assert.equal(record!.status, 'ok');
  assert.ok(!('retries' in record!));
});

test('generate (adc): retries 0 fails on the first 429', async () => {
  const h = retryHarness([vertex429]);
  await assert.rejects(
    generate({ ...h.options, retries: 0 }, h.deps),
    /Vertex AI HTTP 429: .*RESOURCE_EXHAUSTED/,
  );
  assert.equal(h.urls.length, 1);
  assert.deepEqual(h.sleeps, []);
  assert.ok(!existsSync(h.options.output));
});

test('generate (adc): gives up after --retries and logs the failure', async () => {
  const h = retryHarness([vertex429]);
  await assert.rejects(
    generate({ ...h.options, retries: 2 }, h.deps),
    /Vertex AI HTTP 429: .*\(gave up after 2 retries\)$/,
  );
  assert.equal(h.urls.length, 3);
  assert.equal(h.sleeps.length, 2);
  const [record] = readHistory(h.historyPath);
  assert.equal(record!.status, 'error');
  assert.equal(record!.retries, 2);
  assert.ok(!JSON.stringify(record).includes(RETRY_ADC_AUTH.accessToken));
});

test('generate (adc): other HTTP errors are not retried', async () => {
  const h = retryHarness([
    () => new Response('{"error":{"code":503,"status":"UNAVAILABLE"}}', { status: 503 }),
  ]);
  await assert.rejects(generate(h.options, h.deps), /Vertex AI HTTP 503/);
  assert.equal(h.urls.length, 1);
  assert.deepEqual(h.sleeps, []);
});
