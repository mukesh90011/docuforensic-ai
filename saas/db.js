const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.DOCUFORENSIC_DATA_DIR
  ? path.resolve(process.env.DOCUFORENSIC_DATA_DIR)
  : path.join(__dirname, '..', 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const sqlitePath = path.join(dataDir, 'docuforensic.db');
const pgSchemaPath = path.join(__dirname, '..', 'db', 'postgres-schema.sql');

let pgPool = null;
let sqliteDb = null;
let sqliteTxQueue = Promise.resolve();

function isPostgres() {
  return Boolean((process.env.DATABASE_URL || '').trim());
}

function toPgSql(sql) {
  let idx = 0;
  let inSingleQuote = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'" && sql[i - 1] !== '\\') {
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function boolParam(val) {
  return isPostgres() ? Boolean(val) : (val ? 1 : 0);
}

function getPool(poolOverride = null) {
  if (poolOverride) return poolOverride;
  if (!pgPool && isPostgres()) {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: parseInt(process.env.PG_POOL_MAX || '20', 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: process.env.PG_SSL_DISABLE === 'true'
        ? false
        : (process.env.NODE_ENV === 'production'
          ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'true' }
          : false)
    });
    pgPool.on('error', (err) => {
      console.error('PostgreSQL pool background error:', err.message);
    });
  }
  return pgPool;
}

function getSqliteDb() {
  if (!sqliteDb) {
    sqliteDb = new DatabaseSync(sqlitePath);
    sqliteDb.exec('PRAGMA journal_mode = WAL;');
    sqliteDb.exec('PRAGMA busy_timeout = 5000;');
    sqliteDb.exec('PRAGMA foreign_keys = ON;');
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        industry TEXT DEFAULT 'General',
        owner_user_id TEXT,
        status TEXT DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS saas_users (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        is_super_admin INTEGER DEFAULT 0,
        status TEXT DEFAULT 'ACTIVE',
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (org_id) REFERENCES organizations(id)
      );

      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        org_id TEXT UNIQUE NOT NULL,
        plan_code TEXT NOT NULL DEFAULT 'free',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        scan_limit INTEGER NOT NULL DEFAULT 15,
        scans_used INTEGER NOT NULL DEFAULT 0,
        razorpay_order_id TEXT,
        razorpay_payment_id TEXT,
        starts_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (org_id) REFERENCES organizations(id)
      );

      CREATE TABLE IF NOT EXISTS verifications (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        file_id TEXT,
        doc_title TEXT NOT NULL,
        doc_type TEXT NOT NULL,
        doc_number TEXT,
        holder_name TEXT,
        issue_date TEXT,
        issued_by TEXT,
        risk_score INTEGER NOT NULL DEFAULT 0,
        verdict TEXT NOT NULL,
        forensic_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (org_id) REFERENCES organizations(id),
        FOREIGN KEY (user_id) REFERENCES saas_users(id)
      );

      CREATE TABLE IF NOT EXISTS saas_files (
        file_id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        original_name TEXT NOT NULL,
        stored_rel_path TEXT NOT NULL,
        mime_type TEXT,
        size_bytes INTEGER,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (org_id) REFERENCES organizations(id)
      );

      CREATE TABLE IF NOT EXISTS payments (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        plan_code TEXT NOT NULL,
        amount_inr INTEGER NOT NULL,
        currency TEXT DEFAULT 'INR',
        razorpay_order_id TEXT NOT NULL,
        razorpay_payment_id TEXT,
        razorpay_signature TEXT,
        status TEXT NOT NULL DEFAULT 'CREATED',
        created_at TEXT NOT NULL,
        FOREIGN KEY (org_id) REFERENCES organizations(id)
      );

      CREATE TABLE IF NOT EXISTS revoked_tokens (
        token_hash TEXT PRIMARY KEY,
        revoked_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }
  return sqliteDb;
}

