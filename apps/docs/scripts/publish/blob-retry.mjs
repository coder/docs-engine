// Retry a Vercel Blob call the store refused for load.
//
// The archive store caps concurrent requests per store, not per job. One
// publish uploads with sixteen puts in flight; several publishing at once
// (a republish matrix, a run of forced tags) multiply that, and the store
// answers some of them with HTTP 429, "Too many requests please lower the
// number of concurrent requests - try again in 60 seconds". `@vercel/blob`
// retries other transient failures internally (`async-retry`, ten attempts,
// for unknown/5xx codes) but bails on `rate_limited` at once, so the first
// 429 used to kill the job before the manifest write and leave the version
// unpublished with a partial prefix in the store.
//
// This wrapper is the one place that policy lives: recognise the refusal,
// wait as long as the store asked (or back off exponentially with jitter when
// it did not say), give up with the original error once a total budget is
// spent, and tell the caller about every wait so the log shows the shape of
// the contention. Nothing here retries any other kind of error.
import { BlobServiceRateLimited } from "@vercel/blob";

/**
 * Whether an error is the store refusing a request for load.
 *
 * `instanceof` is the honest check; the rest survive a bundler that renamed
 * the class or a second copy of the SDK. `get` does not go through the SDK's
 * API path at all: it fetches the object URL directly and reports a refused
 * read only in a plain `BlobError`'s message, so the message is checked too.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isBlobRateLimited(error) {
  if (!error || typeof error !== "object") return false;
  if (error instanceof BlobServiceRateLimited) return true;
  if (error.constructor?.name === "BlobServiceRateLimited") return true;
  if (error.status === 429 || error.statusCode === 429) return true;
  const message = typeof error.message === "string" ? error.message : "";
  return /\btoo many requests\b/i.test(message) || /^Failed to fetch blob: 429\b/.test(message);
}

/**
 * How long the store asked us to wait, in milliseconds, or 0 when it did not
 * say. The SDK parses `Retry-After` (seconds) into `retryAfter`.
 *
 * @param {unknown} error
 * @returns {number}
 */
export function retryAfterMsOf(error) {
  const seconds = error && typeof error === "object" ? error.retryAfter : undefined;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : 0;
}

/**
 * The wait before the next attempt.
 *
 * When the store named a wait, that is the wait, plus up to `baseMs` of
 * jitter so sixteen workers told "60 seconds" in the same instant do not all
 * return in the same instant either. Otherwise the ceiling doubles from
 * `baseMs` per attempt up to `maxMs`, and the wait lands in the upper half of
 * it (equal jitter): long enough to matter, spread enough to desynchronise.
 *
 * @param {{ attempt: number; retryAfterMs: number; baseMs: number; maxMs: number; jitter: () => number }} input
 *   `attempt` is 1 for the wait after the first failure; `jitter` returns [0, 1).
 * @returns {number} milliseconds
 */
export function backoffDelayMs({ attempt, retryAfterMs, baseMs, maxMs, jitter }) {
  if (retryAfterMs > 0) return retryAfterMs + Math.floor(jitter() * baseMs);
  const ceiling = Math.min(maxMs, baseMs * 2 ** (attempt - 1));
  return Math.floor(ceiling / 2 + jitter() * (ceiling / 2));
}

/** @param {{ key: string; attempt: number; delayMs: number; retryAfterMs: number }} info */
export function logBlobRetry({ key, attempt, delayMs, retryAfterMs }) {
  const why = retryAfterMs > 0 ? `the store asked for ${retryAfterMs / 1000}s` : "backing off";
  const what = key ? ` on ${key}` : "";
  console.warn(
    `blob: rate limited${what}; retry ${attempt} in ${(delayMs / 1000).toFixed(1)}s (${why})`,
  );
}

/**
 * Run `fn` until it settles without a rate-limit error, or the budget is spent.
 *
 * Only a rate-limit error (see `isBlobRateLimited`) is retried; anything else
 * propagates on the first throw. When the next wait would end past
 * `maxTotalMs` from the first call, the last rate-limit error is rethrown as
 * is, so the caller sees the store's own message rather than a wrapper's.
 *
 * `sleep`, `now`, and `jitter` are the injection seams the tests use;
 * production uses timers, the wall clock, and `Math.random`.
 *
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{
 *   key?: string;
 *   maxTotalMs?: number;
 *   baseMs?: number;
 *   maxMs?: number;
 *   jitter?: () => number;
 *   sleep?: (ms: number) => Promise<void>;
 *   now?: () => number;
 *   onRetry?: (info: { key: string; attempt: number; delayMs: number; retryAfterMs: number; error: unknown }) => void;
 * }} [options]
 * @returns {Promise<T>}
 */
export async function withBlobRetry(
  fn,
  {
    key = "",
    maxTotalMs = 300_000,
    baseMs = 1_000,
    maxMs = 60_000,
    jitter = Math.random,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = Date.now,
    onRetry = logBlobRetry,
  } = {},
) {
  const deadline = now() + maxTotalMs;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (!isBlobRateLimited(error)) throw error;
      const retryAfterMs = retryAfterMsOf(error);
      const delayMs = backoffDelayMs({ attempt, retryAfterMs, baseMs, maxMs, jitter });
      if (now() + delayMs > deadline) throw error;
      onRetry({ key, attempt, delayMs, retryAfterMs, error });
      await sleep(delayMs);
    }
  }
}
