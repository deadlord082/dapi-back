import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  let service: UsersService;

  beforeEach(async () => {
    const prisma = {
      client: {
        orm: {
          public: {
            User: {
              all: async () => [
                {
                  id: 1,
                  email: 'ada@example.com',
                  username: 'Ada',
                  passwordHash: 'secret-hash',
                },
              ],
              where: () => ({
                first: async () => ({
                  id: 1,
                  email: 'ada@example.com',
                  username: 'Ada',
                  passwordHash: 'secret-hash',
                }),
              }),
            },
          },
        },
      },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [UsersService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('does not expose password hashes in user responses', async () => {
    await expect(service.findAll()).resolves.toEqual([
      {
        id: 1,
        email: 'ada@example.com',
        username: 'Ada',
      },
    ]);
  });
});
