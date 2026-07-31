export type RelevanceTier = 'on_parcel' | 'nearby' | 'distant';

const METERS_PER_FOOT = 0.3048;

export function formatDistance(meters: number): string {
  const feet = Math.round(meters / METERS_PER_FOOT);
  if (meters < 1000) {
    return `${Math.round(meters)}m (${feet.toLocaleString()} ft)`;
  }
  return `${(meters / 1000).toFixed(2)}km (${(feet / 5280).toFixed(2)} mi)`;
}

/**
 * OpenStreetMap deep link with a marker dropped on the well. Zoom 18 is roughly
 * parcel level — close enough to see which lot the well sits on. OSM (not Google)
 * to stay consistent with the Nominatim geocoder in services/geocode.ts.
 */
export function osmPointUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
}

export function classifyRelevance(meters: number): RelevanceTier {
  if (meters <= 50) return 'on_parcel';
  if (meters <= 300) return 'nearby';
  return 'distant';
}

export const RELEVANCE_LABELS: Record<RelevanceTier, string> = {
  on_parcel: 'Likely on/adjacent to this parcel',
  nearby: 'Same immediate area (a few properties over)',
  distant: 'Distant — same general area only',
};

/** Short forms for the fixed-width bar-chart label column, which can't fit the sentences above. */
export const RELEVANCE_SHORT_LABELS: Record<RelevanceTier, string> = {
  on_parcel: 'On/adjacent parcel',
  nearby: 'Same immediate area',
  distant: 'Distant only',
};

/**
 * Same green/amber/neutral semantics as before — only the classes changed, from
 * light-theme Tailwind (unreadable on the dark surface) to the shared .pill variants.
 */
export const RELEVANCE_BADGE_CLASSES: Record<RelevanceTier, string> = {
  on_parcel: 'pill low',
  nearby: 'pill mod',
  distant: 'pill neutral',
};
