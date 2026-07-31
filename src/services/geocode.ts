export interface GeocodeResult {
  latitude: number;
  longitude: number;
  displayName: string;
}

/**
 * OpenStreetMap Nominatim public search endpoint — free, no API key, but rate-limited
 * (max ~1 request/sec) and intended for light/occasional use. Fine for this POC; a
 * production deployment should run a self-hosted Nominatim instance or use a licensed
 * geocoder instead of hammering the public one.
 */
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

/**
 * Public endpoints go down and hang. Without a ceiling, a stalled request
 * leaves the caller spinning indefinitely with no way out.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(
  url: string,
  label: string,
  timeoutMs = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s — the service may be unavailable.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function geocodeAddress(address: string): Promise<GeocodeResult> {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new Error('Enter an address to look up.');
  }

  const params = new URLSearchParams({
    format: 'json',
    q: trimmed,
    limit: '1',
  });

  let res: Response;
  try {
    res = await fetchWithTimeout(`${NOMINATIM_URL}?${params.toString()}`, 'Geocoding');
  } catch (err) {
    throw new Error(
      (err as Error).message.includes('timed out')
        ? (err as Error).message
        : `Geocoding request failed (${(err as Error).message}).`
    );
  }
  if (!res.ok) {
    throw new Error(`Geocoding request failed: ${res.status}`);
  }

  /*
   * Nominatim's public endpoint rate-limits at roughly 1 req/sec and answers a
   * throttled caller with an HTML error page, not JSON. `res.json()` then
   * throws a SyntaxError from OUTSIDE the try above, which escaped this
   * function entirely and surfaced to the user as the raw text
   * "Unexpected token '<'…". Parse defensively and say something useful.
   */
  let results: unknown;
  try {
    results = await res.json();
  } catch {
    throw new Error(
      'Geocoding service returned an unreadable response. It rate-limits at about one request per second — wait a moment and try again.'
    );
  }
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error(`No coordinates found for "${trimmed}".`);
  }

  const first = results[0] as { lat?: string; lon?: string; display_name?: string };
  const latitude = Number(first?.lat);
  const longitude = Number(first?.lon);
  // A malformed entry would otherwise write NaN straight into the assessment,
  // which then reaches the registry lookup as `geometry=NaN,NaN`.
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error(`Geocoding returned an unusable coordinate for "${trimmed}".`);
  }
  return { latitude, longitude, displayName: first.display_name ?? trimmed };
}
