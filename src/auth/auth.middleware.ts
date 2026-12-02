import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import type { AuthenticatedUser } from './auth.service.js';

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}

@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(private readonly authService: AuthService) {}

  use(request: Request, _response: Response, next: NextFunction) {
    const authorization = request.headers.authorization;
    const match = authorization?.match(/^Bearer ([^\s]+)$/);
    if (!match) {
      throw new UnauthorizedException(
        'A valid Bearer access token is required.',
      );
    }

    (request as AuthenticatedRequest).user = this.authService.verifyAccessToken(
      match[1],
    );
    next();
  }
}
