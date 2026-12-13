import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_RETRIES,
  RETRY_JITTER,
  RateLimitError,
  backoffDelayMs,
  parseRetryAfterHeader,
  parseRetryInfo,
  retryAfterFromResponse,
  withRateLimitRetry,
} from './retry.js';

const noJitter = () => 0;

test('backoffDelayMs: 10s doubling, capped at 60s', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((n) => backoffDelayMs(n, undefined, noJitter)),
    [10_000, 20_000, 40_000, 60_000, 60_000, 60_000],
  );
});

test('backoffDelayMs: a server hint raises the wait but not past the cap', () => {
  assert.equal(backoffDelayMs(1, 37_000, noJitter), 37_000);
  assert.equal(backoffDelayMs(3, 5_000, noJitter), 40_000);
  assert.equal(backoffDelayMs(1, 3_600_000, noJitter), 60_000);
  assert.equal(backoffDelayMs(1, Number.NaN, noJitter), 10_000);
});

test('backoffDelayMs: jitter only ever lengthens the wait', () => {
  assert.equal(backoffDelayMs(1, undefined, () => 1), 10_000 * (1 + RETRY_JITTER));
  assert.equal(backoffDelayMs(1, undefined, () => 0.5), 10_000 * (1 + RETRY_JITTER / 2));
});

test('parseRetryAfterHeader: seconds, HTTP date, garbage', () => {
  assert.equal(parseRetryAfterHeader('30'), 30_000);
  assert.equal(parseRetryAfterHeader(' 1.5 '), 1_500);
  const now = Date.parse('2026-12-13T00:00:00Z');
  assert.equal(parseRetryAfterHeader('Sun, 13 Dec 2026 00:00:20 GMT', now), 20_000);
  assert.equal(parseRetryAfterHeader('Sun, 13 Dec 2026 00:00:00 GMT', now + 5_000), 0);
  assert.equal(parseRetryAfterHeader('soon'), undefined);
  assert.equal(parseRetryAfterHeader(null), undefined);
  assert.equal(parseRetryAfterHeader(''), undefined);
});

test('parseRetryInfo: reads retryDelay from error details', () => {
  assert.equal(
    parseRetryInfo([
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure' },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '37s' },
    ]),
    37_000,
  );
  assert.equal(parseRetryInfo([{ retryDelay: '1.5s' }]), 1_500);
  assert.equal(parseRetryInfo([{ retryDelay: 'later' }, null, 'x']), undefined);
  assert.equal(parseRetryInfo(undefined), undefined);
  assert.equal(parseRetryInfo({ retryDelay: '3s' }), undefined);
});

test('retryAfterFromResponse: body RetryInfo wins, header is the fallback', () => {
  const body = JSON.stringify({
    error: { code: 429, details: [{ retryDelay: '12s' }] },
  });
  assert.equal(retryAfterFromResponse(body, '30'), 12_000);
  // The Vertex AI shared-pool 429 carries no hint at all.
  const bare = JSON.stringify({
    error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Resource exhausted.' },
  });
  assert.equal(retryAfterFromResponse(bare, null), undefined);
  assert.equal(retryAfterFromResponse(bare, '30'), 30_000);
  assert.equal(retryAfterFromResponse('<html>busy</html>', '5'), 5_000);
});

function harness() {
  const sleeps: number[] = [];
  const lines: string[] = [];
  const retried: number[] = [];
  return {
    sleeps,
    lines,
    retried,
    opts: {
      sleep: async (ms: number) => void sleeps.push(ms),
      log: (line: string) => void lines.push(line),
      random: noJitter,
      onRetry: (n: number) => void retried.push(n),
    },
  };
}

test('withRateLimitRetry: returns at once when the first attempt succeeds', async () => {
  const h = harness();
  assert.equal(await withRateLimitRetry(async () => 'ok', { retries: 5, ...h.opts }), 'ok');
  assert.deepEqual(h.sleeps, []);
  assert.deepEqual(h.lines, []);
});

test('withRateLimitRetry: retries 429s with backoff, one stderr line per wait', async () => {
  const h = harness();
  let calls = 0;
  const out = await withRateLimitRetry(
    async () => {
      calls++;
      if (calls <= 2) throw new RateLimitError('HTTP 429');
      return 'image';
    },
    { retries: DEFAULT_RETRIES, ...h.opts },
  );
  assert.equal(out, 'image');
  assert.equal(calls, 3);
  assert.deepEqual(h.sleeps, [10_000, 20_000]);
  assert.deepEqual(h.retried, [1, 2]);
  assert.deepEqual(h.lines, [
    '[retry] HTTP 429 (resource exhausted); retrying in 10s (1/5)',
    '[retry] HTTP 429 (resource exhausted); retrying in 20s (2/5)',
  ]);
});

test('withRateLimitRetry: gives up after the configured retries, keeping the error', async () => {
  const h = harness();
  let calls = 0;
  await assert.rejects(
    withRateLimitRetry(
      async () => {
        calls++;
        throw new RateLimitError('[generate] Vertex AI HTTP 429: busy');
      },
      { retries: 5, ...h.opts },
    ),
    (err: unknown) => {
      assert.ok(err instanceof RateLimitError);
      assert.equal(
        err.message,
        '[generate] Vertex AI HTTP 429: busy (gave up after 5 retries)',
      );
      return true;
    },
  );
  assert.equal(calls, 6);
  assert.deepEqual(h.sleeps, [10_000, 20_000, 40_000, 60_000, 60_000]);
});

test('withRateLimitRetry: retries 0 fails on the first 429 with the message untouched', async () => {
  const h = harness();
  let calls = 0;
  await assert.rejects(
    withRateLimitRetry(
      async () => {
        calls++;
        throw new RateLimitError('HTTP 429');
      },
      { retries: 0, ...h.opts },
    ),
    (err: unknown) => err instanceof RateLimitError && err.message === 'HTTP 429',
  );
  assert.equal(calls, 1);
  assert.deepEqual(h.sleeps, []);
});

test('withRateLimitRetry: other errors are never retried', async () => {
  const h = harness();
  let calls = 0;
  await assert.rejects(
    withRateLimitRetry(
      async () => {
        calls++;
        throw new Error('[generate] Vertex AI HTTP 503: unavailable');
      },
      { retries: 5, ...h.opts },
    ),
    /HTTP 503/,
  );
  assert.equal(calls, 1);
  assert.deepEqual(h.sleeps, []);
});

test('withRateLimitRetry: honours the server hint for that wait', async () => {
  const h = harness();
  let calls = 0;
  await withRateLimitRetry(
    async () => {
      calls++;
      if (calls === 1) throw new RateLimitError('HTTP 429', { retryAfterMs: 37_000 });
      return 1;
    },
    { retries: 5, ...h.opts },
  );
  assert.deepEqual(h.sleeps, [37_000]);
});
