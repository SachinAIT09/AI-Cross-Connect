import type { PropertyImage } from '../types/assessment';
import { fetchWithTimeout } from './http';
import { ImageryError } from './imageryError';

/**
 * Automatic imagery retrieval from Google Maps Platform.
 *
 * The client's question was whether the platform could pull Street View and
 * satellite tiles from the parcel coordinates on its own rather than asking an
 * inspector to screenshot them. It can: both Static APIs answer a plain GET
 * with `Access-Control-Allow-Origin: *`, so the browser can fetch the bytes and
 * hand them straight to the vision model.
 *
 * Two failure modes drive most of the code here, because both produce an
 * HTTP response that LOOKS like a photograph and is not one:
 *
 *   1. A rejected key returns 403 with a `text/plain` body ("The Google Maps
 *      Platform server rejected your request…"). Encoded blindly, that string
 *      becomes a `data:text/plain` URL that the provider then refuses, or worse
 *      a tile the model is asked to assess.
 *   2. Street View returns **HTTP 200 and a grey "no imagery here" placeholder**
 *      for coordinates it has never driven. Nothing in the response says so.
 *
 * Both are guarded: every response is checked for an `image/*` content type,
 * and Street View is pre-flighted through its metadata endpoint, which is free
 * and reports ZERO_RESULTS before a billable image request is made.
 */

const STREET_VIEW_IMAGE = 'https://maps.googleapis.com/maps/api/streetview';
const STREET_VIEW_METADATA = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const STATIC_MAP = 'https://maps.googleapis.com/maps/api/staticmap';

/*
 * WARNING: Vite inlines every VITE_* value into the client bundle. Restrict
 * this key by HTTP referrer and to the Street View Static + Maps Static APIs
 * only — see .env.example.
 */
const API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? '';

export const googleImageryConfigured = API_KEY.length > 0;

/**
 * 640×640 is the Static API ceiling for a standard request; `scale=2` returns
 * the same framing at 1280×1280 actual pixels for the same quota cost. Meter
 * lids and well caps are small in frame, so the extra resolution is the
 * difference between a detection and a shrug.
 */
const SIZE = '640x640';
const SCALE = '2';

/**
 * Zoom 20 puts roughly 75 m across the frame at mid-latitudes — a residential
 * parcel plus its immediate neighbours, at ~6 cm/px. Zooming out to fit an
 * acreage would cost the resolution that makes a tank distinguishable from a
 * shed roof, and the structures worth finding cluster near the dwelling.
 */
const SATELLITE_ZOOM = '20';

/** Field of view for the street-level shot. Google's default. */
const STREET_VIEW_FOV = '90';

function assertConfigured(): string {
  if (!googleImageryConfigured) {
    throw new ImageryError(
      'No Google Maps API key is configured. Set VITE_GOOGLE_MAPS_API_KEY and restart the dev server.'
    );
  }
  return API_KEY;
}

/**
 * Bearing from the camera to the property, in degrees clockwise from north.
 *
 * Google places the camera at the nearest point it has driven, which is rarely
 * facing the parcel — without a heading the shot can point at the house across
 * the road. The metadata endpoint returns the true camera position, so aiming
 * it is arithmetic rather than guesswork, and the meters this pass exists to
 * count are at the front of the RIGHT property.
 */
export function bearingBetween(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const φ1 = toRad(from.lat);
  const φ2 = toRad(to.lat);
  const Δλ = toRad(to.lng - from.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** Normalises any bearing into [0, 360). */
const compass = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * Reads a fetched response as a data URL, refusing anything that is not an image.
 *
 * This is the guard that keeps an error page out of the evidence record. The
 * Static APIs signal failure with a text body, and `FileReader` will happily
 * encode text into a `data:` URL that only fails much later — at the vision
 * call, or not at all.
 */
async function toImageDataUrl(response: Response, label: string): Promise<string> {
  const contentType = response.headers.get('content-type') ?? '';

  if (!response.ok || !contentType.startsWith('image/')) {
    // The body carries Google's own explanation; it is far more useful than the status code.
    const detail = (await response.text().catch(() => '')).trim().slice(0, 200);
    throw new ImageryError(
      detail
        ? `${label} failed (${response.status}): ${detail}`
        : `${label} failed with HTTP ${response.status}.`
    );
  }

  const blob = await response.blob();
  if (blob.size === 0) throw new ImageryError(`${label} returned an empty image.`);

  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new ImageryError(`${label} could not be decoded.`));
    reader.onerror = () => reject(new ImageryError(`${label} could not be decoded.`));
    reader.readAsDataURL(blob);
  });
}

