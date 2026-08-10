import type { DetectionRegion, FindingCategory, ImageSourceType } from '../types/assessment';

/**
 * The vision contract, shared by every provider.
 *
 * The prompts, the output schema and the defensive parse live here — not in a
 * provider module — because the app can be pointed at either OpenAI or Bedrock
 * by a single `.env` flag. If each provider carried its own copy, the two would
 * drift and the same property would yield different findings depending on which
 * one happened to be configured. A cross-connection assessment that changes
 * because of a deployment setting is not an assessment.
 *
 * TWO PASSES, NOT ONE.
 *
 * The client was explicit about where each hazard is looked for: "you need the
 * satellite view to look for tanks in the backyard and you need the street view
 * to look for multiple meters from the front". A single combined call over a
 * mixed image set cannot honour that — it returns one verdict per category with
 * no way to say which viewpoint established it, so "Street View Analysis:
 * 2 meters" was a label the pipeline could not back up.
 *
 * Each pass is therefore scoped to the categories its viewpoint can actually
 * answer, and the merge (./visionMerge) keeps the two apart.
 */

/** Which categories each viewpoint is allowed to speak to. */
export const SOURCE_CATEGORIES: Record<'street' | 'satellite', FindingCategory[]> = {
  // Meter boxes and backflow devices sit at the front of the property, at eye
  // level. Neither is resolvable from an aerial tile.
  street: ['meters', 'backflowAssemblies'],
  // Tanks and well houses sit in the back yard, hidden from the street by the
  // building but plainly visible from above.
  satellite: ['tanks', 'wells'],
};

/** Drive-by photography is the same viewpoint as street view — group it there. */
export function groupForSource(sourceType: ImageSourceType): 'street' | 'satellite' {
  return sourceType === 'satellite' ? 'satellite' : 'street';
}

const REGION_INSTRUCTION = `For every asset you report as detected, also return a "regions" array
locating it. Each region is { "box": [x0, y0, x1, y1], "label": string, "image": number } where the
box is normalised 0 to 1 against that image (origin top-left, x0<x1, y0<y1) and "image" is the
1-based index of the image the box belongs to, as labelled above. Return an empty regions array if
you cannot place the asset — a wrong box is worse than none, and these are shown to inspectors as
estimates. Never invent a region for something you did not report as detected.`;

const SHARED_CAVEAT = `Assets may be physically small, underground, indoors or behind fences and
will not be visible — in that case report detected: false with a low confidence rather than
guessing. Base confidence (0 to 1) on how clearly the imagery supports your finding. Report only on
what THESE images show; do not infer from what a property of this type usually has.`;

export const STREET_VIEW_PROMPT = `You are assisting a water utility with residential
cross-connection control assessments. You are looking at STREET-LEVEL imagery (street view or
drive-by photographs) of the FRONT of a single property. Identify visible evidence of:
- water meters (meter boxes, meter pits or meter lids, typically near the kerb, sidewalk or
  property line. COUNT how many distinct meters you can see — this is the single most important
  output of this pass. Two meters normally means a dedicated irrigation service.)
- backflow prevention assemblies (above-ground brass or bronze valve assemblies on the service
  line or on an irrigation riser)

Do NOT report tanks or wells from this imagery — those are assessed separately from aerial
imagery, and a guess from the street would contaminate that assessment.

${SHARED_CAVEAT}

${REGION_INSTRUCTION}

Return ONLY a JSON object with exactly this shape, no markdown:
{
  "meters": { "detected": boolean, "confidence": number, "notes": string, "count": number,
              "regions": [{ "box": [number,number,number,number], "label": string, "image": number }] },
  "backflowAssemblies": { "detected": boolean, "confidence": number, "notes": string,
              "regions": [{ "box": [number,number,number,number], "label": string, "image": number }] }
}`;

