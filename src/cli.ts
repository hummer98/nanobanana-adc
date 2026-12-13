#!/usr/bin/env node

import { Command, InvalidArgumentError, Option } from 'commander';
import {
  generate,
  assertAspect,
  assertPersonGeneration,
  PERSON_GENERATION_MODES,
  BACKGROUND_MODES,
  THINKING_LEVELS,
  GENERATE_SIZES,
  type Background,
  type ThinkingLevel,
  type GenerateOptions,
  type GenerateSize,
} from './generate.js';
import { DEFAULT_RETRIES } from './retry.js';
import { MAX_REFERENCE_IMAGES } from './reference.js';
import {
  buildDoctorReport,
  renderDoctorJSON,
  renderDoctorText,
  type DoctorEnv,
} from './doctor.js';
import { runAuthLogin, type LoginCliOptions } from './auth-login.js';
import { DEFAULT_MODEL, UPSCALE_MODEL } from './models.js';

const CLI_VERSION = '0.10.1';

function collectReference(value: string, previous: string[]): string[] {
  if (value.trim() === '') {
    throw new InvalidArgumentError('--reference must be a non-empty path');
  }
  const next = [...previous, value];
  if (next.length > MAX_REFERENCE_IMAGES) {
    throw new InvalidArgumentError(
      `at most ${MAX_REFERENCE_IMAGES} reference images are accepted`,
    );
  }
  return next;
}

function nonEmpty(label: string) {
  return (value: string): string => {
    if (value === '' || value.trim() === '') {
      throw new InvalidArgumentError(`${label} must be a non-empty string`);
    }
    return value;
  };
}

function parseRetries(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) > 20) {
    throw new InvalidArgumentError('--retries must be an integer from 0 to 20');
  }
  return Number(value);
}

const AUTH_LOGIN_HELP_AFTER = `
CLOUDSDK_CONFIG resolution priority:
  1. --config-dir <path>
  2. $CLOUDSDK_CONFIG (existing env)        [pass-through; auth login does not rewrite]
  3. $GOOGLE_APPLICATION_CREDENTIALS dirname (only if basename === 'application_default_credentials.json')
  4. gcloud OS default                      [auth login unsets CLOUDSDK_CONFIG]

Quota project resolution priority:
  1. --quota-project <id>
  2. --no-quota-project (skip)
  3. $GOOGLE_CLOUD_PROJECT
  4. otherwise: skip with notice
`;

export function buildAuthLoginCommand(
  onAction?: (opts: LoginCliOptions) => Promise<void>,
): Command {
  const cmd = new Command('login')
    .description(
      'Run `gcloud auth application-default login` with CLOUDSDK_CONFIG inline + optional quota/scope',
    )
    .option(
      '--config-dir <path>',
      'override CLOUDSDK_CONFIG (default: $CLOUDSDK_CONFIG → GAC dirname → gcloud OS default)',
      nonEmpty('--config-dir'),
    )
    .option(
      '--quota-project <id>',
      'run set-quota-project after login (default: $GOOGLE_CLOUD_PROJECT if set)',
      nonEmpty('--quota-project'),
    )
    .option(
      '--no-quota-project',
      'skip quota project set (overrides $GOOGLE_CLOUD_PROJECT default)',
    )
    .option(
      '--scopes <csv>',
      'pass --scopes=<csv> to gcloud (default: gcloud built-in scopes)',
      nonEmpty('--scopes'),
    )
    .option('--dry-run', 'print resolved plan and exit 0 without spawning gcloud')
    .option('--verbose', 'print argv used for the spawned gcloud invocation')
    .addHelpText('after', AUTH_LOGIN_HELP_AFTER)
    .action(async (opts: LoginCliOptions) => {
      if (onAction) {
        await onAction(opts);
        return;
      }
      const code = await runAuthLogin(opts);
      process.exit(code);
    });
  return cmd;
}

const program = new Command()
  .name('nanobanana-adc')
  .description('Gemini image CLI (Nano Banana Pro / Nano Banana 3) with ADC support')
  .version(CLI_VERSION);

