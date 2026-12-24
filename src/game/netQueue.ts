/**
 * Shared concurrency-limited download queue with HTTP 429 exponential backoff,
 * Retry-After support, and in-memory request deduplication.
 * Prevents bursting dozens/hundreds of simultaneous asset requests through the preview proxy.
 */

const MAX_CONCURRENT_REQUESTS = 4;
const DEFAULT_MAX_RETRIES = 3;

interface QueueTask<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

let activeCount = 0;
let rateLimitCooldownUntil = 0;
const queue: QueueTask<unknown>[] = [];

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(30000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.min(30000, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function pumpQueue(): void {
  if (activeCount >= MAX_CONCURRENT_REQUESTS || queue.length === 0) return;
  const now = Date.now();
  if (now < rateLimitCooldownUntil) {
    const waitMs = Math.max(100, rateLimitCooldownUntil - now);
    window.setTimeout(pumpQueue, waitMs);
    return;
  }

  // Pick highest priority (lowest number)
  let bestIdx = 0;
  for (let i = 1; i < queue.length; i++) {
    if (queue[i].priority < queue[bestIdx].priority) {
      bestIdx = i;
    }
  }
  const task = queue.splice(bestIdx, 1)[0];
  activeCount += 1;

  task
    .run()
    .then(task.resolve, task.reject)
    .finally(() => {
      activeCount = Math.max(0, activeCount - 1);
      pumpQueue();
    });

  // Fill remaining slots gently
  if (activeCount < MAX_CONCURRENT_REQUESTS && queue.length > 0) {
    pumpQueue();
  }
}

export function enqueueAssetTask<T>(run: () => Promise<T>, priority = 5): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push({ priority, run, resolve: resolve as (v: unknown) => void, reject });
    pumpQueue();
  });
}

export async function fetchWithBackoff(
  url: string,
  init?: RequestInit,
  maxRetries = DEFAULT_MAX_RETRIES
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const now = Date.now();
    if (now < rateLimitCooldownUntil) {
      await sleep(Math.min(10000, rateLimitCooldownUntil - now));
    }

    let res: Response;
    try {
      res = await fetch(url, init);
    } catch (err) {
      if (attempt >= maxRetries) throw err;
      const delay = Math.min(12000, 650 * Math.pow(2, attempt) + Math.random() * 250);
      attempt += 1;
      await sleep(delay);
      continue;
    }

    if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
      if (attempt >= maxRetries) {
        return res;
      }
      const retryAfter = parseRetryAfterMs(res.headers.get('Retry-After'));
      const backoff = retryAfter ?? Math.min(15000, 800 * Math.pow(2, attempt) + Math.random() * 300);
      if (res.status === 429) {
        // Pause all queued asset downloads briefly so we stop hammering the proxy
        rateLimitCooldownUntil = Math.max(rateLimitCooldownUntil, Date.now() + Math.min(backoff, 10000));
      }
      attempt += 1;
      await sleep(backoff);
      continue;
    }

    return res;
  }
}

const inflightBlobCache = new Map<string, Promise<Blob | null>>();

export function fetchAssetBlobQueued(url: string, priority = 5): Promise<Blob | null> {
  const existing = inflightBlobCache.get(url);
  if (existing) return existing;

  const task = enqueueAssetTask(async () => {
    try {
      const res = await fetchWithBackoff(url, { cache: 'force-cache' }, DEFAULT_MAX_RETRIES);
      if (!res.ok) return null;
      return await res.blob();
    } catch {
      return null;
    }
  }, priority).then((blob) => {
    if (!blob) {
      // Allow retry later if transient failure occurred
      inflightBlobCache.delete(url);
    }
    return blob;
  });

  inflightBlobCache.set(url, task);
  return task;
}

export function clearNetQueueBlobCache(url?: string): void {
  if (url) inflightBlobCache.delete(url);
  else inflightBlobCache.clear();
}

export function getNetQueueStats(): { active: number; queued: number; coolingDownMs: number } {
  return {
    active: activeCount,
    queued: queue.length,
    coolingDownMs: Math.max(0, rateLimitCooldownUntil - Date.now()),
  };
}
