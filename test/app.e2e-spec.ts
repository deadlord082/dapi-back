import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    process.env['JWT_SECRET'] ??= 'test-secret-with-at-least-32-characters';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/users/me (GET) rejects unauthenticated requests', () => {
    return request(app.getHttpServer()).get('/users/me').expect(401);
  });

  it('/auth/backoffice/me (GET) rejects unauthenticated requests', () => {
    return request(app.getHttpServer()).get('/auth/backoffice/me').expect(401);
  });

  it('/auth/backoffice/me (GET) accepts only backoffice tokens', async () => {
    const backofficeToken = createToken('backoffice');
    await request(app.getHttpServer())
      .get('/auth/backoffice/me')
      .set('Authorization', `Bearer ${backofficeToken}`)
      .expect(200)
      .expect({
        id: 8,
        email: 'admin@example.com',
        username: 'Admin',
      });

    const frontofficeToken = createToken('frontoffice');
    await request(app.getHttpServer())
      .get('/auth/backoffice/me')
      .set('Authorization', `Bearer ${frontofficeToken}`)
      .expect(401);
  });

  afterEach(async () => {
    await app.close();
  });
});

function createToken(audience: 'frontoffice' | 'backoffice') {
  const secret = process.env['JWT_SECRET'];
  if (!secret) {
    throw new Error('JWT_SECRET must be set for e2e token generation.');
  }

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: 8,
      id: 8,
      email: 'admin@example.com',
      username: 'Admin',
      iat: now,
      exp: now + 60,
      aud: audience,
    }),
  ).toString('base64url');
  const unsignedToken = `${header}.${payload}`;
  const signature = createHmac('sha256', secret)
    .update(unsignedToken)
    .digest('base64url');
  return `${unsignedToken}.${signature}`;
}
