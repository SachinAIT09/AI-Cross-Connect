/**
 * Browser shim for Node's `assert`.
 *
 * `@anthropic-ai/bedrock-sdk/core/aws-auth` does `import assert from 'assert'`
 * and calls `assert(req.method, '…')` while signing a SigV4 request. Node's
 * `assert` has no browser equivalent, so Vite resolves it to its
 * `browser-external:assert` stub — which is an object, not a callable. The
 * request then dies at signing time with
 * "import_browser_external_assert.default is not a function", which reads like
 * a credentials problem and is not one.
 *
 * The SDK only ever uses the single-argument truthiness form, so this is the
 * whole contract. Aliased in vite.config.ts.
 */
export default function assert(value: unknown, message?: string): asserts value {
  if (!value) {
    throw new Error(message ?? 'Assertion failed');
  }
}
