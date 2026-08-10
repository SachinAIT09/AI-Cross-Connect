import type {
  AssessmentFindings,
  Detection,
  ImageSourceType,
  PropertyImage,
} from '../types/assessment';
import { SOURCE_CATEGORIES, groupForSource, readDetection } from './visionPrompt';
import type { RawDetection } from './visionPrompt';

/**
 * Merging the two vision passes into one findings object.
 *
 * Each category has exactly one owning viewpoint (see SOURCE_CATEGORIES), so
 * there is nothing to reconcile — the merge is a routing step, not a vote. What
 * it does carry is the distinction the rest of the product depends on:
 *
 *   analysed: false                  no imagery of the owning kind was supplied
 *   analysed: true, detected: false  imagery was supplied and nothing was found
 *
 * Collapsing those two is how a property with no aerial tile ends up reporting
 * a confident "no tank" that nobody ever revisits.
 */

export type VisionGroup = 'street' | 'satellite';

/** One pass's images and the raw JSON the model returned for them. */
export interface PassResult {
  group: VisionGroup;
  images: PropertyImage[];
  /** Parsed JSON from the model, or null when the pass did not run. */
  raw: unknown | null;
}

const unanalysed = (): Detection => ({
  detected: false,
  confidence: 0,
  notes: '',
  analysed: false,
  source: null,
  regions: [],
});

function toDetection(raw: RawDetection, source: ImageSourceType): Detection {
  return {
    detected: raw.detected,
    confidence: raw.confidence,
    notes: raw.notes,
    analysed: true,
    source,
    regions: raw.regions,
  };
}

/**
 * The source recorded against a finding is the *group's* representative type,
 * not the individual image's — a meter found across a street-view shot and a
 * drive-by is one finding from the street-level pass.
 */
function representativeSource(group: VisionGroup, images: PropertyImage[]): ImageSourceType {
  if (group === 'satellite') return 'satellite';
  return images.some((i) => i.sourceType === 'street_view') ? 'street_view' : 'drive_by';
}

export function splitBySource(images: PropertyImage[]): Record<VisionGroup, PropertyImage[]> {
  const street: PropertyImage[] = [];
  const satellite: PropertyImage[] = [];
  for (const img of images) {
    (groupForSource(img.sourceType) === 'satellite' ? satellite : street).push(img);
  }
  return { street, satellite };
}

export function mergePasses(passes: PassResult[]): AssessmentFindings {
  const findings: AssessmentFindings = {
    tanks: unanalysed(),
    wells: unanalysed(),
    meters: { ...unanalysed(), count: 0 },
    backflowAssemblies: unanalysed(),
  };

  for (const pass of passes) {
    // A pass with no images never ran; its categories stay unanalysed.
    if (pass.raw === null || pass.images.length === 0) continue;

    const source = representativeSource(pass.group, pass.images);
    const imageIds = pass.images.map((i) => i.id);

    for (const category of SOURCE_CATEGORIES[pass.group]) {
      const raw = readDetection(pass.raw, category, imageIds);
      if (category === 'meters') {
        findings.meters = {
          ...toDetection(raw, source),
          /*
           * A detected meter with no count is one meter, not zero. The count
           * drives Rule 2 (`> 1`), so a model that reports `detected: true`
           * and omits the number must not read as "no meters present".
           */
          count: raw.detected ? Math.max(1, Math.round(raw.count)) : 0,
        };
      } else {
        findings[category] = toDetection(raw, source);
      }
    }
  }

  return findings;
}
