/**
 * A failed handoff to a utility system of record.
 *
 * Its own module for the same reason `imageryError.ts` is one: the registry
 * imports the send path and the send path throws this, so a shared error type
 * living in either would make the graph circular.
 *
 * Every message is written to be read by an inspector standing in front of a
 * determination that did not go through — it says what failed and what to do
 * instead. `status` and `detail` carry the receiving system's own words, which
 * is the only thing that makes a rejection diagnosable rather than mysterious.
 */
export class IntegrationError extends Error {
  readonly status: number | null;
  readonly detail: string | null;

  constructor(message: string, options: { status?: number | null; detail?: string | null } = {}) {
    super(message);
    this.name = 'IntegrationError';
    this.status = options.status ?? null;
    this.detail = options.detail ?? null;
  }
}
