import type { GeoLocation } from '../../physical-verification/interfaces/field-agent-submission.interface';

const EARTH_RADIUS_KM = 6371;
/** Ignore GPS jitter shorter than ~15 meters between consecutive points. */
const MIN_SEGMENT_KM = 0.015;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function parseCoord(value: string | number | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

/** Haversine distance between two points in kilometres. */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function validPoints(points?: GeoLocation[] | null): { lat: number; lon: number }[] {
  if (!Array.isArray(points)) return [];
  const out: { lat: number; lon: number }[] = [];
  for (const p of points) {
    const lat = parseCoord(p?.latitude);
    const lon = parseCoord(p?.longitude);
    if (lat == null || lon == null) continue;
    out.push({ lat, lon });
  }
  return out;
}

/** Sum consecutive route points into total km (rounded to 2 decimals). */
export function routeDistanceKm(points?: GeoLocation[] | null): number {
  const pts = validPoints(points);
  if (pts.length < 2) return 0;

  let pathTotal = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = haversineKm(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon);
    if (seg >= MIN_SEGMENT_KM) pathTotal += seg;
  }

  // Straight-line start→end as a floor when path under-counts (sparse pings).
  const first = pts[0];
  const last = pts[pts.length - 1];
  const straight = haversineKm(first.lat, first.lon, last.lat, last.lon);
  const total = Math.max(pathTotal, straight >= MIN_SEGMENT_KM ? straight : 0);
  return Math.round(total * 100) / 100;
}

/** Prefer stored distanceKm; otherwise compute from route points. */
export function resolveTripDistanceKm(tracking?: {
  distanceKm?: number | null;
  routeHistory?: GeoLocation[] | null;
} | null): number {
  const stored = tracking?.distanceKm != null ? Number(tracking.distanceKm) : NaN;
  if (Number.isFinite(stored) && stored > 0) {
    return Math.round(stored * 100) / 100;
  }
  return routeDistanceKm(tracking?.routeHistory);
}
