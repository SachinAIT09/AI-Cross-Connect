/**
 * A bounded worker pool — the one primitive the codebase was missing.
 *
 * There is already parallelism here: the two vision passes run together
 * (`bedrock.ts`, `openai.ts`) and an Esri composite fetches its tile grid as one
 * `Promise.all` (`esriImagery.ts`). What none of that does is bound how many
 * *parcels* are in flight, because until now exactly one ever was.
 *
 * WHY A CAP IS REQUIRED, AND WHY IT HAS TO LIVE HERE. `services/http.ts` already
 * spaces requests per host, so registry and tile traffic pace themselves. The
 * vision SDKs do not go through it — they hold their own transport — so nothing
 * in the app can see, let alone limit, how many model invocations are open at
 * once. N concurrent parcels means 2N concurrent multimodal calls, which is
 * exactly the shape that earns a throttling exception. `http.ts` cannot fix
 * that; a limiter around the whole per-parcel unit of work can.
 *
 * Two deliberate properties:
 *
 *   - **Settles, never rejects.** One parcel failing must not abandon the other
 *     199. Every item resolves to a `PromiseSettledResult`, and the caller
 *     decides what a failure means.
 *   - **Cancels between items, not during one.** See `Cancelled` below.
 */

/**
 * Marks an item the pool never started because the run was cancelled.
 *
 * Distinct from a genuine failure, and the distinction is the honest one: a
 * cancelled parcel was not assessed and found wanting, it was not assessed at
 * all. Reporting it as "failed" would put a parcel in the same visual bucket as
 * one whose registry lookup actually errored.
 */
export class Cancelled extends Error {
  constructor(message = 'Cancelled before this item started.') {
    super(message);
    this.name = 'Cancelled';
  }
}

export interface MapConcurrentOptions<T, R> {
  /**
   * Checked before each item is picked up. Work already running is NOT aborted:
   * the vision SDKs do not accept an external signal, so an in-flight model call
   * runs to completion and is billed either way. Stopping means stopping the
   * *queue*, and any UI built on this has to say so rather than implying a
   * hard abort.
   */
  signal?: AbortSignal;
  /** Fired as an item is picked up — for a 'running' marker in the UI. */
  onStart?: (item: T, index: number) => void;
  /** Fired the moment an item settles, so progress lands incrementally. */
  onSettled?: (item: T, index: number, result: PromiseSettledResult<R>) => void;
}

/**
 * Runs `fn` over `items` with at most `limit` in flight, preserving input order
 * in the returned array.
 *
 * Workers pull from a shared cursor rather than taking a fixed slice, so one
 * slow parcel cannot leave its worker's share of the queue stranded behind it —
 * with static partitioning a single 40-second parcel idles a whole worker's
 * backlog while others sit finished.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  options: MapConcurrentOptions<T, R> = {}
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  if (items.length === 0) return results;

  const workers = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let cursor = 0;

  const run = async (): Promise<void> => {
    for (;;) {
      /*
       * Read-and-increment with no `await` between the two statements, so this
       * is atomic on JS's single thread and two workers can never take the same
       * index. Anything more elaborate here would be cargo-culted from a
       * language that actually has threads.
       */
      const index = cursor;
      if (index >= items.length) return;
      cursor += 1;

      const item = items[index];
      let settled: PromiseSettledResult<R>;

      if (options.signal?.aborted) {
        settled = { status: 'rejected', reason: new Cancelled() };
      } else {
        options.onStart?.(item, index);
        try {
          settled = { status: 'fulfilled', value: await fn(item, index) };
        } catch (reason) {
          settled = { status: 'rejected', reason };
        }
      }

      results[index] = settled;
      options.onSettled?.(item, index, settled);
    }
  };

  await Promise.all(Array.from({ length: workers }, run));
  return results;
}
