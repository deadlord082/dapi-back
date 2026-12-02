import { Module } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { RequestMethod } from '@nestjs/common';
import { BackofficeAuthController } from './backoffice-auth.controller.js';
import { BackofficeAuthMiddleware } from './backoffice-auth.middleware.js';
import { AuthController } from './auth.controller.js';
import { AuthMiddleware } from './auth.middleware.js';
import { AuthService } from './auth.service.js';

@Module({
  controllers: [AuthController, BackofficeAuthController],
  providers: [AuthService, AuthMiddleware, BackofficeAuthMiddleware],
  exports: [AuthMiddleware, AuthService],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(BackofficeAuthMiddleware)
      .forRoutes({ path: 'auth/backoffice/me', method: RequestMethod.GET });
  }
}
