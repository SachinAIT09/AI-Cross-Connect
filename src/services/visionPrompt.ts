import type { AssessmentFindings } from '../types/assessment';

/**
 * The vision contract, shared by every provider.
 *
 * The prompt, the output schema and the defensive parse live here — not in a
 * provider module — because the app can be pointed at either OpenAI or Bedrock
 * by a single `.env` flag. If each provider carried its own copy, the two would
 * drift and the same property would yield different findings depending on which
 * one happened to be configured. A cross-connection assessment that changes
 * because of a deployment setting is not an assessment.
 */

export const SYSTEM_PROMPT = `You are assisting a water utility with residential cross-connection
control assessments. You will be shown one or more images of a single property (satellite
view, street view, and/or drive-by photos). Identify visible evidence of:
- tanks (above-ground WATER storage tanks or cisterns — vessels that could hold non-potable
  water and be connected to the plumbing. Do NOT report propane, fuel oil, or other fuel
  tanks: they carry no cross-connection risk and are a false positive here.)
- wells (well casings, caps, well houses, or pump houses)
- water meters (meter boxes/pits; count how many distinct meters you can see. A second meter
  often indicates a dedicated irrigation service.)
- backflow prevention assemblies (visible above-ground irrigation or service backflow devices)

Many of these are physically small or hidden (underground, indoors, behind fences) and will
not be visible in any image — in that case report detected: false with a low confidence rather
than guessing. Base confidence (0 to 1) on how clearly the image supports your finding.

Return ONLY a JSON object with exactly this shape, no markdown:
{
  "tanks": { "detected": boolean, "confidence": number, "notes": string },
  "wells": { "detected": boolean, "confidence": number, "notes": string },
  "meters": { "detected": boolean, "confidence": number, "notes": string, "count": number },
  "backflowAssemblies": { "detected": boolean, "confidence": number, "notes": string }
}`;

/** The per-image framing line. Identical wording across providers, for the same reason. */
export function userInstruction(count: number, sourceTypes: string[]): string {
  return `These ${count} image(s) show the same property, tagged as: ${sourceTypes.join(
    ', '
  )}. Analyze all of them together and return one combined JSON result.`;
}

const detectionSchema = (extra?: Record<string, unknown>) => ({
  type: 'object',
  properties: {
    detected: { type: 'boolean' },
    confidence: { type: 'number' },
    notes: { type: 'string' },
    ...(extra ?? {}),
  },
  required: ['detected', 'confidence', 'notes', ...Object.keys(extra ?? {})],
  additionalProperties: false,
});

/**
 * Structured-output schema mirroring `AssessmentFindings`.
 *
 * Used by providers that can enforce a response shape rather than merely ask
 * for one. It does not replace `normalizeFindings` below: a refusal or a
 * truncated response still has to be survivable.
 */
export const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    tanks: detectionSchema(),
    wells: detectionSchema(),
    meters: detectionSchema({ count: { type: 'integer' } }),
    backflowAssemblies: detectionSchema(),
  },
  required: ['tanks', 'wells', 'meters', 'backflowAssemblies'],
  additionalProperties: false,
} as const;

/**
 * Coerces whatever the model returned into the exact findings shape.
 *
 * Every field defaults rather than throwing: a model that omits `confidence`
 * should degrade to "0 — no confidence expressed", not fail the whole run. See
 * utils/confidence.ts, which treats 0 as the floor for the same reason.
 */
export function normalizeFindings(raw: unknown): AssessmentFindings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const pick = (key: keyof AssessmentFindings) => {
    const v = (r[key] ?? {}) as Record<string, unknown>;
    return {
      detected: typeof v.detected === 'boolean' ? v.detected : false,
      confidence: typeof v.confidence === 'number' ? v.confidence : 0,
      notes: typeof v.notes === 'string' ? v.notes : '',
    };
  };
  const meters = pick('meters') as AssessmentFindings['meters'];
  const rawMeters = (r.meters ?? {}) as Record<string, unknown>;
  meters.count = typeof rawMeters.count === 'number' ? rawMeters.count : 0;

  return {
    tanks: pick('tanks'),
    wells: pick('wells'),
    meters,
    backflowAssemblies: pick('backflowAssemblies'),
  };
}

/**
 * Refuse rather than return an empty finding set.
 *
 * Returning empty findings for a run with no imagery made it look like a
 * *successful* assessment: the processing screen ticked "Running AI vision
 * model" green, the assessment was stamped with an `analysedAt`, and the review
 * screen presented four confident "not detected" findings that no model had
 * ever been asked to produce. Fabricating a negative result is the one failure
 * mode this product cannot have — a missed cross-connection is exactly what it
 * exists to catch. Provider-independent, so it lives here.
 */
export function assertHasImages(count: number): void {
  if (count === 0) {
    throw new Error('Attach at least one image before running the assessment.');
  }
}
