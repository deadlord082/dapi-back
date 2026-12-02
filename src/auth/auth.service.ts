import 'dotenv/config';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';

const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 24;
const PASSWORD_KEY_LENGTH = 64;

export interface AuthenticatedUser {
  id: number;
  email: string;
  username: string | null;
}

interface AccessTokenPayload extends AuthenticatedUser {
  sub: number;
  iat: number;
  exp: number;
  aud?: 'frontoffice' | 'backoffice';
}

@Injectable()
export class AuthService {
  private readonly jwtSecret: string;

  constructor(private readonly prisma: PrismaService) {
    const secret = process.env['JWT_SECRET'];
    if (!secret || secret.length < 32) {
      throw new Error(
        'JWT_SECRET must be set to a random value of at least 32 characters.',
      );
    }
    this.jwtSecret = secret;
  }

  async register(input: unknown) {
    if (!isRecord(input)) {
      throw new BadRequestException('A registration payload is required.');
    }

    const email = normalizeEmail(input['email']);
    const username =
      typeof input['username'] === 'string' ? input['username'].trim() : '';
    const password = input['password'];
    validateCredentials(email, password);

    if (!username || username.length > 80) {
      throw new BadRequestException(
        'Username must contain between 1 and 80 characters.',
      );
    }

    const existing = await this.prisma.client.orm.public.User.where({
      email,
    }).first();
    if (existing) {
      throw new ConflictException('An account with this email already exists.');
    }

    const passwordHash = await hashPassword(password);
    const user = await this.prisma.client.orm.public.User.create({
      email,
      username,
      passwordHash,
    });

    return this.createAuthResponse({
      id: user.id,
      email: user.email,
      username: user.username,
    });
  }

  async login(input: unknown) {
    if (!isRecord(input)) {
      throw new BadRequestException('A login payload is required.');
    }

    const email = normalizeEmail(input['email']);
    const password = input['password'];
    validateCredentials(email, password);

    const user = await this.prisma.client.orm.public.User.where({
      email,
    }).first();
    if (
      !user?.passwordHash ||
      !(await verifyPassword(password, user.passwordHash))
    ) {
      throw new UnauthorizedException('Email or password is incorrect.');
    }

    return this.createAuthResponse({
      id: user.id,
      email: user.email,
      username: user.username,
    });
  }

  async loginBackoffice(input: unknown) {
    if (!isRecord(input)) {
      throw new BadRequestException('A login payload is required.');
    }

    const email = normalizeEmail(input['email']);
    const password = input['password'];
    validateCredentials(email, password);

    const user = await this.prisma.client.orm.public.UserBo.where({
      email,
    }).first();
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new UnauthorizedException('Email or password is incorrect.');
    }