export const SATELLITE_PROMPT = `You are assisting a water utility with residential
cross-connection control assessments. You are looking at AERIAL / SATELLITE imagery of a single
property parcel, including the back yard. Identify visible evidence of:
- water storage tanks (above-ground WATER storage tanks or cisterns — vessels that could hold
  non-potable water and be tied into the premise plumbing. Do NOT report propane, fuel oil or
  other fuel tanks: they carry no cross-connection risk and are a false positive here. Do NOT
  report swimming pools as tanks.)
- private wells (well casings, well caps, well houses or pump houses — often a small isolated
  structure or slab away from the dwelling)

Do NOT report water meters or backflow assemblies from this imagery — they are too small to
resolve from above and are assessed separately from street-level imagery.

${SHARED_CAVEAT}

${REGION_INSTRUCTION}

Return ONLY a JSON object with exactly this shape, no markdown:
{
  "tanks": { "detected": boolean, "confidence": number, "notes": string,
             "regions": [{ "box": [number,number,number,number], "label": string, "image": number }] },
  "wells": { "detected": boolean, "confidence": number, "notes": string,
             "regions": [{ "box": [number,number,number,number], "label": string, "image": number }] }
}`;

/**
 * The framing line for one pass.
 *
 * Images are enumerated by 1-based index and filename so the model can address
 * a specific one in its `regions`. The old single-call version passed a bare
 * comma-joined list of source tags with no binding to image order, which meant
 * the model could not have attributed a finding to an image even if asked.
 */
export function userInstruction(group: 'street' | 'satellite', fileNames: string[]): string {
  const list = fileNames.map((name, i) => `Image ${i + 1}: ${name}`).join('\n');
  const label = group === 'satellite' ? 'aerial/satellite' : 'street-level';
  return `The following ${fileNames.length} ${label} image(s) all show the same property:\n${list}\n\nAnalyse them together and return one combined JSON result for the categories listed above.`;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * A single category as one pass returned it, before merging.
 * `count` is only meaningful for meters.
 */
export interface RawDetection {
  detected: boolean;
  confidence: number;
  notes: string;
  count: number;
  regions: DetectionRegion[];
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Coerces the model's regions into ones we are willing to draw.
 *
 * Discards anything that is not four finite numbers, and normalises the corner
 * order so a box given as (x1,y1)-(x0,y0) still renders. A malformed box is
 * dropped rather than clamped into existence — an overlay in the wrong place
 * is worse than no overlay, which is the whole reason the previous fake boxes
 * were removed.
 */
function normalizeRegions(raw: unknown, imageIds: string[]): DetectionRegion[] {
  if (!Array.isArray(raw)) return [];
  const out: DetectionRegion[] = [];
  for (const item of raw) {
    const r = (item ?? {}) as Record<string, unknown>;
    const box = r.box;
    if (!Array.isArray(box) || box.length !== 4) continue;
    const nums = box.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN));
    if (nums.some(Number.isNaN)) continue;

    const [a, b, c, d] = nums.map(clamp01);
    const x0 = Math.min(a, c);
    const x1 = Math.max(a, c);
    const y0 = Math.min(b, d);
    const y1 = Math.max(b, d);
    // A zero-area box points at nothing.
    if (x1 - x0 <= 0.001 || y1 - y0 <= 0.001) continue;

    // `image` is 1-based in the prompt. Out-of-range falls back to the first
    // image of the pass rather than dropping an otherwise valid region.
    const idx = typeof r.image === 'number' && Number.isFinite(r.image) ? Math.round(r.image) - 1 : 0;
    const imageId = imageIds[idx] ?? imageIds[0];
    if (!imageId) continue;

    out.push({
      box: [x0, y0, x1, y1],
      label: typeof r.label === 'string' && r.label.trim() ? r.label.trim() : 'Detected asset',
      imageId,
    });
  }
  return out;
}

/**
 * Reads one category out of a pass result. Every field defaults rather than
 * throwing: a model that omits `confidence` should degrade to "0 — no
 * confidence expressed", not fail the whole run.
 */
export function readDetection(
  raw: unknown,
  key: string,
  imageIds: string[]
): RawDetection {
  const root = (raw ?? {}) as Record<string, unknown>;
  const v = (root[key] ?? {}) as Record<string, unknown>;
  const detected = typeof v.detected === 'boolean' ? v.detected : false;
  return {
    detected,
    confidence: typeof v.confidence === 'number' ? clamp01(v.confidence) : 0,
    notes: typeof v.notes === 'string' ? v.notes : '',
    count: typeof v.count === 'number' ? v.count : 0,
    // Regions are only meaningful for something the model claims to see.
    regions: detected ? normalizeRegions(v.regions, imageIds) : [],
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
