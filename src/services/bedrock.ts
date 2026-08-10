import AnthropicBedrock from '@anthropic-ai/bedrock-sdk';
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
 * Claude Sonnet 4.5 on AWS Bedrock — the vision provider.
 *
 * Uses the `AnthropicBedrock` client, which targets Bedrock's `InvokeModel`
 * endpoint on `bedrock-runtime`. That is deliberate: Sonnet 4.5 is served only
 * there. The newer Mantle endpoint (`bedrock-mantle.{region}.api.aws`, imported
 * as `AnthropicBedrockMantle`) carries Opus 4.7+, Opus 5, Sonnet 5, Haiku 4.5
 * and Fable 5 — Sonnet 4.5 is not on it, so the Mantle client cannot reach this
 * model at all.
 *
 * The two endpoints also need DIFFERENT IAM actions, which is the single most
 * confusing thing about this integration:
 *   - this endpoint  → bedrock:InvokeModel
 *   - Mantle         → bedrock-mantle:CreateInference
 * Granting the wrong one fails with a 403 whose message names the action you
 * did not grant, which reads as if no policy were attached at all.
 *
 * TWO CALLS PER ASSESSMENT — see ./visionPrompt. Street-level imagery is asked
 * about meters and backflow assemblies; aerial imagery is asked about tanks and
 * wells. They run concurrently.
 */

/**
 * Sonnet 4.5 is served through cross-region inference, not on-demand
 * throughput, so the bare model ID returns HTTP 400 ("Invocation of model ID …
 * with on-demand throughput isn't supported"). The `us.` prefix selects the US
 * inference profile, keeping utility customer imagery inside US regions.
 *
 * `global.` is the cheaper alternative — it routes across all regions for
 * availability and carries no regional premium — but gives up data residency.
 */
export const BEDROCK_MODEL_ID = 'us.anthropic.claude-sonnet-4-5-20250929-v1:0';
export const BEDROCK_MODEL_LABEL = 'Claude Sonnet 4.5 (Bedrock) vision';

const region = import.meta.env.VITE_AWS_REGION as string | undefined;
const accessKeyId = import.meta.env.VITE_AWS_ACCESS_KEY_ID as string | undefined;
const secretAccessKey = import.meta.env.VITE_AWS_SECRET_ACCESS_KEY as string | undefined;

export const bedrockConfigured = Boolean(region && accessKeyId && secretAccessKey);

/*
 * These credentials are in the client bundle.
 *
 * Vite inlines every VITE_* value at build time, so `dangerouslyAllowBrowser`
 * ships this key pair to every visitor exactly as the OpenAI key already was.
 * The difference matters: an OpenAI key buys inference on one account, whereas
 * an AWS key is account-scoped and reaches whatever else its IAM principal can.
 *
 * This is accepted only for a local, self-hosted POC demo, and only with an IAM
 * user whose entire policy is `bedrock:InvokeModel` on this one model. Rotate
 * the key before any public deploy, and move to a backend proxy or a Cognito
 * Identity Pool (short-lived, scoped credentials) before hosting.
 */
if (bedrockConfigured && import.meta.env.PROD) {
  console.warn(
    '[cross-connect] AWS credentials are embedded in this bundle and readable by anyone with DevTools. ' +
      'Use an IAM user scoped to bedrock:InvokeModel on ' +
      BEDROCK_MODEL_ID +
      ' only, and do not host this build publicly.'
  );
}

// Note the option names: the legacy client takes `awsSecretKey`, while the
// Mantle client takes `awsSecretAccessKey`. They are not interchangeable.
/*
 * A ceiling on the model call.
 *
 * Every other outbound request in the app runs under the 15s abort in
 * services/http, but the SDK owns its own transport and had no timeout set at
 * all — a hung inference left the processing screen spinning with no way out
 * but a reload. 90s rather than 15s because a two-image multimodal call at
 * 4096 max_tokens legitimately takes tens of seconds; the point is that it
 * terminates, not that it terminates quickly.
 *
 * Retries are the SDK's own, stated explicitly so the behaviour is visible
 * here rather than inherited silently. Re-running inference has no side effect
 * beyond cost — unlike the determination handoff, which must never retry.
 */
const VISION_TIMEOUT_MS = 90_000;

const client = new AnthropicBedrock({
  awsRegion: region,
  timeout: VISION_TIMEOUT_MS,
  maxRetries: 2,
  awsAccessKey: accessKeyId ?? '',
  awsSecretKey: secretAccessKey ?? '',
  dangerouslyAllowBrowser: true,
});

