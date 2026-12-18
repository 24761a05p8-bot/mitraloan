import type { NextFunction, Request, Response } from 'express';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { getDb } from '../db/sqlite.js';
import { findUserById } from '../db/repositories.js';
import { verifyAuthToken, type AuthJwtClaims } from '../services/jwtService.js';

export interface AuthenticatedRequest extends Request {
  user?: DemoUser;
  authClaims?: AuthJwtClaims;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing Bearer token' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  let claims: AuthJwtClaims;
  try {
    claims = verifyAuthToken(token);
  } catch {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid or expired JWT token' });
    return;
  }

  const db = await getDb();
  const user = findUserById(db, claims.sub);
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'User not found' });
    return;
  }

  if (user.accountStatus === 'REVOKED') {
    res.status(403).json({
      error: 'ACCOUNT_REVOKED',
      message: 'This account has been deactivated by an administrator.',
    });
    return;
  }

  req.user = user;
  req.authClaims = claims;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const role = req.user?.role;
    if (!role || !roles.includes(role) || (req.authClaims && req.authClaims.role !== role)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: `Requires one of roles: ${roles.join(', ')}`,
      });
      return;
    }
    next();
  };
}
