import { Test } from '@nestjs/testing';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

describe('AuthService', () => {
  let service: AuthService;
  const originalJwtSecret = process.env['JWT_SECRET'];
  const users = new Map<
    string,
    {
      id: number;
      email: string;
      username: string;
      passwordHash: string;
    }
  >();
  const backofficeUsers = new Map<
    string,
    {
      id: number;
      email: string;
      username: string;
      passwordHash: string;
    }
  >();
  const originalSetupSecret = process.env['BACKOFFICE_SETUP_SECRET'];

  beforeEach(async () => {
    process.env['JWT_SECRET'] = 'test-secret-with-at-least-32-characters';
    process.env['BACKOFFICE_SETUP_SECRET'] =
      'test-setup-secret-with-at-least-32-characters';
    users.clear();
    backofficeUsers.clear();
    const prisma = {
      client: {
        orm: {
          public: {
            User: {
              where: ({ email }: { email: string }) => ({
                first: async () => users.get(email) ?? null,
              }),
              create: async (user: {
                email: string;
                username: string;
                passwordHash: string;
              }) => {
                const created = { id: users.size + 1, ...user };
                users.set(created.email, created);
                return created;
              },
            },
            UserBo: {
              where: ({ email }: { email: string }) => ({
                first: async () => backofficeUsers.get(email) ?? null,
              }),
              all: async () => [...backofficeUsers.values()],
              create: async (user: {
                email: string;
                username: string;
                passwordHash: string;
              }) => {
                const created = {
                  id: backofficeUsers.size + 1,
                  ...user,
                };
                backofficeUsers.set(created.email, created);
                return created;
              },
            },
          },
        },
      },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [AuthService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = moduleRef.get(AuthService);
  });

  afterEach(() => {
    if (originalJwtSecret === undefined) {
      delete process.env['JWT_SECRET'];
    } else {
      process.env['JWT_SECRET'] = originalJwtSecret;
    }
    if (originalSetupSecret === undefined) {
      delete process.env['BACKOFFICE_SETUP_SECRET'];
    } else {
      process.env['BACKOFFICE_SETUP_SECRET'] = originalSetupSecret;
    }
  });

  it('hashes registration passwords and returns a verifiable access token', async () => {
    const result = await service.register({
      username: 'Ada',
      email: 'ADA@example.com',
      password: 'correct horse battery',
    });

    expect(result.user).toEqual({
      id: 1,
      email: 'ada@example.com',
      username: 'Ada',
    });
    expect(users.get('ada@example.com')?.passwordHash).toMatch(/^scrypt\$/);
    expect(users.get('ada@example.com')?.passwordHash).not.toContain(
      'correct horse battery',
    );
    expect(service.verifyAccessToken(result.accessToken)).toEqual(result.user);
  });

  it('rejects invalid credentials and tampered access tokens', async () => {
    await service.register({
      username: 'Ada',
      email: 'ada@example.com',
      password: 'correct horse battery',
    });

    await expect(
      service.login({
        email: 'ada@example.com',
        password: 'incorrect password',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    const result = await service.login({
      email: 'ada@example.com',
      password: 'correct horse battery',
    });
    await expect(() =>
      service.verifyAccessToken(`${result.accessToken}tampered`),
    ).toThrow(UnauthorizedException);
  });

  it('creates isolated backoffice accounts with audience-restricted tokens', async () => {
    const setupResult = await service.setupBackoffice({
      setupSecret: process.env['BACKOFFICE_SETUP_SECRET'],
      username: 'Admin',
      email: 'admin@example.com',
      password: 'correct horse battery',
    });

    expect(backofficeUsers.get('admin@example.com')?.passwordHash).toMatch(
      /^scrypt\$/,
    );
    expect(users.has('admin@example.com')).toBe(false);
    expect(
      service.verifyBackofficeAccessToken(setupResult.accessToken),
    ).toEqual(setupResult.user);
    expect(() => service.verifyAccessToken(setupResult.accessToken)).toThrow(
      UnauthorizedException,
    );

    const frontofficeResult = await service.register({
      username: 'User',
      email: 'user@example.com',
      password: 'correct horse battery',
    });
    expect(() =>
      service.verifyBackofficeAccessToken(frontofficeResult.accessToken),
    ).toThrow(UnauthorizedException);

    await expect(
      service.loginBackoffice({
        email: 'admin@example.com',
        password: 'correct horse battery',
      }),
    ).resolves.toMatchObject({ user: setupResult.user });
    await expect(
      service.setupBackoffice({
        setupSecret: process.env['BACKOFFICE_SETUP_SECRET'],
        username: 'Other',
        email: 'other@example.com',
        password: 'correct horse battery',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('continues accepting unscoped legacy frontoffice tokens only', () => {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(
      JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: 8,
        id: 8,
        email: 'legacy@example.com',
        username: null,
        iat: now,
        exp: now + 60,
      }),
    ).toString('base64url');
    const unsignedToken = `${header}.${payload}`;
    const signature = createHmac(
      'sha256',
      'test-secret-with-at-least-32-characters',
    )
      .update(unsignedToken)
      .digest('base64url');
    const token = `${unsignedToken}.${signature}`;

    expect(service.verifyAccessToken(token)).toEqual({
      id: 8,
      email: 'legacy@example.com',
      username: null,
    });
    expect(() => service.verifyBackofficeAccessToken(token)).toThrow(
      UnauthorizedException,
    );
  });
});