program
  .command('generate', { isDefault: true })
  .description('Generate an image (default subcommand)')
  .requiredOption('-p, --prompt <text>', 'prompt text (required)')
  .option('-o, --output <path>', 'output file path', 'output.png')
  .option(
    '-a, --aspect <ratio>',
    'aspect ratio (1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9, 9:21, 5:4, 4:5, 1:4, 4:1, 1:8, 8:1)',
    '1:1',
  )
  .addOption(
    new Option('-s, --size <size>', 'image size (8K: gemini-nano-banana-3 only)')
      .choices([...GENERATE_SIZES])
      .default('1K'),
  )
  .option('-m, --model <id>', 'model id', DEFAULT_MODEL)
  .option('--api-key <key>', 'Gemini API key (falls back to GEMINI_API_KEY / ADC)')
  .option(
    '-r, --reference <path>',
    `reference image for character-consistent generation (repeatable, max ${MAX_REFERENCE_IMAGES})`,
    collectReference,
    [] as string[],
  )
  .addOption(
    new Option(
      '--person-generation <mode>',
      'control person generation (currently Vertex AI / ADC only; ignored with a warning under API-key auth)',
    )
      .choices([...PERSON_GENERATION_MODES])
      .argParser((v: string) => {
        const upper = v.toUpperCase();
        if (!(PERSON_GENERATION_MODES as readonly string[]).includes(upper)) {
          throw new InvalidArgumentError(
            `Allowed choices are ${PERSON_GENERATION_MODES.join(', ')}.`,
          );
        }
        return upper;
      }),
  )
  .addOption(
    new Option(
      '--background <mode>',
      'background of the output; transparent returns an RGBA PNG (gemini-nano-banana-3 only; default: model decides)',
    ).choices([...BACKGROUND_MODES]),
  )
  .addOption(
    new Option(
      '--thinking <level>',
      'thinking level (models with configurable thinking, e.g. gemini-nano-banana-3; default: model default)',
    ).choices([...THINKING_LEVELS]),
  )
  .option(
    '-i, --image <path>',
    'image to edit; use together with --mask (gemini-nano-banana-3 only)',
    nonEmpty('--image'),
  )
  .option(
    '--mask <path>',
    'PNG mask for --image: white pixels are regenerated from the prompt, black pixels are kept (inpainting / outpainting)',
    nonEmpty('--mask'),
  )
  .option(
    '--svg',
    'return a layered, editable SVG plus a PNG preview, saved as <output>.svg / <output>.png (gemini-nano-banana-3 only)',
  )
  .option(
    '--no-embed-metadata',
    'do not embed AIview-compatible parameters metadata (PNG only; default: embed)',
  )
  .option(
    '--no-history',
    'do not append this call (including the prompt) to the history file (default: append; see NANOBANANA_ADC_HISTORY / NANOBANANA_ADC_NO_HISTORY)',
  )
  .option(
    '--retries <n>',
    'retries after an HTTP 429 (resource exhausted), with exponential backoff from 10s up to 60s; 0 disables',
    parseRetries,
    DEFAULT_RETRIES,
  )
  .action(async (opts: {
    prompt: string;
    output: string;
    aspect: string;
    size: string;
    model: string;
    apiKey?: string;
    personGeneration?: string;
    background?: Background;
    thinking?: ThinkingLevel;
    svg?: boolean;
    image?: string;
    mask?: string;
    embedMetadata: boolean;
    history: boolean;
    reference: string[];
    retries: number;
  }) => {
    assertAspect(opts.aspect);

    const generateOptions: GenerateOptions = {
      prompt: opts.prompt,
      output: opts.output,
      aspect: opts.aspect,
      size: opts.size as GenerateSize,
      model: opts.model,
      apiKey: opts.apiKey,
      ...(opts.background ? { background: opts.background } : {}),
      ...(opts.thinking ? { thinking: opts.thinking } : {}),
      ...(opts.svg ? { svg: true } : {}),
      ...(opts.image ? { image: opts.image } : {}),
      ...(opts.mask ? { mask: opts.mask } : {}),
      embedMetadata: opts.embedMetadata,
      references: opts.reference,
      history: opts.history,
      cliVersion: CLI_VERSION,
      retries: opts.retries,
    };

    if (opts.personGeneration) {
      assertPersonGeneration(opts.personGeneration);
      generateOptions.personGeneration = opts.personGeneration;
    }

    await generate(generateOptions);
  });

