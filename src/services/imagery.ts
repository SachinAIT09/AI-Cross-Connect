import type { PropertyImage } from '../types/assessment';
import type { AerialProviderKey } from './aerialProviders';
import {
  AERIAL_PROVIDERS,
  AERIAL_PROVIDER_KEYS,
  PREFERRED_AERIAL_PROVIDER,
  isAerialProviderKey,
} from './aerialProviders';
import { fetchStreetView, googleImageryConfigured } from './googleImagery';
import { ImageryError } from './imageryError';

/**
 * The imagery seam.
 *
 * Everything upstream — the property overview, and anything that later drives
 * retrieval from the pipeline — imports from here and never from a provider
 * module, so which service supplied a tile is a configuration question rather
 * than a code change.
 *
 * The two passes have genuinely different answers, which is why this is a seam
 * and not a single switch.
 *
 * AERIAL — solved, and keyless. Esri's basemap endpoints need no API key and no
 * billing account, so the satellite half of the product works on a clean
 * checkout. The default is World Imagery alone; a second endpoint (Clarity) is
 * built and selectable but not default, for reasons measured in
 * ./aerialProviders. See ./esriImagery for the zoom ladder and the placeholder
 * guard that keeps Esri's grey "Map data not yet available" card out of the
 * evidence record.
 *
 * STREET — Google, and only Google. The open options were measured against the
 * six demo parcels rather than assumed:
 *
 *   KartaView   no token, CORS, real geotagged JPEGs — but present on only 2 of
 *               6 parcels, and the frames are handheld shots pointing ALONG the
 *               street. Rule 2 counts meters at a specific frontage, which is
 *               why fetchStreetView aims the camera (googleImagery:bearing
 *               Between); a fixed JPEG cannot be re-aimed. Attaching one as
 *               `street_view` would route it into the meter pass, where the
 *               model returns a low-confidence guess rather than silence — and
 *               a guess flips `meters.analysed` true on imagery that never
 *               showed a meter. Rejected on that alone.
 *   Mapillary   requires an OAuth token, so it forfeits the keyless property
 *               that makes the aerial half work. Coverage unmeasured; revisit
 *               only with numbers.
 *   OSM tiles   a rendered map, not photography. Not an imagery source.
 *
 * When street-level imagery is unavailable, nothing here fabricates a result —
 * `meters.analysed` stays false and the property lands in REQUIRES REVIEW,
 * which is the honest answer and one the product already produces well.
 */

export type ImageryKind = 'street_view' | 'satellite';

/** Retained name for the registry key, so existing imports keep working. */
export type AerialProvider = AerialProviderKey;

const configured = (import.meta.env.VITE_AERIAL_PROVIDER as string | undefined)
  ?.trim()
  .toLowerCase();

/**
 * An unrecognised value falls back rather than failing the build, but says so:
 * silently sourcing evidence from a different provider than the operator
 * configured is worse than a noisy default. The list of valid values is built
 * from the registry so it cannot go stale.
 */
export const AERIAL_PROVIDER: AerialProviderKey = ((): AerialProviderKey => {
  // Unset resolves by preference — Google when a Maps key is present, Esri
  // otherwise. An EXPLICIT value always wins, including an explicit provider
  // with no credentials: the operator's stated intent is not silently
  // overridden, the button simply stays disabled with its reason.
  if (configured === undefined || configured === '') return PREFERRED_AERIAL_PROVIDER;
  if (isAerialProviderKey(configured)) return configured;
  console.warn(
    `[cross-connect] Unknown VITE_AERIAL_PROVIDER “${configured}”. ` +
      `Falling back to ${PREFERRED_AERIAL_PROVIDER}. ` +
      `Valid values are "${AERIAL_PROVIDER_KEYS.join('", "')}".`
  );
  return PREFERRED_AERIAL_PROVIDER;
})();

const activeAerial = AERIAL_PROVIDERS[AERIAL_PROVIDER];

export const AERIAL_PROVIDER_LABEL = activeAerial.label;

/**
 * Attribution required by the active aerial provider's terms of use. Rendered
 * wherever retrieved imagery is shown — it is a licence condition, not a credit.
 */
export const AERIAL_ATTRIBUTION = activeAerial.attribution;

export const aerialConfigured = activeAerial.configured;
export const streetViewConfigured = googleImageryConfigured;

/**
 * Why a kind cannot be retrieved right now, or null when it can.
 *
 * Returned as prose because it is shown on the button that is disabled — a
 * control that refuses to act without saying why is the thing this replaced.
 *
 * The wording names the CAPABILITY, not the environment variable. An inspector
 * reading "set VITE_GOOGLE_MAPS_API_KEY" on a disabled button learns nothing
 * they can act on and everything about our build system. The variable names
 * live in .env.example, where the person who can actually set them is looking.
 */
export function retrievalBlockedReason(kind: ImageryKind, hasCoords: boolean): string | null {
  if (!hasCoords) return 'Set a latitude and longitude for this parcel first';
  if (kind === 'street_view' && !streetViewConfigured) {
    return 'Street View retrieval is not enabled for this environment';
  }
  if (kind === 'satellite' && !activeAerial.configured) {
    return activeAerial.unconfiguredReason;
  }
  return null;
}

export function fetchImagery(
  kind: ImageryKind,
  latitude: number,
  longitude: number
): Promise<PropertyImage> {
  if (kind === 'street_view') return fetchStreetView(latitude, longitude);
  return activeAerial.fetch(latitude, longitude);
}

export { ImageryError };
