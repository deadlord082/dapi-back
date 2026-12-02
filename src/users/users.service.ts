import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    const users = await this.prisma.client.orm.public.User.all();
    return users.map(({ passwordHash: _passwordHash, ...user }) => user);
  }

  async findById(id: number) {
    const user = await this.prisma.client.orm.public.User.where({ id }).first();
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const { passwordHash: _passwordHash, ...publicUser } = user;
    return publicUser;
  }
}
