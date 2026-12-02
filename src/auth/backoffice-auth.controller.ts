import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from './auth.middleware.js';
import { AuthService } from './auth.service.js';

@Controller('auth/backoffice')
export class BackofficeAuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() body: unknown) {
    return this.authService.loginBackoffice(body);
  }

  @Post('setup')
  setup(@Body() body: unknown) {
    return this.authService.setupBackoffice(body);
  }

  @Get('me')
  getProfile(@Req() request: AuthenticatedRequest) {
    return request.user;
  }
}
