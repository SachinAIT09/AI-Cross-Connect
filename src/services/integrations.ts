import type { PropertyAssessment } from '../types/assessment';
import type { PropertyRecord } from '../types/platform';
import { buildDeterminationRecord } from './determinationRecord';
import { fetchWithTimeout } from './http';
import { IntegrationError } from './integrationError';
import { evaluateReviewGate } from '../utils/reviewGate';

/**
 * Outbound handoff to a utility system of record.
 *
 * The programme requires determinations to reach CCS or KloudGin. Neither is a
 * public API with a fixed contract, so this does not pretend to speak either
 * dialect: it POSTs the determination record — byte-for-byte the same object
 * the JSON export writes — to an endpoint the operator configures, with an
 * optional auth header. Field mapping onto a specific tenant is a deployment
 * concern; transport, retry, evidence and audit are the parts that have to
 * exist in the product, and those are here.
 *
 * The registry shape mirrors ./aerialProviders exactly, including the
 * `Readonly<Record<Key, Spec>>` that turns a missing row into a compile error
 * rather than a runtime `undefined`.
 */

export type IntegrationTargetKey = 'ccs' | 'kloudgin';

export interface IntegrationTargetSpec {
  readonly key: IntegrationTargetKey;
  readonly label: string;
  /** Empty when unset, or when the configured value was rejected. */
  readonly endpoint: string;
  readonly authHeaderName: string;
  readonly authHeaderValue: string;
  readonly configured: boolean;
  /**
   * Prose for the disabled control. Names the CAPABILITY, never the
   * environment variable — an inspector reading a variable name learns nothing
   * they can act on. Variable names live in .env.example.
   */
  readonly unconfiguredReason: string;
}

/**
 * A determination is a regulatory record. It does not leave over plaintext
 * http to a remote host; localhost is allowed so the connector can be driven
 * against a local receiver during commissioning.
 */
function acceptEndpoint(raw: string, label: string): string {
  if (!raw) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    console.warn(`[cross-connect] ${label} endpoint is not a valid URL. Handoff disabled.`);
    return '';
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    console.warn(
      `[cross-connect] ${label} endpoint must use https (http is accepted only for localhost). Handoff disabled.`
    );
    return '';
  }
  return url.toString();
}

const env = (key: string): string =>
  ((import.meta.env[key] as string | undefined) ?? '').trim();

function target(
  key: IntegrationTargetKey,
  label: string,
  prefix: string
): IntegrationTargetSpec {
  const endpoint = acceptEndpoint(env(`${prefix}_ENDPOINT`), label);
  return {
    key,
    label,
    endpoint,
    authHeaderName: env(`${prefix}_AUTH_HEADER_NAME`) || 'Authorization',
    authHeaderValue: env(`${prefix}_AUTH_HEADER`),
    configured: endpoint.length > 0,
    unconfiguredReason: `${label} handoff is not enabled for this environment`,
  };
}

export const INTEGRATION_TARGETS: Readonly<Record<IntegrationTargetKey, IntegrationTargetSpec>> = {
  ccs: target('ccs', 'CCS', 'VITE_CCS'),
  kloudgin: target('kloudgin', 'KloudGin', 'VITE_KLOUDGIN'),
};

/** Stable order for rendering the handoff controls. */
export const INTEGRATION_TARGET_KEYS: readonly IntegrationTargetKey[] = ['ccs', 'kloudgin'];

export function isIntegrationTargetKey(value: string): value is IntegrationTargetKey {
  return Object.prototype.hasOwnProperty.call(INTEGRATION_TARGETS, value);
}

/** Proof that a determination was accepted, kept on the assessment. */
export interface IntegrationReceipt {
  target: IntegrationTargetKey;
  targetLabel: string;
  sentAt: string;
  httpStatus: number;
  /** The receiving system's own response, truncated. Evidence, not decoration. */
  responseSnippet: string;
  /** Identifier the receiving system echoed back, when it returned one. */
  referenceId: string | null;
}

const SNIPPET_LIMIT = 240;
const HANDOFF_TIMEOUT_MS = 20_000;

/**
 * Reads whatever identifier the receiving system returned.
 *
 * Parsed defensively: a gateway that answers with an HTML error page must not
 * surface as a raw SyntaxError from JSON.parse — the same lesson the geocoder
 * learned. No identifier is a perfectly normal answer, not a failure.
 */
function readReference(text: string): string | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return null;
    const body = parsed as Record<string, unknown>;
    for (const field of ['referenceId', 'reference', 'id']) {
      const value = body[field];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
  } catch {
    return null;
  }
  return null;
}

export async function sendDetermination(
  targetKey: IntegrationTargetKey,
  assessment: PropertyAssessment,
  property?: PropertyRecord
): Promise<IntegrationReceipt> {
  const spec = INTEGRATION_TARGETS[targetKey];

  // A send path that would POST to '' has to refuse loudly. Silently doing
  // nothing is how a determination goes unfiled while everyone believes it
  // was transmitted.
  if (!spec.configured) throw new IntegrationError(spec.unconfiguredReason);

  /*
   * Nothing unreviewed is transmitted. This previously relied on a human
   * navigating to the report page to reach the send control — a workflow
   * accident, not a gate. A determination reaching a utility's system of record
   * carries the programme's name on it and must carry a specialist's decision.
   */
  const gate = evaluateReviewGate(assessment.aiFindings, assessment.reviews);
  if (!gate.passed) throw new IntegrationError(gate.reason ?? 'This determination is not yet reviewed.');

  const body = JSON.stringify(buildDeterminationRecord(assessment, property));

  let response: Response;
  try {
    response = await fetchWithTimeout(spec.endpoint, `${spec.label} handoff`, HANDOFF_TIMEOUT_MS, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(spec.authHeaderValue ? { [spec.authHeaderName]: spec.authHeaderValue } : {}),
      },
      body,
    });
  } catch (err) {
    /*
     * `fetchWithTimeout` raises a written-for-humans timeout message, which is
     * worth surfacing. A blocked, offline or CORS-refused request raises a
     * TypeError whose message is "Failed to fetch" — the browser's words, not
     * ours, and meaningless to an inspector holding a determination that did
     * not go through. Only our own message is passed along.
     */
    const ours = err instanceof Error && !(err instanceof TypeError) && err.message;
    throw new IntegrationError(
      ours ||
        `${spec.label} could not be reached. Check the network connection and try again.`
    );
  }

  const text = (await response.text().catch(() => '')).trim();
  const responseSnippet = text.slice(0, SNIPPET_LIMIT);

  if (!response.ok) {
    throw new IntegrationError(
      `${spec.label} rejected the determination (HTTP ${response.status}).`,
      { status: response.status, detail: responseSnippet || null }
    );
  }

  return {
    target: spec.key,
    targetLabel: spec.label,
    sentAt: new Date().toISOString(),
    httpStatus: response.status,
    responseSnippet,
    referenceId: readReference(text),
  };
}