const imageId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

interface StreetViewMetadata {
  status: string;
  location?: { lat: number; lng: number };
  date?: string;
  pano_id?: string;
}

/**
 * Street-level imagery for a parcel.
 *
 * The metadata pre-flight is not an optimisation — it is the only way to tell a
 * real panorama from Google's grey placeholder, which arrives with HTTP 200 and
 * would otherwise be attached as evidence and "analysed" for meters that no
 * camera ever saw.
 */
export async function fetchStreetView(latitude: number, longitude: number): Promise<PropertyImage> {
  const key = assertConfigured();
  const location = `${latitude},${longitude}`;

  const metaResponse = await fetchWithTimeout(
    `${STREET_VIEW_METADATA}?location=${encodeURIComponent(location)}&key=${encodeURIComponent(key)}`,
    'Street View lookup'
  );
  const meta = (await metaResponse.json().catch(() => null)) as StreetViewMetadata | null;

  if (!meta) throw new ImageryError('Street View lookup returned an unreadable response.');

  if (meta.status !== 'OK') {
    const reason: Record<string, string> = {
      ZERO_RESULTS: 'Google has no street-level panorama for this location. Attach a drive-by photograph instead.',
      NOT_FOUND: 'Google has no street-level panorama for this location. Attach a drive-by photograph instead.',
      REQUEST_DENIED:
        'Google rejected the request. Check that the key is valid and that the Street View Static API is enabled for it.',
      OVER_QUERY_LIMIT: 'The Google Maps quota for this key is exhausted.',
      INVALID_REQUEST: 'The coordinates on this parcel are not a valid location.',
    };
    throw new ImageryError(reason[meta.status] ?? `Street View lookup failed (${meta.status}).`);
  }

  // Aim the camera at the parcel. Falls back to Google's default framing if the
  // panorama's own position is missing rather than sending a bogus heading.
  const heading = meta.location
    ? compass(bearingBetween(meta.location, { lat: latitude, lng: longitude }))
    : null;

  const params = new URLSearchParams({
    size: SIZE,
    scale: SCALE,
    location,
    fov: STREET_VIEW_FOV,
    pitch: '0',
    return_error_code: 'true', // Prefer a 4xx over a silent placeholder.
    key,
  });
  if (heading !== null) params.set('heading', heading.toFixed(1));

  const response = await fetchWithTimeout(`${STREET_VIEW_IMAGE}?${params}`, 'Street View image');
  const dataUrl = await toImageDataUrl(response, 'Street View image');

  return {
    id: imageId(),
    sourceType: 'street_view',
    dataUrl,
    // The capture date is part of the audit trail: a 2019 panorama is weak
    // evidence about a meter installed last spring, and the inspector can only
    // weigh that if the filename says so.
    fileName: `street-view-${latitude.toFixed(5)},${longitude.toFixed(5)}${meta.date ? `-${meta.date}` : ''}.jpg`,
  };
}

/** Aerial tile for a parcel. */
export async function fetchSatellite(latitude: number, longitude: number): Promise<PropertyImage> {
  const key = assertConfigured();
  const center = `${latitude},${longitude}`;

  const params = new URLSearchParams({
    center,
    zoom: SATELLITE_ZOOM,
    size: SIZE,
    scale: SCALE,
    // `satellite`, not `hybrid`: road and label overlays sit on top of exactly
    // the back-yard structures this pass is looking for, and a model asked to
    // find a tank should not be reading street names off the roof.
    maptype: 'satellite',
    format: 'png',
    key,
  });

  const response = await fetchWithTimeout(`${STATIC_MAP}?${params}`, 'Satellite tile');
  const dataUrl = await toImageDataUrl(response, 'Satellite tile');

  return {
    id: imageId(),
    sourceType: 'satellite',
    dataUrl,
    fileName: `satellite-${latitude.toFixed(5)},${longitude.toFixed(5)}.png`,
  };
}
