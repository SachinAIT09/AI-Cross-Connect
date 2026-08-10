import type { PropertyImage } from '../types/assessment';
import { ESRI_ATTRIBUTION, fetchEsriBest, fetchEsriSatellite } from './esriImagery';
import { fetchSatellite as fetchGoogleSatellite, googleImageryConfigured } from './googleImagery';

/**
 * The aerial source registry.
 *
 * One row per provider, holding everything about it that varies. The previous
 * shape spread the same information across seven places that all had to agree —
 * a union, a parse branch, a hardcoded list of valid values in the warning
 * text, three separate ternaries, and a dispatch — so adding a source meant
 * editing all seven and hoping none was missed. Ternaries get no exhaustiveness
 * checking; a `Record` keyed by the union does.
 *
 * Street-level deliberately has no equivalent. It is a one-provider problem:
 * Google is the only source with the residential coverage Rule 2 needs, and
 * giving it a registry with one row would be architecture for its own sake.
 * The measured evidence for that is recorded in ./imagery.
 */

export type AerialProviderKey = 'esri' | 'esri-clarity' | 'google';

export interface AerialProviderSpec {
  /** Value accepted by VITE_AERIAL_PROVIDER. Also the registry key. */
  readonly key: AerialProviderKey;
  /** Shown in the retrieval copy and on the button title. */
  readonly label: string;
  /** Licence condition, rendered wherever a tile from this provider appears. */
  readonly attribution: string;
  /**
   * False when the provider needs credentials it has not been given.
   *
   * A plain value rather than a function: Vite inlines every VITE_* at build
   * time, so the answer is fixed at module load. Making it lazy would imply a
   * runtime check that does not exist.
   */
  readonly configured: boolean;
  /**
   * Prose for the disabled button when `configured` is false. Names the exact
   * environment variable, because the next action is always "set that and
   * restart". Unreachable for the Esri rows — they have no precondition to
   * fail, which is why aerial retrieval works without credentials.
   */
  readonly unconfiguredReason: string;
  /** Throws ImageryError on failure. Never returns a placeholder as evidence. */
  readonly fetch: (latitude: number, longitude: number) => Promise<PropertyImage>;
}

const GOOGLE_UNCONFIGURED = 'Aerial retrieval is not enabled for this environment';

/*
 * `Readonly<Record<AerialProviderKey, …>>` is deliberate: adding a member to
 * the union without adding its row here is a compile error rather than a
 * runtime `undefined`.
 */
export const AERIAL_PROVIDERS: Readonly<Record<AerialProviderKey, AerialProviderSpec>> = {
  'esri-clarity': {
    key: 'esri-clarity',
    label: 'Esri Imagery (Clarity, falling back to World)',   // opt-in; see DEFAULT_AERIAL_PROVIDER
    attribution: ESRI_ATTRIBUTION,
    configured: true,
    unconfiguredReason: '',
    fetch: fetchEsriBest,
  },
  esri: {
    key: 'esri',
    label: 'Esri World Imagery',
    attribution: ESRI_ATTRIBUTION,
    configured: true,
    unconfiguredReason: '',
    fetch: fetchEsriSatellite,
  },
  google: {
    key: 'google',
    label: 'Google Satellite',
    attribution: 'Imagery © Google',
    configured: googleImageryConfigured,
    unconfiguredReason: GOOGLE_UNCONFIGURED,
    fetch: fetchGoogleSatellite,
  },
};

/**
 * Stable order, used to build the "valid values are…" warning so that list can
 * never drift out of step with the registry it describes.
 */
export const AERIAL_PROVIDER_KEYS: readonly AerialProviderKey[] = [
  'esri',
  'esri-clarity',
  'google',
];

/**
 * Default: World Imagery alone. Keyless, so aerial retrieval works on a clean
 * checkout.
 *
 * `esri-clarity` was measured against it across the six demo parcels and is NOT
 * the default, despite being the newer and nominally better option:
 *
 *   resolution   identical on all six — 0.10 to 0.24 m/px either way. Clarity
 *                supplied the sharper CAPTURE at the same zoom on five, but no
 *                additional pixels, because it lacks a deeper zoom level
 *                wherever World already had one.
 *   time         10.9 s vs 0.8 s for the same six parcels. Every Clarity miss
 *                is a full tile grid requested and thrown away.
 *   console      80 blocked-request entries vs 0. Clarity omits its CORS header
 *                on 404s, so a missing tile surfaces as a network error the
 *                browser logs before any script can intervene.
 *
 * A default that is thirteen times slower and fills an inspector's console with
 * errors has to buy something measurable. Here it did not. It stays selectable
 * because the comparison was six parcels in two countries, not a proof — where
 * Clarity does hold a deeper zoom, the chain is the better answer.
 */
export const DEFAULT_AERIAL_PROVIDER: AerialProviderKey = 'esri';

/**
 * Preference order when nothing is configured explicitly.
 *
 * Google first because it is the source the programme specified for tank
 * detection; Esri is the floor beneath it, keeping aerial retrieval working on
 * a checkout with no credentials at all. The first CONFIGURED entry wins, so
 * adding a Maps key is all it takes to switch the assessment onto Google.
 */
export const AERIAL_PROVIDER_PREFERENCE: readonly AerialProviderKey[] = ['google', 'esri'];

/**
 * The provider used when VITE_AERIAL_PROVIDER is unset.
 *
 * A const rather than a function: Vite inlines every VITE_* at build time, so
 * `configured` is fixed at module load and a lazy check would imply a runtime
 * decision that never happens. The `??` is unreachable while Esri needs no
 * credentials, and stays as the guarantee that this can never be undefined.
 */
export const PREFERRED_AERIAL_PROVIDER: AerialProviderKey =
  AERIAL_PROVIDER_PREFERENCE.find((key) => AERIAL_PROVIDERS[key].configured) ??
  DEFAULT_AERIAL_PROVIDER;

export function isAerialProviderKey(value: string): value is AerialProviderKey {
  return Object.prototype.hasOwnProperty.call(AERIAL_PROVIDERS, value);
}
