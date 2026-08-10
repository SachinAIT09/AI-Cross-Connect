/*
 * Distance PRESENTATION only.
 *
 * THE 50-METRE PROXY THAT USED TO LIVE HERE HAS BEEN DELETED.
 *
 * `classifyRelevance` returned a tier literally named `on_parcel` for anything
 * within 50 metres of the property's coordinate, and `RELEVANCE_LABELS` read
 * "Likely on/adjacent to this parcel" — a phrase that answers "on" and
 * "adjacent" simultaneously, when the client requirement turns entirely on
 * telling them apart. That one function gated the well risk rule, graded the
 * score 28/14/5 by distance band, captioned the registry table and phrased the
 * narrative. A well 40m away — the neighbour's, on any normal lot — scored HIGH.
 *
 * It is DELETED rather than deprecated, so it cannot be imported again. The
 * question it pretended to answer is now answered by utils/containment.ts,
 * against a real assessor parcel boundary or the registry's own parcel
 * identifier, via services/wellFusion.ts.
 *
 * What remains here presents evidence and decides nothing.
 */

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
