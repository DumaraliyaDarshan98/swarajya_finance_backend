import { Injectable, Logger } from '@nestjs/common';

export interface GeocodeResult {
  lat: number;
  lng: number;
  displayName?: string;
  source: string;
}

export interface RouteResult {
  distanceKm: number;
  /** Null when no routing service answered (straight-line distance only). */
  durationMinutes: number | null;
  source: 'GOOGLE' | 'OSRM' | 'STRAIGHT_LINE';
}

/** Rough city centroids used when remote geocoders fail. */
const CITY_CENTROIDS: Record<string, { lat: number; lng: number }> = {
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  pune: { lat: 18.5204, lng: 73.8567 },
  surat: { lat: 21.1702, lng: 72.8311 },
  vadodara: { lat: 22.3072, lng: 73.1812 },
  anand: { lat: 22.5645, lng: 72.9289 },
  nadiad: { lat: 22.6939, lng: 72.8616 },
  rajkot: { lat: 22.3039, lng: 70.8022 },
  delhi: { lat: 28.6139, lng: 77.209 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  indore: { lat: 22.7196, lng: 75.8577 },
  nagpur: { lat: 21.1458, lng: 79.0882 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
};

@Injectable()
export class GeoService {
  private readonly logger = new Logger(GeoService.name);
  private readonly cache = new Map<string, GeocodeResult | null>();
  private readonly routeCache = new Map<string, { value: RouteResult; expires: number }>();

  async geocode(query: string): Promise<GeocodeResult | null> {
    const cleaned = query?.trim();
    if (!cleaned) return null;

    const cacheKey = cleaned.toLowerCase();
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey) ?? null;
    }

    // Try progressively simpler queries so messy addresses still resolve.
    const candidates = this.buildQueryCandidates(cleaned);
    for (const candidate of candidates) {
      const nominatim = await this.geocodeNominatim(candidate);
      if (nominatim) {
        this.cache.set(cacheKey, nominatim);
        return nominatim;
      }
    }

    const cityFallback = this.cityCentroidFallback(cleaned);
    if (cityFallback) {
      this.cache.set(cacheKey, cityFallback);
      return cityFallback;
    }

    this.cache.set(cacheKey, null);
    return null;
  }

  /**
   * Full-address lookup only. Never falls back to pincode / city centroids, so the result can be
   * used for distance decisions such as 500 m address grouping. Returns null when unsure.
   */
  async geocodePrecise(query: string, timeoutMs = 6000): Promise<GeocodeResult | null> {
    const cleaned = query?.trim();
    if (!cleaned) return null;
    const cacheKey = `precise:${cleaned.toLowerCase()}`;
    if (this.cache.has(cacheKey)) return this.cache.get(cacheKey) ?? null;
    const result = await this.geocodeNominatim(`${cleaned}, India`, timeoutMs);
    this.cache.set(cacheKey, result);
    return result;
  }

  /**
   * Road distance and travel time. Google Distance Matrix (live traffic) when GOOGLE_MAPS_API_KEY
   * is set, else OSRM. If no router answers, only the straight-line distance is returned and
   * durationMinutes stays null, so callers never show an invented ETA.
   */
  async route(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ): Promise<RouteResult> {
    const key = [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(4)).join(',');
    const cached = this.routeCache.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;

    const googleKey = (process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAP_API_KEY || '').trim();
    let value: RouteResult | null = null;
    if (googleKey) value = await this.routeGoogle(from, to, googleKey);
    if (!value) value = await this.routeOsrm(from, to);
    if (!value) {
      value = {
        distanceKm: Math.round(this.straightLineKm(from, to) * 10) / 10,
        durationMinutes: null,
        source: 'STRAIGHT_LINE',
      };
    }
    this.routeCache.set(key, { value, expires: Date.now() + 5 * 60 * 1000 });
    return value;
  }

  private async routeGoogle(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
    apiKey: string,
  ): Promise<RouteResult | null> {
    try {
      const url =
        `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${from.lat},${from.lng}` +
        `&destinations=${to.lat},${to.lng}&mode=driving&departure_time=now&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        rows?: { elements?: { status: string; distance?: { value: number }; duration?: { value: number }; duration_in_traffic?: { value: number } }[] }[];
      };
      const el = body.rows?.[0]?.elements?.[0];
      if (!el || el.status !== 'OK' || !el.distance || !el.duration) return null;
      const seconds = el.duration_in_traffic?.value ?? el.duration.value;
      return {
        distanceKm: Math.round(el.distance.value / 100) / 10,
        durationMinutes: Math.max(1, Math.round(seconds / 60)),
        source: 'GOOGLE',
      };
    } catch {
      return null;
    }
  }

  private async routeOsrm(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number },
  ): Promise<RouteResult | null> {
    try {
      const base = (process.env.OSRM_BASE_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
      const url = `${base}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(6000),
        headers: { 'User-Agent': 'SwarajyaFinance/1.0 (verification-routing)' },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { code?: string; routes?: { distance: number; duration: number }[] };
      const r = body.routes?.[0];
      if (body.code !== 'Ok' || !r) return null;
      return {
        distanceKm: Math.round(r.distance / 100) / 10,
        durationMinutes: Math.max(1, Math.round(r.duration / 60)),
        source: 'OSRM',
      };
    } catch {
      return null;
    }
  }

  private straightLineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const h =
      Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  private buildQueryCandidates(query: string): string[] {
    const parts = query
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const pincode = parts.find((p) => /^\d{6}$/.test(p));
    const city = parts.find((p) => /ahmedabad|mumbai|pune|surat|anand|delhi|bengaluru|bangalore|hyderabad|chennai|kolkata|jaipur|vadodara|rajkot|nadiad/i.test(p));
    const state = parts.find((p) => /gujarat|maharashtra|karnataka|delhi|rajasthan|tamil|telangana|west bengal/i.test(p));

    const candidates: string[] = [`${query}, India`];
    if (pincode) candidates.push(`${pincode}, India`);
    if (city && state) candidates.push(`${city}, ${state}, India`);
    if (city) candidates.push(`${city}, India`);
    if (pincode && state) candidates.push(`${pincode}, ${state}, India`);

    return [...new Set(candidates)];
  }

  private async geocodeNominatim(query: string, timeoutMs = 10000): Promise<GeocodeResult | null> {
    try {
      const url =
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'application/json',
          'User-Agent': 'SwarajyaFinance/1.0 (physical-verification-distance)',
        },
      });
      if (!res.ok) {
        this.logger.warn(`Nominatim HTTP ${res.status} for "${query}"`);
        return null;
      }
      const data = (await res.json()) as Array<{ lat: string; lon: string; display_name?: string }>;
      if (!data?.length) return null;

      const lat = Number(data[0].lat);
      const lng = Number(data[0].lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      // Nominatim usage policy: max ~1 req/sec
      await new Promise((r) => setTimeout(r, 200));

      return {
        lat,
        lng,
        displayName: data[0].display_name,
        source: 'nominatim',
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'geocode failed';
      this.logger.warn(`Nominatim error for "${query}": ${message}`);
      return null;
    }
  }

  private cityCentroidFallback(query: string): GeocodeResult | null {
    const lower = query.toLowerCase();
    for (const [city, coords] of Object.entries(CITY_CENTROIDS)) {
      if (lower.includes(city)) {
        return { ...coords, displayName: city, source: 'city-centroid' };
      }
    }
    return null;
  }
}
