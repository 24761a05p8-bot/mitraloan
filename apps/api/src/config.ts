import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../../');

export const config = {
  port: Number(process.env.PORT ?? 4000),
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://127.0.0.1:8001',
  hardhatRpcUrl: process.env.HARDHAT_RPC_URL ?? 'http://127.0.0.1:8545',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173',
  sqliteDbPath: path.resolve(
    REPO_ROOT,
    process.env.SQLITE_DB_PATH ?? './data/mitraloan.db'
  ),
  ipfsKuboUrl: process.env.IPFS_KUBO_URL ?? 'http://127.0.0.1:5001',
  ipfsBlockstoreDir: path.resolve(
    REPO_ROOT,
    process.env.IPFS_BLOCKSTORE_DIR ?? './data/ipfs_blocks'
  ),
  ipfsTimeoutMs: Number(process.env.IPFS_TIMEOUT_MS ?? 1500),
  deploymentFilePath: path.resolve(
    REPO_ROOT,
    'packages/contracts/deployments/localhost.json'
  ),
};