async function queryOne(sql, params = [], client = null, poolOverride = null) {
  if (isPostgres() || poolOverride) {
    const runner = client || getPool(poolOverride);
    const res = await runner.query(toPgSql(sql), params);
    return res.rows[0] || undefined;
  }
  return getSqliteDb().prepare(sql).get(...params);
}

async function queryAll(sql, params = [], client = null, poolOverride = null) {
  if (isPostgres() || poolOverride) {
    const runner = client || getPool(poolOverride);
    const res = await runner.query(toPgSql(sql), params);
    return res.rows || [];
  }
  return getSqliteDb().prepare(sql).all(...params);
}

async function execute(sql, params = [], client = null, poolOverride = null) {
  if (isPostgres() || poolOverride) {
    const runner = client || getPool(poolOverride);
    const res = await runner.query(toPgSql(sql), params);
    return { changes: res.rowCount || 0 };
  }
  const res = getSqliteDb().prepare(sql).run(...params);
  return { changes: res.changes || 0 };
}

async function withTransaction(fn, poolOverride = null) {
  if (isPostgres() || poolOverride) {
    const pool = getPool(poolOverride);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  // Serialize SQLite transactions across concurrent async Express requests
  const run = async () => {
    const sdb = getSqliteDb();
    sdb.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn(null);
      sdb.exec('COMMIT');
      return result;
    } catch (err) {
      try { sdb.exec('ROLLBACK'); } catch (e) {}
      throw err;
    }
  };
  const next = sqliteTxQueue.then(run, run);
  sqliteTxQueue = next.catch(() => {});
  return next;
}

async function seedPlatformOwner() {
  const ownerEmail = (process.env.OWNER_EMAIL || '').toLowerCase().trim();
  const ownerPass = process.env.OWNER_DEFAULT_PASSWORD || '';
  if (!ownerEmail || !ownerPass) return;

  const existing = await queryOne('SELECT id FROM saas_users WHERE email = ?', [ownerEmail]);
  if (!existing) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(ownerPass, salt, 64).toString('hex');
    const passwordHash = `scrypt:${salt}:${hash}`;

    const orgId = 'org_platform_master';
    const userId = 'usr_super_owner';
    const now = new Date().toISOString();
    const farFuture = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString();

    await execute(
      'INSERT INTO organizations (id, name, slug, industry, owner_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      [orgId, 'DocuForensic Master HQ', 'docuforensic-hq', 'Cybersecurity & Forensics', userId, now]
    );
    await execute(
      'INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      [userId, orgId, 'Platform Super Admin', ownerEmail, passwordHash, 'org_admin', boolParam(true), now]
    );
    await execute(
      'INSERT INTO subscriptions (id, org_id, plan_code, status, scan_limit, scans_used, starts_at, expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      ['sub_platform_master', orgId, 'premium', 'ACTIVE', 999999, 0, now, farFuture, now]
    );
  }
}

let initPromise = null;
async function initDatabase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (isPostgres()) {
      const pool = getPool();
      const schemaSql = fs.readFileSync(pgSchemaPath, 'utf8');
      await pool.query(schemaSql);
      console.log('🐘 PostgreSQL Runtime Connected & Schema Verified');
    } else {
      getSqliteDb();
    }
    await seedPlatformOwner();
  })().catch((err) => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

async function closeDatabase() {
  if (pgPool) {
    await pgPool.end().catch(() => {});
    pgPool = null;
  }
  if (sqliteDb) {
    try { sqliteDb.close(); } catch (e) {}
    sqliteDb = null;
  }
}

// Initialize local SQLite immediately if not using PG; PG initializes async on boot/first query
if (!isPostgres()) {
  getSqliteDb();
  seedPlatformOwner().catch(e => console.error('Seed error:', e.message));
}

module.exports = {
  isPostgres,
  toPgSql,
  boolParam,
  queryOne,
  queryAll,
  execute,
  withTransaction,
  initDatabase,
  closeDatabase,
  getSqliteDb,
  sqlitePath
};
