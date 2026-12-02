import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MapsService } from './maps.service.js';

describe('MapsService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns a normalized Photon address result', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-1.558, 47.214] },
                properties: {
                  name: 'Place Royale',
                  city: 'Nantes',
                  country: 'France',
                },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    await expect(new MapsService().geocode('Place Royale, Nantes')).resolves.toEqual({
      point: { latitude: 47.214, longitude: -1.558 },
      label: 'Place Royale, Nantes, France',
    });
  });

  it('returns multiple normalized Photon suggestions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [-1.558, 47.214] },
                properties: { name: 'Place Royale', city: 'Nantes', country: 'France' },
              },
              {
                geometry: { coordinates: [-1.56, 47.216] },
                properties: { name: 'Rue Royale', city: 'Nantes', country: 'France' },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    await expect(new MapsService().suggest('Royale, Nantes')).resolves.toEqual([
      {
        point: { latitude: 47.214, longitude: -1.558 },
        label: 'Place Royale, Nantes, France',
      },
      {
        point: { latitude: 47.216, longitude: -1.56 },
        label: 'Rue Royale, Nantes, France',
      },
    ]);
  });

  it('returns an OSRM route and metrics', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            code: 'Ok',
            routes: [
              {
                distance: 1327,
                duration: 245,
                geometry: { coordinates: [[-1.5536, 47.2184], [-1.545, 47.214]] },
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );

    await expect(
      new MapsService().route(
        { latitude: 47.2184, longitude: -1.5536 },
        { latitude: 47.214, longitude: -1.545 },
      ),
    ).resolves.toEqual({
      coordinates: [[-1.5536, 47.2184], [-1.545, 47.214]],
      distance: 1327,
      duration: 245,
    });
  });

  it('uses the cycling router when requested', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [
            {
              distance: 1327,
              duration: 245,
              geometry: { coordinates: [[-1.5536, 47.2184], [-1.545, 47.214]] },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    await new MapsService().route(
      { latitude: 47.2184, longitude: -1.5536 },
      { latitude: 47.214, longitude: -1.545 },
      'cycling',
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBeInstanceOf(URL);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'routing.openstreetmap.de/routed-bike/route/v1/driving/',
    );
  });

  it('reports provider outages instead of returning empty results', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')));

    await expect(new MapsService().geocode('Nantes')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('reports malformed provider responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })));

    await expect(new MapsService().geocode('Nantes')).rejects.toBeInstanceOf(BadGatewayException);
  });
});
