/**
 * Shared failure type for imagery retrieval.
 *
 * It lives in its own module so the Esri and Google providers can both throw it
 * without importing each other — the seam in ./imagery imports both, and a
 * provider reaching back across it would make the graph circular.
 *
 * Every message on this type is written to be shown to an inspector, not
 * logged: it names what failed and what to do instead, because the next
 * decision is always "retry, switch provider, or upload by hand".
 */
export class ImageryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageryError';
  }
}