    return this.createAuthResponse(
      {
        id: user.id,
        email: user.email,
        username: user.username,
      },
      'backoffice',
    );
  }

  async setupBackoffice(input: unknown) {
    if (!isRecord(input)) {
      throw new BadRequestException('A setup payload is required.');
    }

    const setupSecret = process.env['BACKOFFICE_SETUP_SECRET'];
    const suppliedSecret = input['setupSecret'];
    if (
      !setupSecret ||
      setupSecret.length < 32 ||
      typeof suppliedSecret !== 'string' ||
      !safeEqual(setupSecret, suppliedSecret)
    ) {
      throw new ForbiddenException('Backoffice setup is not authorized.');
    }

    if ((await this.prisma.client.orm.public.UserBo.all()).length > 0) {
      throw new ConflictException(
        'Backoffice setup has already been completed.',
      );
    }

    const email = normalizeEmail(input['email']);
    const username =
      typeof input['username'] === 'string' ? input['username'].trim() : '';
    const password = input['password'];
    validateCredentials(email, password);
    if (!username || username.length > 80) {
      throw new BadRequestException(
        'Username must contain between 1 and 80 characters.',
      );
    }

    const user = await this.prisma.client.orm.public.UserBo.create({
      email,
      username,
      passwordHash: await hashPassword(password),
    });

    return this.createAuthResponse(
      {
        id: user.id,
        email: user.email,
        username: user.username,
      },
      'backoffice',
    );
  }

  verifyAccessToken(token: string): AuthenticatedUser {
    return this.verifyToken(token, 'frontoffice');
  }

  verifyBackofficeAccessToken(token: string): AuthenticatedUser {
    return this.verifyToken(token, 'backoffice');
  }

  private verifyToken(
    token: string,
    audience: 'frontoffice' | 'backoffice',
  ): AuthenticatedUser {
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const expectedSignature = createHmac('sha256', this.jwtSecret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest();
    const actualSignature = Buffer.from(encodedSignature, 'base64url');

    if (
      actualSignature.length !== expectedSignature.length ||
      !timingSafeEqual(actualSignature, expectedSignature)
    ) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    let header: unknown;
    let payload: unknown;
    try {
      header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString());
      payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString());
    } catch {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    if (
      !isRecord(header) ||
      header['alg'] !== 'HS256' ||
      header['typ'] !== 'JWT' ||
      !isAccessTokenPayload(payload) ||
      (audience === 'frontoffice' &&
        payload.aud !== undefined &&
        payload.aud !== 'frontoffice') ||
      (audience === 'backoffice' && payload.aud !== 'backoffice') ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }

    return {
      id: payload.sub,
      email: payload.email,
      username: payload.username,
    };
  }

  private createAuthResponse(
    user: {
      id: number;
      email: string;
      username: string | null;
    },
    audience: 'frontoffice' | 'backoffice' = 'frontoffice',
  ) {
    const now = Math.floor(Date.now() / 1000);
    const payload: AccessTokenPayload = {
      sub: user.id,
      id: user.id,
      email: user.email,
      username: user.username,
      iat: now,
      exp: now + ACCESS_TOKEN_TTL_SECONDS,
      aud: audience,
    };
    const header = encodeBase64Url({ alg: 'HS256', typ: 'JWT' });
    const body = encodeBase64Url(payload);
    const unsignedToken = `${header}.${body}`;
    const signature = createHmac('sha256', this.jwtSecret)
      .update(unsignedToken)
      .digest('base64url');

    return {
      accessToken: `${unsignedToken}.${signature}`,
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
      },
    };
  }
}

function safeEqual(expected: string, actual: string) {
  const expectedHash = createHash('sha256').update(expected).digest();
  const actualHash = createHash('sha256').update(actual).digest();
  return timingSafeEqual(expectedHash, actualHash);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeEmail(value: unknown) {
  if (typeof value !== 'string') {
    throw new BadRequestException('A valid email and password are required.');
  }
  const email = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('A valid email and password are required.');
  }
  return email;
}

function validateCredentials(
  email: string,
  password: unknown,
): asserts password is string {
  if (
    !email ||
    typeof password !== 'string' ||
    password.length < 8 ||
    password.length > 128
  ) {
    throw new BadRequestException(
      'Password must contain between 8 and 128 characters.',
    );
  }
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = await deriveKey(password, salt);
  return `scrypt$${salt}$${derivedKey.toString('hex')}`;
}

async function verifyPassword(password: string, storedHash: string) {
  const [algorithm, salt, encodedKey] = storedHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !encodedKey) {
    return false;
  }

  const expectedKey = Buffer.from(encodedKey, 'hex');
  if (expectedKey.length !== PASSWORD_KEY_LENGTH) {
    return false;
  }

  const actualKey = await deriveKey(password, salt);
  return timingSafeEqual(actualKey, expectedKey);
}

function deriveKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, PASSWORD_KEY_LENGTH, (error, derivedKey) => {
      if (error) {
        reject(error);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

function encodeBase64Url(value: object) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function isAccessTokenPayload(value: unknown): value is AccessTokenPayload {
  return (
    isRecord(value) &&
    typeof value['sub'] === 'number' &&
    Number.isInteger(value['sub']) &&
    typeof value['id'] === 'number' &&
    value['sub'] === value['id'] &&
    typeof value['email'] === 'string' &&
    (typeof value['username'] === 'string' || value['username'] === null) &&
    typeof value['iat'] === 'number' &&
    typeof value['exp'] === 'number' &&
    (value['aud'] === undefined ||
      value['aud'] === 'frontoffice' ||
      value['aud'] === 'backoffice')
  );
}
