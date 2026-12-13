/**
 * Automatic retry for HTTP 429 (RESOURCE_EXHAUSTED).
 *
 * On Vertex AI pay-as-you-go, Gemini models run on Dynamic Shared Quota: a 429
 * means the shared capacity pool is momentarily busy, not that a project quota
 * was exceeded, and Google's guidance is to retry with backoff. Only 429 is
 * retried — the request was rejected before any work was done, so a retry
 * cannot be billed twice. Other failures (5xx, timeouts) are not retried.
 */

/** Retries after the first attempt; `--retries 0` disables. */
export const DEFAULT_RETRIES = 5;
export const RETRY_BASE_MS = 10_000;
export const RETRY_MAX_MS = 60_000;
/** Up to this fraction is added to each wait so parallel callers spread out. */
export const RETRY_JITTER = 0.2;

export class RateLimitError extends Error {
  /** Server-provided hint (`Retry-After` / `RetryInfo.retryDelay`), if any. */
  readonly retryAfterMs?: number;

  constructor(
    message: string,
    options: { retryAfterMs?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'RateLimitError';
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
  }
}

/**
 * Wait before retry number `attempt` (1-based): 10s, 20s, 40s, then 60s.
 * A server hint raises the wait, but never past the 60s cap; jitter is added
 * on top.
 */
export function backoffDelayMs(
  attempt: number,
  retryAfterMs?: number,
  random: () => number = Math.random,
): number {
  const exponential = Math.min(
    RETRY_BASE_MS * 2 ** Math.max(0, attempt - 1),
    RETRY_MAX_MS,
  );
  const hinted =
    retryAfterMs !== undefined && Number.isFinite(retryAfterMs)
      ? Math.max(exponential, retryAfterMs)
      : exponential;
  const capped = Math.min(hinted, RETRY_MAX_MS);
  return Math.round(capped * (1 + RETRY_JITTER * random()));
}

/** `Retry-After` header: delta-seconds or an HTTP date. */
export function parseRetryAfterHeader(
  value: string | null | undefined,
  now: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now);
}

/**
 * `google.rpc.RetryInfo.retryDelay` (e.g. `"37s"`, `"1.5s"`) from an error
 * body's `error.details`, or from the SDK's `errorDetails` array.
 */
export function parseRetryInfo(details: unknown): number | undefined {
  if (!Array.isArray(details)) return undefined;
  for (const d of details) {
    if (typeof d !== 'object' || d === null) continue;
    const delay = (d as { retryDelay?: unknown }).retryDelay;
    if (typeof delay === 'string') {
      const m = /^(\d+(?:\.\d+)?)s$/.exec(delay.trim());
      if (m) return Number(m[1]) * 1000;
    }
  }
  return undefined;
}

/** Retry hint from a 429 response: body `RetryInfo` first, then the header. */
export function retryAfterFromResponse(
  bodyText: string,
  retryAfterHeader: string | null | undefined,
  now: number = Date.now(),
): number | undefined {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { details?: unknown } };
    const fromBody = parseRetryInfo(parsed?.error?.details);
    if (fromBody !== undefined) return fromBody;
  } catch {
    // Not JSON — fall through to the header.
  }
  return parseRetryAfterHeader(retryAfterHeader, now);
}

export interface RetryOptions {
  /** Retries after the first attempt. 0 = fail on the first 429. */
  retries: number;
  sleep?: (ms: number) => Promise<void>;
  /** One line per wait. Default: stderr. */
  log?: (line: string) => void;
  random?: () => number;
  /** Called before each wait with the 1-based retry number. */
  onRetry?: (attempt: number) => void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn`, retrying while it throws `RateLimitError`. Any other error — and
 * the last `RateLimitError` once retries are used up — propagates.
 */
export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const retries = Math.max(0, Math.floor(options.retries));
  const sleep = options.sleep ?? defaultSleep;
  const log =
    options.log ?? ((line: string) => void process.stderr.write(`${line}\n`));

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof RateLimitError)) throw err;
      if (attempt > retries) {
        if (retries > 0) {
          err.message += ` (gave up after ${retries} ${retries === 1 ? 'retry' : 'retries'})`;
        }
        throw err;
      }
      const waitMs = backoffDelayMs(attempt, err.retryAfterMs, options.random);
      options.onRetry?.(attempt);
      log(
        `[retry] HTTP 429 (resource exhausted); retrying in ${Math.round(waitMs / 1000)}s (${attempt}/${retries})`,
      );
      await sleep(waitMs);
    }
  }
}
