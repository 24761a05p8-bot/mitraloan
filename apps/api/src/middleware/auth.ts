import type { NextFunction, Request, Response } from 'express';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { getDb, queryOne } from '../db/sqlite.js';
import { mapUserRow } from '../db/repositories.js';

export interface AuthenticatedRequest extends Request {
  user?: DemoUser;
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
  const db = await getDb();
  const session = queryOne<{ user_id: string }>(
    db,
    'SELECT user_id FROM sessions WHERE token = ?',
    [token]
  );
  if (!session) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid session token' });
    return;
  }

  const userRow = queryOne(db, 'SELECT * FROM users WHERE id = ?', [session.user_id]);
  if (!userRow) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'User not found' });
    return;
  }

  req.user = mapUserRow(userRow);
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: `Requires one of roles: ${roles.join(', ')}`,
      });
      return;
    }
    next();
  };
}
