import cors from 'cors';
import express from 'express';
import { config } from './config.js';
import { getDb, queryAll } from './db/sqlite.js';
import { mapProductRow } from './db/repositories.js';
import authRouter from './routes/auth.js';
import identityRouter from './routes/identity.js';
import loansRouter from './routes/loans.js';
import auditRouter from './routes/audit.js';
import { blockchainClient } from './services/blockchainClient.js';
import { ipfsClient } from './services/ipfsClient.js';
import { isMlReachable } from './services/mlClient.js';

export function createApp() {
  const app = express();
  app.use(cors({ origin: [config.webOrigin, 'http://localhost:5173', 'http://127.0.0.1:5173'] }));
  app.use(express.json({ limit: '2mb' }));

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
    });
  });

  app.get('/api/loan-products', async (_req, res) => {
    const db = await getDb();
    const rows = queryAll(db, 'SELECT * FROM loan_products WHERE active = 1 ORDER BY min_amount ASC');
    res.json({ products: rows.map(mapProductRow) });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/identity', identityRouter);
  app.use('/api/loans', loansRouter);
  app.use('/api/audit', auditRouter);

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