program
  .command('upscale')
  .description('Upscale an existing image to 2K / 4K / 8K (gemini-nano-banana-3)')
  .requiredOption('-i, --image <path>', 'image to upscale (required)', nonEmpty('--image'))
  .option('-o, --output <path>', 'output file path', 'output.png')
  .addOption(
    new Option('-s, --size <size>', 'target size')
      .choices(['2K', '4K', '8K'])
      .default('2K'),
  )
  .option('-m, --model <id>', 'model id', UPSCALE_MODEL)
  .option('--api-key <key>', 'Gemini API key (falls back to GEMINI_API_KEY / ADC)')
  .option(
    '--no-embed-metadata',
    'do not embed AIview-compatible parameters metadata (PNG only; default: embed)',
  )
  .option(
    '--no-history',
    'do not append this call to the history file (default: append)',
  )
  .option(
    '--retries <n>',
    'retries after an HTTP 429 (resource exhausted), with exponential backoff from 10s up to 60s; 0 disables',
    parseRetries,
    DEFAULT_RETRIES,
  )
  .action(async (opts: {
    image: string;
    output: string;
    size: string;
    model: string;
    apiKey?: string;
    embedMetadata: boolean;
    history: boolean;
    retries: number;
  }) => {
    await generate({
      // The upscale task takes no prompt and keeps the source aspect ratio.
      prompt: '',
      aspect: '1:1',
      upscale: true,
      image: opts.image,
      output: opts.output,
      size: opts.size as GenerateSize,
      model: opts.model,
      apiKey: opts.apiKey,
      embedMetadata: opts.embedMetadata,
      history: opts.history,
      cliVersion: CLI_VERSION,
      retries: opts.retries,
    });
  });

program
  .command('doctor')
  .description('Diagnose auth / env state (always exit 0; see --json for scripting)')
  .option('--json', 'emit machine-readable JSON')
  .option('-v, --verbose', 'include debug fields (ACCESS_TOKEN prefix 8 chars, gcloud raw, runtime)')
  .option(
    '--probe-metadata-server',
    'probe 169.254.169.254 (300ms) for GCE/Cloud Run metadata server',
    false,
  )
  .action(
    async (opts: { json?: boolean; verbose?: boolean; probeMetadataServer?: boolean }) => {
      // doctor の --api-key は受け取らない。将来拡張点として resolveAuthRoute は
      // apiKeyFlag を受け付けるが、現時点では常に undefined を渡す。
      const env: DoctorEnv = {
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
        GOOGLE_CLOUD_LOCATION: process.env.GOOGLE_CLOUD_LOCATION,
        GOOGLE_GENAI_USE_VERTEXAI: process.env.GOOGLE_GENAI_USE_VERTEXAI,
        GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
        K_SERVICE: process.env.K_SERVICE,
        GAE_APPLICATION: process.env.GAE_APPLICATION,
        KUBERNETES_SERVICE_HOST: process.env.KUBERNETES_SERVICE_HOST,
        CLOUD_BUILD_BUILDID: process.env.CLOUD_BUILD_BUILDID,
        CLOUDSDK_CONFIG: process.env.CLOUDSDK_CONFIG,
        XDG_STATE_HOME: process.env.XDG_STATE_HOME,
        NANOBANANA_ADC_HISTORY: process.env.NANOBANANA_ADC_HISTORY,
        NANOBANANA_ADC_NO_HISTORY: process.env.NANOBANANA_ADC_NO_HISTORY,
      };
      const report = await buildDoctorReport(env, {
        verbose: !!opts.verbose,
        argv1: process.argv[1] ?? '',
        version: CLI_VERSION,
        probeMetadataServer: !!opts.probeMetadataServer,
      });
      const out = opts.json
        ? renderDoctorJSON(report) + '\n'
        : renderDoctorText(report);
      process.stdout.write(out);
    },
  );

const auth = program
  .command('auth')
  .description('ADC / gcloud authentication setup');
auth.addCommand(buildAuthLoginCommand());

// Only auto-parse argv when this module is executed as the entry point.
// Importing it in tests (for buildAuthLoginCommand) must not consume process.argv.
const isEntry = (() => {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  // import.meta.url comparison would be cleaner but we want to keep this CommonJS-friendly
  // for the built dist/cli.js. The bin shim invokes dist/cli.js directly.
  return /\bcli\.js$/.test(argv1) || /\bnanobanana-adc$/.test(argv1);
})();

if (isEntry) {
  program.parseAsync(process.argv).catch((err: unknown) => {
    const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
    process.stderr.write(`${msg}\n`);
    process.exit(1);
  });
}
