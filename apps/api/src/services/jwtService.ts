import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { DemoUser, UserRole } from '@mitraloan/shared';

export interface AuthJwtClaims {
  sub: string;
  role: UserRole;
  did: string;
  evmAddress: string;
  iss?: string;
  iat?: number;
  exp?: number;
}

const JWT_ISSUER = 'mitraloan-api';

function getJwtSecret(): string {
  return process.env.JWT_SECRET ?? 'mitraloan-finchain-forge-2k26-demo-jwt-secret';
}

export function signAuthToken(
  user: Pick<DemoUser, 'id' | 'role' | 'did' | 'evmAddress'>
): string {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      did: user.did,
      evmAddress: user.evmAddress,
    },
    getJwtSecret(),
    {
      algorithm: 'HS256',
      expiresIn: '24h',
      issuer: JWT_ISSUER,
      jwtid: crypto.randomUUID(),
    }
  );
}

export function verifyAuthToken(token: string): AuthJwtClaims {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: ['HS256'],
    issuer: JWT_ISSUER,
  });

  if (!decoded || typeof decoded === 'string' || !decoded.sub || !decoded.role) {
    throw new Error('Invalid JWT claims');
  }

  return decoded as AuthJwtClaims;
}
