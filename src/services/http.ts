/**
 * The one outbound HTTP seam.
 *
 * Nine of the app's eleven outbound calls route through `fetchWithTimeout`, so
 * this is the only place a ceiling, a rate limit or a retry can be applied once
 * and apply everywhere. It previously lived in `geocode.ts`, which made the
 * geocoder the accidental owner of every other service's transport.
 *
 * WHAT THIS EXISTS TO SURVIVE. At single-property pace nothing here matters —
 * one parcel is a handful of requests spread over a human's reading speed. A
 * territory run is a different animal:
 *
 *   - Nominatim publishes a ~1 request/second limit and blocks abusers. There
 *     was no throttle at all, so a loop over a dataset would be cut off within
 *     seconds and every subsequent geocode would fail.
 *   - One Esri aerial composite is a 3x3 or 4x4 tile grid issued as one
 *     unbounded `Promise.all`, and the zoom/source ladder can repeat that up to
 *     six times — roughly fifty requests for a single parcel.
 *   - Nothing retried anything, so a transient 429 or 503 was indistinguishable
 *     from a permanent "no data here" and silently degraded the assessment.
 */

/**
 * Public endpoints go down and hang. Without a ceiling, a stalled request
 * leaves the caller spinning indefinitely with no way out.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

interface HostPolicy {
  /** Minimum spacing between requests to this host. 0 disables throttling. */
  minIntervalMs: number;
  /** Total attempts including the first. 1 disables retry. */
  maxAttempts: number;
}

/**
 * Per-host limits, chosen from what each operator actually publishes rather
 * than a single global guess — Nominatim's documented 1 req/s would throttle
 * Esri's tile grid to a crawl, and Esri's tolerance would get us banned from
 * Nominatim.
 */
const DEFAULT_POLICY: HostPolicy = { minIntervalMs: 0, maxAttempts: 2 };

const HOST_POLICIES: Record<string, HostPolicy> = {
  // Documented ~1 req/s, enforced by blocking. The extra 100ms is margin
  // against clock jitter, not politeness theatre.
  'nominatim.openstreetmap.org': { minIntervalMs: 1100, maxAttempts: 3 },
  // Tile services: fast, but a batch fan-out will trip them without spacing.
  'server.arcgisonline.com': { minIntervalMs: 20, maxAttempts: 2 },
  'clarity.maptiles.arcgis.com': { minIntervalMs: 20, maxAttempts: 2 },
  // Registry queries are one-per-parcel and comparatively expensive server-side.
  'gis.water.ca.gov': { minIntervalMs: 120, maxAttempts: 3 },
  'services1.arcgis.com': { minIntervalMs: 120, maxAttempts: 3 },
  'services.arcgis.com': { minIntervalMs: 120, maxAttempts: 3 },
  'services6.arcgis.com': { minIntervalMs: 120, maxAttempts: 3 },
  'apps.nrs.gov.bc.ca': { minIntervalMs: 120, maxAttempts: 3 },
};

function policyFor(url: string): HostPolicy {
  try {
    return HOST_POLICIES[new URL(url).hostname] ?? DEFAULT_POLICY;
  } catch {
    return DEFAULT_POLICY;
  }
}

/**
 * One promise chain per host, so requests to the same host queue behind each
 * other while different hosts stay fully parallel. A global queue would make
 * an Esri tile grid wait on a Nominatim call for no reason.
 */
const hostQueues = new Map<string, Promise<void>>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Waits for this host's turn and returns once the caller may proceed. */
function takeSlot(url: string, minIntervalMs: number): Promise<void> {
  if (minIntervalMs <= 0) return Promise.resolve();
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return Promise.resolve();
  }
  const previous = hostQueues.get(host) ?? Promise.resolve();
  const next = previous.then(() => sleep(minIntervalMs));
  // The chain must never reject or the host is wedged for the session.
  hostQueues.set(
    host,
    next.catch(() => undefined)
  );
  return previous.catch(() => undefined);
}

/**
 * Retry only what retrying can fix.
 *
 * 429 and 5xx are the server saying "not now". A 404 or a 403 is a settled
 * answer, and repeating it three times just burns the rate budget that the
 * calls which CAN succeed need.
 */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status < 600);
}

/** Honours `Retry-After` when the server sends one; falls back to backoff. */
function retryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

/**
 * Exponential backoff with full jitter. Jitter matters here specifically
 * because the tile grid issues ~9 requests at once: without it, all nine would
 * back off in lockstep and hit the server again as a synchronised burst.
 */
function backoffMs(attempt: number): number {
  const ceiling = Math.min(4000, 250 * 2 ** (attempt - 1));
  return Math.random() * ceiling;
}

/** A request may be retried only if repeating it cannot change server state. */
function isIdempotent(init: RequestInit): boolean {
  const method = (init.method ?? 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD';
}

export interface FetchOptions {
  /**
   * Allow retries for a non-idempotent request. Off by default and deliberately
   * explicit: the determination handoff is a POST, and a retry of a request the
   * receiving system already accepted files the same determination twice. A
   * visible failure the inspector can retry by hand is the safer outcome.
   */
  retryNonIdempotent?: boolean;
}

export async function fetchWithTimeout(
  url: string,
  label: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
  /**
   * Method, headers and body for callers that are not doing a plain GET — the
   * outbound determination handoff POSTs through here so there is one timeout
   * and one abort story for every request the app makes.
   */
  init: RequestInit = {},
  options: FetchOptions = {}
): Promise<Response> {
  const policy = policyFor(url);
  const canRetry = isIdempotent(init) || options.retryNonIdempotent === true;
  const maxAttempts = canRetry ? policy.maxAttempts : 1;

  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await takeSlot(url, policy.minIntervalMs);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // `signal` is spread LAST: a caller that supplies its own must not be able
      // to defeat the timeout this function exists to guarantee.
      const response = await fetch(url, { ...init, signal: controller.signal });

      if (attempt < maxAttempts && isRetryableStatus(response.status)) {
        await sleep(retryAfterMs(response) ?? backoffMs(attempt));
        continue;
      }
      return response;
    } catch (err) {
      lastError = err;
      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      if (isTimeout) {
        // A timeout is the caller's ceiling, not a transient blip — retrying
        // would multiply the wait the ceiling exists to bound.
        throw new Error(
          `${label} timed out after ${Math.round(timeoutMs / 1000)}s — the service may be unavailable.`
        );
      }
      if (attempt < maxAttempts) {
        await sleep(backoffMs(attempt));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /*
   * Unreachable: the final attempt always returns its response (a retryable
   * status on the last try is handed back for the caller to interpret) or
   * throws. Kept so the function is total and cannot fall out returning
   * `undefined` if the loop above is ever edited.
   */
  if (lastError) throw lastError;
  throw new Error(`${label} failed after ${maxAttempts} attempts.`);
}