/** The image formats the Messages API accepts. */
const SUPPORTED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type SupportedMediaType = (typeof SUPPORTED_MEDIA_TYPES)[number];

/**
 * Splits a `data:image/png;base64,…` URL into the parts the API wants.
 *
 * The uploader stores whatever `FileReader.readAsDataURL` produced and only
 * checks for an `image/` prefix, so an unsupported format (HEIC from a phone,
 * SVG, BMP) can reach here. Rejecting it by name beats sending a block the API
 * will refuse with a less obvious message.
 */
function toImageBlock(image: PropertyImage) {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(image.dataUrl);
  if (!match) {
    throw new Error(
      `“${image.fileName}” is not a base64 image. Re-attach it as a JPEG, PNG, GIF or WebP.`
    );
  }
  const [, mediaType, data] = match;
  if (!SUPPORTED_MEDIA_TYPES.includes(mediaType as SupportedMediaType)) {
    throw new Error(
      `“${image.fileName}” is a ${mediaType} image, which the vision model does not accept. ` +
        'Convert it to JPEG, PNG, GIF or WebP and re-attach it.'
    );
  }
  return {
    type: 'image' as const,
    source: {
      type: 'base64' as const,
      media_type: mediaType as SupportedMediaType,
      data,
    },
  };
}

/**
 * `max_tokens` must cover the findings object plus a regions array per
 * category. Thinking is off on this model, so this is response text only.
 */
const MAX_TOKENS = 4096;

/** Runs one viewpoint's pass. Returns the parsed JSON, or throws. */
async function runPass(group: VisionGroup, images: PropertyImage[]): Promise<unknown> {
  const response = await client.messages.create({
    model: BEDROCK_MODEL_ID,
    max_tokens: MAX_TOKENS,
    system: group === 'satellite' ? SATELLITE_PROMPT : STREET_VIEW_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: userInstruction(
              group,
              images.map((i) => i.fileName)
            ),
          },
          /*
           * Each image is preceded by its own label so the model can address
           * a specific one in `regions`. The previous single-call version sent
           * a bare comma-joined tag list with no binding to image order, which
           * made per-image attribution impossible even in principle.
           */
          ...images.flatMap((img, i) => [
            { type: 'text' as const, text: `Image ${i + 1}: ${img.fileName}` },
            toImageBlock(img),
          ]),
        ],
      },
    ],
  });

  /*
   * Check why generation stopped before reading content.
   *
   * A safety refusal returns HTTP 200 with empty or partial content, so
   * indexing into `content` first throws an unhelpful error — and, worse, any
   * handler that treated a short response as "nothing detected" would fabricate
   * the clean result this service must never produce.
   */
  if (response.stop_reason === 'refusal') {
    throw new Error(
      'The vision model declined to analyse these images. Review the imagery and try again; ' +
        'no findings were produced.'
    );
  }
  if (response.stop_reason === 'max_tokens') {
    throw new Error(
      'The vision model response was cut off before it finished. Retry, or raise the output limit ' +
        'if this persists.'
    );
  }

  // `content` is an array of typed blocks — find the text rather than assuming
  // index 0, so an added block type in future cannot silently break parsing.
  const text = response.content.find((block) => block.type === 'text')?.text;
  if (!text) throw new Error('No content returned from the vision model.');

  /*
   * Without structured outputs the model may wrap the object in a ```json fence
   * despite the prompt saying otherwise. Strip it before parsing rather than
   * failing a response that is correct apart from its packaging.
   */
  const json = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

  try {
    return JSON.parse(json);
  } catch {
    throw new Error('Model response was not valid JSON');
  }
}

export async function analyzePropertyImages(images: PropertyImage[]): Promise<AssessmentFindings> {
  if (!bedrockConfigured) {
    throw new Error(
      'AWS Bedrock is not configured. Add VITE_AWS_REGION, VITE_AWS_ACCESS_KEY_ID and ' +
        'VITE_AWS_SECRET_ACCESS_KEY to your .env file.'
    );
  }
  assertHasImages(images.length);

  const { street, satellite } = splitBySource(images);

  /*
   * Concurrent, not sequential — the two passes are independent, and running
   * them in series would double the wait for no benefit. A pass with no
   * images is skipped entirely and its categories stay `analysed: false`.
   */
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
