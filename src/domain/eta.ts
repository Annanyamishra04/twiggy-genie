/**
 * ETA = preparation + travel (dataset README). Assumptions, all estimates rather than measurements:
 *  - dishes are cooked in parallel, so preparation is the slowest dish; quantity does not add time
 *  - road distance = straight-line (haversine) distance x 1.3
 *  - rider speed is a flat 20 km/h; no traffic, weather or rider-assignment delay
 *  - the total is rounded up to whole minutes
 */
export const ROAD_FACTOR = 1.3;
export const RIDER_KMH = 20;

export interface Point {
  lat: number;
  lng: number;
}

export function haversineKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function etaMinutes(prepMinutes: readonly number[], from: Point, to: Point): number {
  const travel = ((haversineKm(from, to) * ROAD_FACTOR) / RIDER_KMH) * 60;
  return Math.ceil(Math.max(0, ...prepMinutes) + travel);
}
