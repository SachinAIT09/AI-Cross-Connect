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

  const results = (await res.json()) as { lat: string; lon: string; display_name: string }[];
  if (results.length === 0) {
    throw new Error(`No coordinates found for "${trimmed}".`);
  }

  const [first] = results;
  return {
    latitude: Number(first.lat),
    longitude: Number(first.lon),
    displayName: first.display_name,
  };
}
