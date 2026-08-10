import type { PropertyImage } from '../types/assessment';
import { fetchWithTimeout } from './http';
import { ImageryError } from './imageryError';

/**
 * Aerial imagery from Esri's keyless basemap endpoints.
 *
 * The open alternative to Google's Static Maps for the satellite pass: no API
 * key, no billing account, and `Access-Control-Allow-Origin: *`, so the browser
 * can compose a parcel-centred tile straight from the coordinates. Verified to
 * return real imagery at zoom 20 for both US and Canadian demo parcels.
 *
 * TWO ENDPOINTS, TRIED IN ORDER. Clarity carries sharper imagery but covers
 * less ground; World Imagery is the global fallback. `fetchEsriBest` chains
 * them, `fetchEsriSatellite` pins World alone. Both walk the same zoom ladder
 * and are held to the same placeholder guard.
 *
 * ATTRIBUTION IS A CONDITION OF USE, not a courtesy — see ESRI_ATTRIBUTION,
 * which the imagery card renders wherever a tile from here is shown.
 *
 * The catch, and the reason this file is longer than a fetch:
 *
 *   1. This is an XYZ TILE service, not a "centre on this coordinate" endpoint.
 *      A single tile almost never centres the parcel — the Modesto demo parcel
 *      lands at pixel 252 of 256, hard against the tile edge — so the output is
 *      composed from however many tiles the crop window actually spans.
 *   2. Beyond its native resolution Esri returns **HTTP 200, `image/jpeg`, and a
 *      grey "Map data not yet available" card**. Nothing in the response says
 *      so. That is the same failure mode as Street View's placeholder, and it
 *      is caught the same way: by looking at the pixels.
 */

/**
 * The endpoints, both keyless and both using the same row-first `/{z}/{y}/{x}`
 * path — verified against the same tile coordinates on each.
 *
 * `clarity` is a separate, higher-resolution capture programme rather than a
 * mirror: at the same z19 tile the two return visibly different imagery, and
 * Clarity's is the sharper. It is also patchier — where World Imagery serves
 * its grey placeholder, Clarity often 404s instead, which is the more honest
 * failure but still a failure.
 *
 * Clarity 301-redirects for some regions (confirmed outside the US). Browser
 * `fetch` follows redirects by default, so nothing here handles it — noted
 * because it reads like a bug the first time it appears in the network tab.
 */
interface EsriSource {
  readonly id: string;
  readonly tileUrl: string;
}

const ESRI_SOURCES: Readonly<Record<'world' | 'clarity', EsriSource>> = {
  clarity: {
    id: 'clarity',
    tileUrl: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile',
  },
  world: {
    id: 'world',
    tileUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile',
  },
};

/** One string covers both: Clarity is Esri/Maxar imagery under the same terms. */
export const ESRI_ATTRIBUTION =
  'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';

const TILE_SIZE = 256;

/** Output framing, matched to the Google provider so the two are comparable. */
const OUTPUT_SIZE = 640;

/**
 * Tried in order until one returns real imagery.
 *
 * Zoom 20 is ~0.12 m/px — a residential parcel plus its neighbours across ~76 m,
 * where a storage tank is comfortably tens of pixels across. Rural and
 * newly-imaged areas are not always captured that deep, and for those a wider,
 * REAL tile beats a sharp grey placeholder. The zoom actually used is recorded
 * in the filename so the inspector can weigh the scale they are looking at.
 */
const ZOOM_LADDER = [20, 19, 18];

/**
 * At least this share of the tiles covering the crop must load. A composite
 * stitched from two tiles and seven gaps is not evidence.
 */
const MIN_TILE_COVERAGE = 0.7;

/**
 * Placeholder detection thresholds.
 *
 * Measured, not guessed. Sampling every 7th pixel and bucketing colour to 5 bits
 * per channel, Esri's "Map data not yet available" card scores 16 buckets /
 * stddev 5.5, while real tiles from three different regions scored 368-567
 * buckets / stddev 38-53. The gap is wide enough that a strict cut is safe.
 *
 * BOTH conditions must hold before a tile is rejected. Requiring agreement is
 * what protects a genuinely flat scene — fresh snow, still water, a bare roof —
 * from being thrown away as a placeholder.
 */
const PLACEHOLDER_MAX_BUCKETS = 48;
const PLACEHOLDER_MAX_STDDEV = 12;

