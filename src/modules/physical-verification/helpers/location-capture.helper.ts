import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { randomUUID } from 'crypto';
import { PHYSICAL_UPLOAD_DIR } from '../services/physical-verification.service';

export const LOCATION_CAPTURE_MIN = 5;
export const LOCATION_CAPTURE_MAX = 10;

export interface LocationCaptureImage {
  id: string;
  label: string;
  url: string;
  /** Open-in-maps / street-view link for this frame. */
  mapLink: string;
}

export interface LocationCapturePayload {
  mapUrl: string;
  latitude: string;
  longitude: string;
  capturedAt: string;
  images: LocationCaptureImage[];
}

function mapsLink(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

function streetViewLink(lat: number, lng: number, heading = 0): string {
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}&heading=${heading}&pitch=0&fov=90`;
}

async function downloadImage(url: string, destPath: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SwarajyaFinanceLocationCapture/1.0',
        Accept: 'image/*',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok || !res.body) return false;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('image') && !contentType.includes('octet-stream')) {
      return false;
    }
    const nodeStream = Readable.fromWeb(res.body as any);
    await pipeline(nodeStream, createWriteStream(destPath));
    return existsSync(destPath);
  } catch {
    return false;
  }
}

function fileViewUrl(filename: string): string {
  return `/api/physical-verifications/files/view/${filename}`;
}

function googleKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAP_API_KEY || '').trim();
}

/** Build candidate image sources (map + surrounding views). */
function buildCandidates(lat: number, lng: number): {
  label: string;
  fetchUrl: string;
  mapLink: string;
}[] {
  const key = googleKey();
  const candidates: { label: string; fetchUrl: string; mapLink: string }[] = [];

  if (key) {
    candidates.push({
      label: 'Location map overview',
      fetchUrl: `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=16&size=640x480&maptype=roadmap&markers=color:red%7C${lat},${lng}&key=${key}`,
      mapLink: mapsLink(lat, lng),
    });
    candidates.push({
      label: 'Satellite view',
      fetchUrl: `https://maps.googleapis.com/maps/api/staticmap?center=${lat},${lng}&zoom=18&size=640x480&maptype=hybrid&markers=color:red%7C${lat},${lng}&key=${key}`,
      mapLink: mapsLink(lat, lng),
    });
    const headings = [0, 45, 90, 135, 180, 225, 270, 315];
    for (const heading of headings) {
      candidates.push({
        label: `Street view ${heading}°`,
        fetchUrl: `https://maps.googleapis.com/maps/api/streetview?size=640x480&location=${lat},${lng}&heading=${heading}&pitch=0&fov=90&key=${key}`,
        mapLink: streetViewLink(lat, lng, heading),
      });
    }
  }

  // OSM static fallbacks (no API key) — different zooms around the pin.
  const zooms = [15, 16, 17, 18, 19];
  for (const zoom of zooms) {
    candidates.push({
      label: `Area map (zoom ${zoom})`,
      fetchUrl: `https://staticmap.openstreetmap.de/staticmap.php?center=${lat},${lng}&zoom=${zoom}&size=600x400&maptype=mapnik&markers=${lat},${lng},red-pushpin`,
      mapLink: mapsLink(lat, lng),
    });
  }

  // Slight offsets to capture nearby surroundings when Street View API is unavailable.
  const offsets: { label: string; dLat: number; dLng: number }[] = [
    { label: 'North of location', dLat: 0.00035, dLng: 0 },
    { label: 'East of location', dLat: 0, dLng: 0.00035 },
    { label: 'South of location', dLat: -0.00035, dLng: 0 },
    { label: 'West of location', dLat: 0, dLng: -0.00035 },
  ];
  for (const off of offsets) {
    const oLat = lat + off.dLat;
    const oLng = lng + off.dLng;
    candidates.push({
      label: off.label,
      fetchUrl: `https://staticmap.openstreetmap.de/staticmap.php?center=${oLat},${oLng}&zoom=18&size=600x400&maptype=mapnik&markers=${lat},${lng},red-pushpin`,
      mapLink: mapsLink(oLat, oLng),
    });
  }

  return candidates;
}

/**
 * Auto-capture map URL + 5–10 location images for a GPS point.
 * Prefers Google Static/Street View when GOOGLE_MAPS_API_KEY is set; otherwise OSM static maps.
 */
export async function captureLocationMedia(
  latitude: string | number,
  longitude: string | number,
  visitId: string,
): Promise<LocationCapturePayload | null> {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  if (!existsSync(PHYSICAL_UPLOAD_DIR)) {
    mkdirSync(PHYSICAL_UPLOAD_DIR, { recursive: true });
  }

  const capturedAt = new Date().toISOString();
  const mapUrl = mapsLink(lat, lng);
  const images: LocationCaptureImage[] = [];
  const candidates = buildCandidates(lat, lng);

  for (const candidate of candidates) {
    if (images.length >= LOCATION_CAPTURE_MAX) break;
    const id = randomUUID();
    const filename = `${visitId}-loc-${id}.jpg`;
    const dest = join(PHYSICAL_UPLOAD_DIR, filename);
    const ok = await downloadImage(candidate.fetchUrl, dest);
    if (!ok) continue;
    images.push({
      id,
      label: candidate.label,
      url: fileViewUrl(filename),
      mapLink: candidate.mapLink,
    });
  }

  // Ensure at least min count by adding link-only placeholders if downloads failed.
  // Prefer real images; if under min, still return what we have + synthetic map link cards
  // by generating tiny SVG fallbacks so report always has ≥5 entries when GPS exists.
  while (images.length < LOCATION_CAPTURE_MIN) {
    const idx = images.length + 1;
    const id = randomUUID();
    const filename = `${visitId}-loc-${id}.svg`;
    const dest = join(PHYSICAL_UPLOAD_DIR, filename);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">
      <rect width="100%" height="100%" fill="#eef2ff"/>
      <text x="50%" y="45%" text-anchor="middle" font-family="Arial" font-size="20" fill="#3730a3">Location capture ${idx}</text>
      <text x="50%" y="55%" text-anchor="middle" font-family="Arial" font-size="14" fill="#4338ca">${lat.toFixed(6)}, ${lng.toFixed(6)}</text>
    </svg>`;
    try {
      writeFileSync(dest, svg, 'utf8');
      images.push({
        id,
        label: `Location pin view ${idx}`,
        url: fileViewUrl(filename),
        mapLink: mapsLink(lat, lng),
      });
    } catch {
      break;
    }
  }

  if (!images.length) return null;

  return {
    mapUrl,
    latitude: String(lat),
    longitude: String(lng),
    capturedAt,
    images: images.slice(0, LOCATION_CAPTURE_MAX),
  };
}
