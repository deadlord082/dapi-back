import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { MapsService, type MapCoordinates, type RouteMode } from './maps.service.js';

function parseCoordinate(value: string | undefined, name: string, min: number, max: number): number {
  const coordinate = Number(value);
  if (value === undefined || value.trim() === '' || !Number.isFinite(coordinate) || coordinate < min || coordinate > max) {
    throw new BadRequestException(`${name} must be a number between ${min} and ${max}`);
  }
  return coordinate;
}

function parseRouteMode(value: string | undefined): RouteMode {
  if (value === undefined || value === 'driving') return 'driving';
  if (value === 'cycling' || value === 'walking') return value;
  throw new BadRequestException('mode must be driving, cycling, or walking');
}

@Controller('maps')
export class MapsController {
  constructor(private readonly mapsService: MapsService) {}

  @Get('geocode')
  geocode(@Query('q') query: string | undefined) {
    if (!query?.trim()) {
      throw new BadRequestException('q is required');
    }
    return this.mapsService.geocode(query.trim());
  }

  @Get('suggest')
  suggest(@Query('q') query: string | undefined) {
    if (!query?.trim()) {
      throw new BadRequestException('q is required');
    }
    return this.mapsService.suggest(query.trim());
  }

  @Get('route')
  route(
    @Query('startLat') startLat: string | undefined,
    @Query('startLon') startLon: string | undefined,
    @Query('endLat') endLat: string | undefined,
    @Query('endLon') endLon: string | undefined,
    @Query('mode') mode: string | undefined,
  ) {
    const start: MapCoordinates = {
      latitude: parseCoordinate(startLat, 'startLat', -90, 90),
      longitude: parseCoordinate(startLon, 'startLon', -180, 180),
    };
    const end: MapCoordinates = {
      latitude: parseCoordinate(endLat, 'endLat', -90, 90),
      longitude: parseCoordinate(endLon, 'endLon', -180, 180),
    };
    return this.mapsService.route(start, end, parseRouteMode(mode));
  }
}