/** Web Mercator: fractional world-pixel position of a coordinate at a zoom. */
export function worldPixel(
  latitude: number,
  longitude: number,
  zoom: number
): { x: number; y: number } {
  const scale = TILE_SIZE * 2 ** zoom;
  const sinLat = Math.sin((latitude * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * scale,
    // Clamped because the projection is undefined at the poles, where
    // log((1+1)/(1-1)) would run off to infinity.
    y:
      (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) *
      scale,
  };
}

/** Metres per pixel at a latitude and zoom — reported so the scale is auditable. */
export function metresPerPixel(latitude: number, zoom: number): number {
  return (156543.03392 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom;
}

interface Composite {
  canvas: HTMLCanvasElement;
  loaded: number;
  total: number;
}

/** Fetches one tile. Resolves to null when it is missing rather than throwing. */
async function loadTile(
  source: EsriSource,
  zoom: number,
  x: number,
  y: number
): Promise<ImageBitmap | null> {
  // Esri orders the path row-first: /tile/{z}/{y}/{x}.
  const response = await fetchWithTimeout(
    `${source.tileUrl}/${zoom}/${y}/${x}`,
    'Aerial tile'
  ).catch(() => null);
  if (!response || !response.ok) return null;
  if (!(response.headers.get('content-type') ?? '').startsWith('image/')) return null;

  const blob = await response.blob().catch(() => null);
  if (!blob || blob.size === 0) return null;
  return await createImageBitmap(blob).catch(() => null);
}

/** Draws every tile spanned by the crop window into one parcel-centred canvas. */
async function compose(
  source: EsriSource,
  latitude: number,
  longitude: number,
  zoom: number
): Promise<Composite> {
  const centre = worldPixel(latitude, longitude, zoom);
  const left = centre.x - OUTPUT_SIZE / 2;
  const top = centre.y - OUTPUT_SIZE / 2;

  /*
   * Derive the tile range FROM the crop window rather than assuming a fixed
   * grid. A 3x3 block looks sufficient until the parcel sits near a tile edge,
   * at which point the centred crop runs past the block and the output is
   * silently short.
   */
  const firstX = Math.floor(left / TILE_SIZE);
  const lastX = Math.floor((left + OUTPUT_SIZE - 1) / TILE_SIZE);
  const firstY = Math.floor(top / TILE_SIZE);
  const lastY = Math.floor((top + OUTPUT_SIZE - 1) / TILE_SIZE);

  const wanted: { x: number; y: number }[] = [];
  for (let ty = firstY; ty <= lastY; ty++) {
    for (let tx = firstX; tx <= lastX; tx++) wanted.push({ x: tx, y: ty });
  }

  const bitmaps = await Promise.all(wanted.map((t) => loadTile(source, zoom, t.x, t.y)));

  const canvas = document.createElement('canvas');
  canvas.width = OUTPUT_SIZE;
  canvas.height = OUTPUT_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageryError('This browser cannot compose the aerial tile.');

  let loaded = 0;
  bitmaps.forEach((bitmap, i) => {
    if (!bitmap) return;
    loaded += 1;
    const tile = wanted[i];
    ctx.drawImage(bitmap, tile.x * TILE_SIZE - left, tile.y * TILE_SIZE - top);
    bitmap.close();
  });

  return { canvas, loaded, total: wanted.length };
}

/**
 * Whether a composed canvas is real imagery rather than Esri's grey card.
 *
 * Exported so the thresholds can be exercised directly against known tiles —
 * a guard nobody can test is a guard nobody should trust.
 */
export function looksLikeImagery(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const buckets = new Set<string>();
  let n = 0;
  let sum = 0;
  let sumSq = 0;

  for (let i = 0; i < data.length; i += 4 * 7) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    sum += lum;
    sumSq += lum * lum;
    n += 1;
    buckets.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
  }
  if (n === 0) return false;

  const mean = sum / n;
  const stddev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  return !(buckets.size < PLACEHOLDER_MAX_BUCKETS && stddev < PLACEHOLDER_MAX_STDDEV);
}

/** Outcome of walking one endpoint's zoom ladder. */
interface Attempt {
  image: PropertyImage | null;
  /**
   * True when a zoom was abandoned because too few tiles LOADED, as distinct
   * from loading fine and being a placeholder. It separates "the network is
   * down" from "Esri has nothing here", which are different instructions to
   * the inspector.
   */
  sparse: boolean;
}

/** Composes one endpoint at one zoom. Null unless the pixels are real. */
async function attemptOne(
  source: EsriSource,
  latitude: number,
  longitude: number,
  zoom: number
): Promise<Attempt> {
  const { canvas, loaded, total } = await compose(source, latitude, longitude, zoom);

  // Too few tiles LOADED — a transport failure, distinct from a placeholder.
  if (loaded / total < MIN_TILE_COVERAGE) return { image: null, sparse: true };
  if (!looksLikeImagery(canvas)) return { image: null, sparse: false };

  const mpp = metresPerPixel(latitude, zoom).toFixed(2);
  return {
    sparse: false,
    image: {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      sourceType: 'satellite',
      dataUrl: canvas.toDataURL('image/jpeg', 0.92),
      // Endpoint, zoom and ground sample distance all travel with the image:
      // an inspector judging "is that a tank or a shed" needs to know which
      // service produced the pixels and how big one is.
      fileName: `esri-${source.id}-aerial-${latitude.toFixed(5)},${longitude.toFixed(5)}-z${zoom}-${mpp}mpp.jpg`,
    },
  };
}

/**
 * Walks ZOOM_LADDER against a list of endpoints, RESOLUTION FIRST.
 *
 * The ordering matters and is not the obvious one. Trying each endpoint's whole
 * ladder in turn — Clarity z20→19→18, then World z20→19→18 — accepts Clarity at
 * z19 while World still had z20, which is how the chained fetch first came back
 * for one demo parcel at 0.22 m/px when the unchained one gave 0.11 m/px. It
 * traded away the exact resolution the chain was added to gain.
 *
 * So zoom is the outer loop and endpoint the inner one: every source is asked
 * for the sharpest level before any of them is asked for a coarser one. Within
 * a zoom, `sources` order is the tie-break — Clarity first, because where both
 * have a level its capture is the sharper of the two.
 */
async function attempt(
  sources: readonly EsriSource[],
  latitude: number,
  longitude: number
): Promise<Attempt> {
  /*
   * Transport health is judged PER SOURCE, and only reported as a network fault
   * when EVERY source failed to load.
   *
   * A single sticky flag across all sources was wrong, and wrong in the
   * direction that misdirects the inspector. Clarity omits its CORS header on
   * 404s, so each of its misses reaches the browser as a blocked request that
   * is indistinguishable from a dead connection. Mid-ocean coordinates — where
   * Clarity 404s and World serves an honest placeholder — therefore reported
   * "check the network connection" when the network was fine and the truthful
   * answer was that Esri has no imagery there.
   *
   * If any source pulled its tiles down, transport works.
   */
  const failedTransport = new Set<string>();

  for (const zoom of ZOOM_LADDER) {
    for (const source of sources) {
      const result = await attemptOne(source, latitude, longitude, zoom);
      if (result.image) return { image: result.image, sparse: false };
      if (result.sparse) failedTransport.add(source.id);
      else failedTransport.delete(source.id);
    }
  }

  return { image: null, sparse: failedTransport.size === sources.length };
}

function noImagery(sparse: boolean): ImageryError {
  return new ImageryError(
    sparse
      ? 'Aerial tiles for this location could not be loaded. Check the network connection, or attach a satellite image manually.'
      : 'Esri has no aerial imagery for these coordinates at any usable zoom. Attach a satellite image manually, or switch the aerial provider to Google.'
  );
}

/**
 * A parcel-centred aerial image from World Imagery alone, walking the zoom
 * ladder until the pixels are real. Throws rather than returning a placeholder
 * as evidence.
 *
 * Kept as its own entry point so `VITE_AERIAL_PROVIDER=esri` still means
 * exactly what it meant before Clarity existed — an escape hatch if the
 * chained variant ever misbehaves in the field.
 */
export async function fetchEsriSatellite(
  latitude: number,
  longitude: number
): Promise<PropertyImage> {
  const { image, sparse } = await attempt([ESRI_SOURCES.world], latitude, longitude);
  if (image) return image;
  throw noImagery(sparse);
}

/**
 * Both endpoints, sharpest level first.
 *
 * Clarity is tried ahead of World Imagery at each zoom because where both hold
 * a level, Clarity's capture is the sharper. It is also patchier, so World
 * carries the coverage — the pair answers more parcels at a better resolution
 * than either alone, and never a worse one than World by itself.
 *
 * Clarity's absence is deliberately NOT surfaced: a fallback that still
 * produced a real tile is a success, and reporting it would train inspectors to
 * ignore imagery warnings that do not matter.
 *
 * Sequential, not parallel — it keeps the request rate well clear of what these
 * endpoints throttle at, and the first hit short-circuits the rest.
 *
 * NOTE ON CONSOLE NOISE: Clarity omits `Access-Control-Allow-Origin` on its
 * 404s (it sends it on 200s), so a missing tile surfaces in the browser as a
 * blocked-by-CORS network error rather than a readable 404. `loadTile` catches
 * it and returns null, so the fallback is unaffected — but the console entries
 * are the browser's, logged before any script can intervene, and cannot be
 * suppressed from here.
 */
export async function fetchEsriBest(
  latitude: number,
  longitude: number
): Promise<PropertyImage> {
  const { image, sparse } = await attempt(
    [ESRI_SOURCES.clarity, ESRI_SOURCES.world],
    latitude,
    longitude
  );
  if (image) return image;
  throw noImagery(sparse);
}
