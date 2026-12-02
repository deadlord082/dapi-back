import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

export type MapCoordinates = {
  latitude: number;
  longitude: number;
};

export type GeocodeResult = {
  point: MapCoordinates;
  label: string;
};

export type RouteResult = {
  coordinates: number[][];
  distance: number;
  duration: number;
};

export type RouteMode = 'driving' | 'cycling' | 'walking';

type PhotonFeature = {
  geometry: { coordinates: number[] };
  properties: {
    name?: string;
    street?: string;
    housenumber?: string;
    postcode?: string;
    city?: string;
    district?: string;
    state?: string;
    country?: string;
  };
};

type PhotonResponse = { features: PhotonFeature[] };
type OsrmRoute = {
  distance: number;
  duration: number;
  geometry: { coordinates: number[][] };
};
type OsrmResponse = { code: string; routes?: OsrmRoute[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isCoordinatePair(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    Number.isFinite(value[0]) &&
    value[0] >= -180 &&
    value[0] <= 180 &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[1]) &&
    value[1] >= -90 &&
    value[1] <= 90
  );
}

function isPhotonResponse(value: unknown): value is PhotonResponse {
  if (!isRecord(value) || !Array.isArray(value['features'])) return false;
  return value['features'].every((feature: unknown) => {
    if (!isRecord(feature) || !isRecord(feature['geometry']) || !isRecord(feature['properties'])) {
      return false;
    }
    const properties = feature['properties'];
    const optionalStringProperties = [
      'name',
      'street',
      'housenumber',
      'postcode',
      'city',
      'district',
      'state',
      'country',
    ];
    return (
      isCoordinatePair(feature['geometry']['coordinates']) &&
      optionalStringProperties.every(
        (property) => properties[property] === undefined || typeof properties[property] === 'string',
      )
    );
  });
}

function isOsrmResponse(value: unknown): value is OsrmResponse {
  if (!isRecord(value) || typeof value['code'] !== 'string') return false;
  if (value['routes'] === undefined) return true;
  if (!Array.isArray(value['routes'])) return false;
  return value['routes'].every((route: unknown) => {
    if (!isRecord(route) || !isRecord(route['geometry'])) return false;
    return (
      typeof route['distance'] === 'number' &&
      Number.isFinite(route['distance']) &&
      typeof route['duration'] === 'number' &&
      Number.isFinite(route['duration']) &&
      Array.isArray(route['geometry']['coordinates']) &&
      route['geometry']['coordinates'].every(isCoordinatePair)
    );
  });
}

@Injectable()
export class MapsService {
  private readonly photonUrl = process.env.MAP_PHOTON_URL ?? 'https://photon.komoot.io/api/';
  private readonly routingUrls: Record<RouteMode, string> = {
    driving: process.env.MAP_OSRM_URL ?? 'https://router.project-osrm.org',
    cycling: process.env.MAP_OSRM_CYCLING_URL ?? 'https://routing.openstreetmap.de/routed-bike',
    walking: process.env.MAP_OSRM_WALKING_URL ?? 'https://routing.openstreetmap.de/routed-foot',
  };

  async geocode(query: string): Promise<GeocodeResult | null> {
    const [result] = await this.suggest(query, 1);
    return result ?? null;
  }

  async suggest(query: string, limit = 5): Promise<GeocodeResult[]> {
    const url = new URL(this.photonUrl);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('lang', 'fr');

    const payload = await this.request(url, 'Photon');
    if (!isPhotonResponse(payload)) {
      throw new BadGatewayException('Photon returned an invalid response');
    }

    return payload.features.map((feature) => {
      const [longitude, latitude] = feature.geometry.coordinates;
      const street = [feature.properties.housenumber, feature.properties.street]
        .filter(Boolean)
        .join(' ');
      const labelParts = [
        feature.properties.name,
        street,
        feature.properties.postcode,
        feature.properties.city,
        feature.properties.district,
        feature.properties.state,
        feature.properties.country,
      ].filter((part): part is string => Boolean(part));

      return {
        point: { latitude, longitude },
        label: [...new Set(labelParts)].join(', ') || query,
      };
    });
  }

  async route(
    start: MapCoordinates,
    end: MapCoordinates,
    mode: RouteMode = 'driving',
  ): Promise<RouteResult | null> {
    const osrmUrl = this.routingUrls[mode].replace(/\/+$/, '');
    const url = new URL(
      `${osrmUrl}/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}`,
    );
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('steps', 'false');

    const payload = await this.request(url, 'OSRM');
    if (!isOsrmResponse(payload)) {
      throw new BadGatewayException('OSRM returned an invalid response');
    }
    if (payload.code === 'NoRoute') return null;
    if (payload.code !== 'Ok') {
      throw new BadGatewayException(`OSRM could not calculate the route: ${payload.code}`);
    }

    const route = payload.routes?.[0];
    if (!route || route.geometry.coordinates.length < 2) return null;

    return {
      coordinates: route.geometry.coordinates,
      distance: route.distance,
      duration: route.duration,
    };
  }

  private async request(url: URL, provider: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Dapi/1.0',
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new ServiceUnavailableException(`${provider} is unavailable`);
    }

    if (!response.ok) {
      throw new BadGatewayException(`${provider} returned HTTP ${response.status}`);
    }

    try {
      return await response.json();
    } catch {
      throw new BadGatewayException(`${provider} returned invalid JSON`);
    }
  }
}
