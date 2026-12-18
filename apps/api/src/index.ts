import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { config } from './config.js';
import { getDb, queryAll } from './db/sqlite.js';
import { mapProductRow } from './db/repositories.js';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import identityRouter from './routes/identity.js';
import loansRouter from './routes/loans.js';
import documentsRouter from './routes/documents.js';
import auditRouter from './routes/audit.js';
import { getKycProvider, getSmsProvider, isLiveKycEnabled } from './providers/index.js';
import { blockchainClient } from './services/blockchainClient.js';
import { isFirebaseAdminConfigured } from './services/firebaseAdmin.js';
import { ipfsClient } from './services/ipfsClient.js';
import { getMlModelInfo, isMlReachable } from './services/mlClient.js';
import { piiRegexGuard } from './services/piiGuard.js';

export function createApp() {
  const app = express();
  app.use(cors({ origin: [config.webOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173'] }));
  app.use(express.json({ limit: '2mb' }));
  app.use(piiRegexGuard);

  app.get('/api/health', async (_req, res) => {
    await getDb();
    const [hardhat, ml, kubo] = await Promise.all([
      blockchainClient.isReachable(),
      isMlReachable(),
      ipfsClient.isKuboReachable(),
    ]);

    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      services: {
        sqlite: true,
        hardhat,
        ml,
        ipfsMode: kubo ? 'KUBO' : 'LOCAL_BLOCKSTORE',
      },
      providers: {
        otp: config.otpProvider,
        smsAdapter: getSmsProvider().name,
        firebaseAdmin: isFirebaseAdminConfigured(),
        kyc: config.kycProvider,
        kycAdapter: getKycProvider().name,
        liveKyc: isLiveKycEnabled(),
      },
    });
  });

  app.get('/api/ml/model-info', async (_req, res) => {
    const info = await getMlModelInfo();
    res.json(info);
  });

  app.get('/api/loan-products', async (_req, res) => {
    const db = await getDb();
    const rows = queryAll(db, 'SELECT * FROM loan_products WHERE active = 1 ORDER BY min_amount ASC');
    res.json({ products: rows.map(mapProductRow) });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/identity', identityRouter);
  app.use('/api/loans', loansRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/audit', auditRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error: 'INVALID_UPLOAD',
        message: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds 5 MB upload cap.' : err.message,
      });
      return;
    }
    if (err instanceof Error && err.message.startsWith('UNSUPPORTED_MIME_TYPE:')) {
      res.status(400).json({
        error: 'UNSUPPORTED_MIME_TYPE',
        message: err.message,
      });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({
      error: 'INTERNAL_SERVER_ERROR',
      message: err instanceof Error ? err.message : 'Unexpected server error',
    });
  });

  return app;
}

const isDirectEntry =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

if (isDirectEntry || process.env.MITRALOAN_START_SERVER === '1') {
  getDb()
    .then(() => {
      const app = createApp();
      app.listen(config.port, '127.0.0.1', () => {
        console.log(`MitraLoan API listening on http://127.0.0.1:${config.port}`);
      });
    })
    .catch((err) => {
      console.error('Failed to initialize sql.js database:', err);
      process.exit(1);
    });
}
