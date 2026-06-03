'use strict';

const PQueueModule = require('p-queue');
const PQueue = PQueueModule.default || PQueueModule;

const DEFAULT_INTERVAL = 1000;
const DEFAULT_INTERVAL_CAP = 2;
const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 1000;

const queues = new Map();

/**
 * Create or get a rate-limited queue for an API.
 * @param {string} name - Queue name (e.g. 'chartmetric', 'spotify')
 * @param {{ concurrency?: number, intervalCap?: number, interval?: number }} opts
 * @returns {import('p-queue').default}
 */
function createRateLimitedQueue(name, opts = {}) {
  if (queues.has(name)) return queues.get(name);
  const queue = new PQueue({
    concurrency: opts.concurrency ?? 1,
    intervalCap: opts.intervalCap ?? DEFAULT_INTERVAL_CAP,
    interval: opts.interval ?? DEFAULT_INTERVAL,
    carryoverConcurrencyCount: true,
  });
  queues.set(name, queue);
  return queue;
}

/**
 * Wrap an async fn with retries on 429/5xx and exponential backoff.
 * @param {() => Promise<any>} fn
 * @param {{ maxRetries?: number, backoffBaseMs?: number }} opts
 * @returns {Promise<any>}
 */
async function withRetry(fn, opts = {}) {
  const maxRetries = opts.maxRetries ?? MAX_RETRIES;
  const backoffBaseMs = opts.backoffBaseMs ?? BACKOFF_BASE_MS;
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = err.response?.status || err.status;
      const isRetryable = status === 429 || (status >= 500 && status < 600);
      if (attempt === maxRetries || !isRetryable) throw err;
      const delay = backoffBaseMs * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

module.exports = { createRateLimitedQueue, withRetry };
