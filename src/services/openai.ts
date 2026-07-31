import OpenAI from 'openai';
import type { AssessmentFindings, PropertyImage } from '../types/assessment';
import { EMPTY_FINDINGS } from '../types/assessment';

const apiKey = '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';

// NOTE: dangerouslyAllowBrowser ships this key to every client. Fine for a
// local POC demo; proxy through a backend before sharing this build with anyone.
const openai = new OpenAI({ apiKey, dangerouslyAllowBrowser: true });

const SYSTEM_PROMPT = `You are assisting a water utility with residential cross-connection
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

function normalizeFindings(raw: unknown): AssessmentFindings {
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

export async function analyzePropertyImages(images: PropertyImage[]): Promise<AssessmentFindings> {
  if (!apiKey) {
    throw new Error('OpenAI API key is missing. Add VITE_OPENAI_API_KEY to your .env file.');
  }
  if (images.length === 0) {
    return EMPTY_FINDINGS;
  }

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
            text: `These ${images.length} image(s) show the same property, tagged as: ${images
              .map((i) => i.sourceType)
              .join(', ')}. Analyze all of them together and return one combined JSON result.`,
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
