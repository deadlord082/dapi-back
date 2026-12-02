import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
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

  beforeEach(async () => {
    process.env['JWT_SECRET'] = 'test-secret-with-at-least-32-characters';
    users.clear();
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
});
