import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/sqlite.js';
import {
  findUserById,
  listAdminAccounts,
  mapAdminAccountRow,
  updateUserAccountStatus,
} from '../db/repositories.js';
import { queryOne } from '../db/sqlite.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();

const updateStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'REVOKED']),
});

router.get('/accounts', requireAuth, requireRole('ADMIN'), async (_req, res) => {
  const db = await getDb();
  const accounts = listAdminAccounts(db);
  res.json({ accounts });
});

router.patch(
  '/accounts/:id/status',
  requireAuth,
  requireRole('ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'INVALID_STATUS',
        message: 'Status must be ACTIVE or REVOKED.',
      });
      return;
    }

    const targetId = String(req.params.id);
    if (req.user && targetId === req.user.id && parsed.data.status === 'REVOKED') {
      res.status(400).json({
        error: 'CANNOT_REVOKE_SELF',
        message: 'You cannot deactivate your own currently signed-in admin account.',
      });
      return;
    }

    const db = await getDb();
    const existing = findUserById(db, targetId);
    if (!existing) {
      res.status(404).json({
        error: 'ACCOUNT_NOT_FOUND',
        message: 'Account not found.',
      });
      return;
    }

    const now = new Date().toISOString();
    updateUserAccountStatus(db, targetId, parsed.data.status, now);

    const updatedRow = queryOne(db, 'SELECT * FROM users WHERE id = ?', [targetId]);
    res.json({
      account: updatedRow ? mapAdminAccountRow(updatedRow) : null,
    });
  }
);

export default router;
