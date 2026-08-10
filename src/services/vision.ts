import type { AssessmentFindings, PropertyImage } from '../types/assessment';
import * as bedrock from './bedrock';
import * as openai from './openai';

/**
 * The vision provider the app talks to.
 *
 * Everything upstream — App.tsx, the processing screen, the assessment tabs,
 * the report — imports from here and never from a provider module directly, so
 * switching providers is one `.env` value rather than a code change.
 *
 * Both providers share the prompts and the findings parse
 * (see ./visionPrompt), so a switch changes which model looked at the imagery,
 * not what a finding means.
 */

export type VisionProvider = 'bedrock' | 'openai';

const configured = (import.meta.env.VITE_AI_PROVIDER as string | undefined)?.trim().toLowerCase();

/**
 * Defaults to Bedrock — the OpenAI path is the fallback for when Bedrock model
 * access has not been granted yet, not the primary. An unrecognised value falls
 * back to Bedrock rather than failing the build, but says so: silently running
 * a different model than the operator configured is worse than a noisy default.
 */
export const VISION_PROVIDER: VisionProvider = ((): VisionProvider => {
  if (configured === 'openai') return 'openai';
  if (configured === 'bedrock' || configured === undefined || configured === '') return 'bedrock';
  console.warn(
    `[cross-connect] Unknown VITE_AI_PROVIDER “${configured}”. Falling back to Bedrock. ` +
      'Valid values are "bedrock" or "openai".'
  );
  return 'bedrock';
})();

const active = VISION_PROVIDER === 'openai' ? openai : bedrock;

/**
 * What the ANALYSIS IS CALLED, everywhere a person reads it.
 *
 * Inspectors, supervisors and the customers who receive a notice are being told
 * how their property was assessed — not which vendor's model was under
 * contract. "Claude Sonnet 4.5 (Bedrock) vision" on a determination reads as
 * an internal build note, and it dates the document the moment the engine is
 * upgraded.
 */
export const ANALYSIS_ENGINE_LABEL = 'Automated Image Analysis';

/**
 * The precise engine identity, for the AUDIT TRAIL only.
 *
 * A determination naming an engine that never ran is a defect in the
 * regulatory record, so this is not discarded — it moves to where it is
 * actually useful. It travels in the JSON and CSV exports, which is what a
 * compliance analyst opens when they need to know what produced a finding, and
 * it stays off the screens that a customer sees.
 */
export const VISION_MODEL_LABEL =
  VISION_PROVIDER === 'openai' ? openai.OPENAI_MODEL_LABEL : bedrock.BEDROCK_MODEL_LABEL;

/** Whether the active provider has the credentials it needs. */
export const visionConfigured =
  VISION_PROVIDER === 'openai' ? openai.openAiConfigured : bedrock.bedrockConfigured;

export function analyzePropertyImages(images: PropertyImage[]): Promise<AssessmentFindings> {
  return active.analyzePropertyImages(images);
}
