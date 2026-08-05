import OpenAI from 'openai';
import type { AssessmentFindings, PropertyImage } from '../types/assessment';
import { SYSTEM_PROMPT, assertHasImages, normalizeFindings, userInstruction } from './visionPrompt';

/**
 * OpenAI GPT-4o — the original vision provider, kept as a fallback.
 *
 * The prompt and the findings parse now live in ./visionPrompt so this and the
 * Bedrock provider cannot drift apart. Everything else here is unchanged.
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
const openai = new OpenAI({ apiKey: apiKey ?? '', dangerouslyAllowBrowser: true });

export async function analyzePropertyImages(images: PropertyImage[]): Promise<AssessmentFindings> {
  if (!apiKey) {
    throw new Error('OpenAI API key is missing. Add VITE_OPENAI_API_KEY to your .env file.');
  }
  assertHasImages(images.length);

  const imageBlocks = images.map((img) => ({
    type: 'image_url' as const,
    image_url: { url: img.dataUrl },
  }));

  const response = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: userInstruction(
              images.length,
              images.map((i) => i.sourceType)
            ),
          },
          ...imageBlocks,
        ],
      },
    ],
    response_format: { type: 'json_object' },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) throw new Error('No content returned from OpenAI');

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Model response was not valid JSON');
  }

  return normalizeFindings(parsed);
}
