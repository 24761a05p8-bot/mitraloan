import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { config } from '../config.js';

let sqlModulePromise: Promise<SqlJsStatic> | null = null;
let dbInstance: Database | null = null;
let activeDbPath = config.sqliteDbPath;
let lastKnownMtimeMs = 0;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  phone_number TEXT NOT NULL UNIQUE,
  kyc_status TEXT NOT NULL,
  synthetic_pan_ref TEXT,
  did TEXT NOT NULL UNIQUE,
  evm_address TEXT NOT NULL UNIQUE,
  hardhat_account_index INTEGER NOT NULL UNIQUE,
  vc_json TEXT,
  full_name TEXT,
  dob TEXT,
  email TEXT,
  address TEXT,
  masked_pan TEXT,
  pan_hash TEXT,
  username TEXT,
  password_hash TEXT,
  account_code TEXT,
  account_status TEXT NOT NULL DEFAULT 'ACTIVE',
  mobile_verified INTEGER NOT NULL DEFAULT 0,
  pan_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_codes (
  phone_number TEXT PRIMARY KEY,
  otp TEXT NOT NULL DEFAULT '',
  otp_hash TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loan_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  min_amount REAL NOT NULL,
  max_amount REAL NOT NULL,
  annual_interest_rate_bps INTEGER NOT NULL,
  min_tenure_months INTEGER NOT NULL,
  max_tenure_months INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS loans (
  id TEXT PRIMARY KEY,
  on_chain_loan_id INTEGER,
  borrower_id TEXT NOT NULL,
  borrower_did TEXT NOT NULL,
  borrower_evm_address TEXT NOT NULL,
  lender_id TEXT,
  product_id TEXT NOT NULL,
  purpose TEXT NOT NULL,
  monthly_income REAL NOT NULL,
  monthly_expenses REAL NOT NULL,
  existing_debt_obligations REAL NOT NULL,
  requested_amount REAL NOT NULL,
  tenure_months INTEGER NOT NULL,
  business_vintage_months INTEGER NOT NULL,
  avg_monthly_digital_txn_volume REAL NOT NULL,
  past_on_time_repayment_ratio REAL NOT NULL,
  status TEXT NOT NULL,
  disbursed_amount REAL NOT NULL DEFAULT 0,
  interest_amount REAL NOT NULL DEFAULT 0,
  total_due REAL NOT NULL DEFAULT 0,
  total_repaid REAL NOT NULL DEFAULT 0,
  application_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_assessments (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL UNIQUE,
  model_version TEXT NOT NULL,
  pd_score REAL NOT NULL,
  credit_score INTEGER NOT NULL,
  risk_tier TEXT NOT NULL,
  anomaly_flag INTEGER NOT NULL,
  top_drivers_json TEXT NOT NULL,
  explanation_summary TEXT NOT NULL,
  assessment_hash TEXT NOT NULL,
  assessed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL,
  uploader_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  cid TEXT NOT NULL,
  storage_backend TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  loan_id TEXT,
  actor_id TEXT NOT NULL,
  actor_address TEXT NOT NULL,
  tx_type TEXT NOT NULL,
  status TEXT NOT NULL,
  tx_hash TEXT,
  block_number INTEGER,
  amount REAL,
  error_name TEXT,
  error_reason TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  off_chain_hash TEXT NOT NULL,
  on_chain_hash TEXT,
  tx_hash TEXT,
  block_number INTEGER,
  actor_did TEXT NOT NULL,
  payload_summary TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tamper_backups (
  loan_id TEXT PRIMARY KEY,
  original_purpose TEXT NOT NULL,
  original_requested_amount REAL NOT NULL,
  tampered_at TEXT NOT NULL
);
`;

async function getSqlModule(): Promise<SqlJsStatic> {
  if (!sqlModulePromise) {
    sqlModulePromise = initSqlJs();
  }
  return sqlModulePromise;
}

function ensureSchemaMigrations(db: Database): void {
  const otpCols = queryAll<{ name: string }>(db, 'PRAGMA table_info(otp_codes)');
  const otpNames = new Set(otpCols.map((c) => String(c.name)));
  if (!otpNames.has('otp_hash')) {
    db.run("ALTER TABLE otp_codes ADD COLUMN otp_hash TEXT NOT NULL DEFAULT ''");
  }
  if (!otpNames.has('attempts')) {
    db.run('ALTER TABLE otp_codes ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0');
  }
  if (!otpNames.has('used')) {
    db.run('ALTER TABLE otp_codes ADD COLUMN used INTEGER NOT NULL DEFAULT 0');
  }

  const userCols = queryAll<{ name: string }>(db, 'PRAGMA table_info(users)');
  const userNames = new Set(userCols.map((c) => String(c.name)));
  const userMigrations: Array<[string, string]> = [
    ['full_name', 'TEXT'],
    ['dob', 'TEXT'],
    ['email', 'TEXT'],
    ['address', 'TEXT'],
    ['masked_pan', 'TEXT'],
    ['pan_hash', 'TEXT'],
    ['username', 'TEXT'],
    ['password_hash', 'TEXT'],
    ['account_code', 'TEXT'],
    ['account_status', "TEXT NOT NULL DEFAULT 'ACTIVE'"],
    ['mobile_verified', 'INTEGER NOT NULL DEFAULT 0'],
    ['pan_verified', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [col, def] of userMigrations) {
    if (!userNames.has(col)) {
      db.run(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
    }
  }

  // Idempotent unique index on non-null usernames
  db.run(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(lower(username)) WHERE username IS NOT NULL AND username != ''"
  );
}

export async function getDb(dbPath = activeDbPath): Promise<Database> {
  if (dbInstance && dbPath === activeDbPath) {
    if (fs.existsSync(activeDbPath)) {
      const diskMtime = fs.statSync(activeDbPath).mtimeMs;
      if (diskMtime > lastKnownMtimeMs + 1) {
        const SQL = await getSqlModule();
        dbInstance.close();
        dbInstance = new SQL.Database(fs.readFileSync(activeDbPath));
        dbInstance.run(SCHEMA_SQL);
        ensureSchemaMigrations(dbInstance);
        lastKnownMtimeMs = diskMtime;
      }
    }
    return dbInstance;
  }
  activeDbPath = dbPath;
  const SQL = await getSqlModule();
  fs.mkdirSync(path.dirname(activeDbPath), { recursive: true });

  if (fs.existsSync(activeDbPath)) {
    const fileBuffer = fs.readFileSync(activeDbPath);
    dbInstance = new SQL.Database(fileBuffer);
    lastKnownMtimeMs = fs.statSync(activeDbPath).mtimeMs;
  } else {
    dbInstance = new SQL.Database();
    lastKnownMtimeMs = 0;
  }

  dbInstance.run(SCHEMA_SQL);
  ensureSchemaMigrations(dbInstance);
  if (!fs.existsSync(activeDbPath)) {
    persistDb();
  }
  return dbInstance;
}

export function persistDb(): void {
  if (!dbInstance) return;
  fs.mkdirSync(path.dirname(activeDbPath), { recursive: true });
  const exported = dbInstance.export();
  fs.writeFileSync(activeDbPath, Buffer.from(exported));
  lastKnownMtimeMs = fs.statSync(activeDbPath).mtimeMs;
}

export function resetDbForTests(nextDbPath?: string): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  lastKnownMtimeMs = 0;
  if (nextDbPath) {
    activeDbPath = nextDbPath;
  }
}

export function queryAll<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: (string | number | null)[] = []
): T[] {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows: T[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as T);
  }
  stmt.free();
  return rows;
}

export function queryOne<T = Record<string, unknown>>(
  db: Database,
  sql: string,
  params: (string | number | null)[] = []
): T | null {
  const rows = queryAll<T>(db, sql, params);
  return rows[0] ?? null;
}

export function execSql(
  db: Database,
  sql: string,
  params: (string | number | null)[] = []
): void {
  const stmt = db.prepare(sql);
  stmt.run(params);
  stmt.free();
  persistDb();
}
