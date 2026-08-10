import OpenAI from 'openai';
import type { AssessmentFindings, PropertyImage } from '../types/assessment';
import {
  SATELLITE_PROMPT,
  STREET_VIEW_PROMPT,
  assertHasImages,
  userInstruction,
} from './visionPrompt';
import { mergePasses, splitBySource } from './visionMerge';
import type { PassResult, VisionGroup } from './visionMerge';

/**
 * OpenAI GPT-4o — the original vision provider, kept as a fallback.
 *
 * The prompts, schema and merge live in ./visionPrompt and ./visionMerge so
 * this and the Bedrock provider cannot drift apart. Like Bedrock, this runs
 * TWO calls per assessment — street-level imagery for meters and backflow
 * assemblies, aerial imagery for tanks and wells.
 *
 * Read the key from the environment — never inline the literal.
 *
 * A previous revision hardcoded a live `sk-proj-…` key here, which Vite baked
 * into the client bundle and which was committed to git. Anything in `.env` is
 * at least gitignored and swappable per environment.
 *
 * This does NOT make the key safe: `dangerouslyAllowBrowser` still ships it to
 * every visitor, where any DevTools user can read it out of the bundle. That is
 * acceptable only for a local, self-hosted POC demo on a spend-capped key.
 * Proxy through a backend before this build is hosted anywhere.
 */
const apiKey = import.meta.env.VITE_OPENAI_API_KEY as string | undefined;

export const OPENAI_MODEL_LABEL = 'GPT-4o vision';
export const openAiConfigured = Boolean(apiKey);

// NOTE: dangerouslyAllowBrowser ships this key to every client. Fine for a
// local POC demo; proxy through a backend before sharing this build with anyone.
/*
 * See the note in ./bedrock — the SDK owns its own transport, so the app-wide
 * 15s abort in services/http does not apply to it. Without this a hung call
 * had no ceiling at all.
 */
const VISION_TIMEOUT_MS = 90_000;

const openai = new OpenAI({
  apiKey: apiKey ?? '',
  dangerouslyAllowBrowser: true,
  timeout: VISION_TIMEOUT_MS,
  maxRetries: 2,
});

async function runPass(group: VisionGroup, images: PropertyImage[]): Promise<unknown> {
  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: group === 'satellite' ? SATELLITE_PROMPT : STREET_VIEW_PROMPT },
      {
        role: 'user',
        content: [
          {
            type: 'text' as const,
            text: userInstruction(
              group,
              images.map((i) => i.fileName)
            ),
          },
          // Label each image so the model can address it by index in `regions`.
          ...images.flatMap((img, i) => [
            { type: 'text' as const, text: `Image ${i + 1}: ${img.fileName}` },
            { type: 'image_url' as const, image_url: { url: img.dataUrl } },
          ]),
        ],
      },
    ],
    response_format: { type: 'json_object' },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) throw new Error('No content returned from OpenAI');

  try {
    return JSON.parse(content);
  } catch {
    throw new Error('Model response was not valid JSON');
  }
}

export async function analyzePropertyImages(images: PropertyImage[]): Promise<AssessmentFindings> {
  if (!apiKey) {
    throw new Error('OpenAI API key is missing. Add VITE_OPENAI_API_KEY to your .env file.');
  }
  assertHasImages(images.length);

  const { street, satellite } = splitBySource(images);

  const [streetRaw, satelliteRaw] = await Promise.all([
    street.length > 0 ? runPass('street', street) : Promise.resolve(null),
    satellite.length > 0 ? runPass('satellite', satellite) : Promise.resolve(null),
  ]);

  const passes: PassResult[] = [
    { group: 'street', images: street, raw: streetRaw },
    { group: 'satellite', images: satellite, raw: satelliteRaw },
  ];

  return mergePasses(passes);
}
