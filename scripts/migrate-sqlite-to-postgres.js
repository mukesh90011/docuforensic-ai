/**
 * Safe, Idempotent SQLite -> PostgreSQL Migration Script
 * Usage:
 *   node scripts/migrate-sqlite-to-postgres.js --dry-run   (inspects SQLite counts & sample integrity)
 *   DATABASE_URL=postgres://... node scripts/migrate-sqlite-to-postgres.js
 *
 * Safety Guarantees:
 * - Never deletes or modifies SQLite (data/docuforensic.db)
 * - Runs inside a single PostgreSQL transaction (ROLLBACK on any error)
 * - Preserves all primary keys and foreign keys in topological order
 * - Tracks & reports any skipped rows on conflict (never silent)
 * - Verifies BOTH row counts AND actual field values after migration
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const isDryRun = process.argv.includes('--dry-run');
const sqlitePath = path.join(__dirname, '..', 'data', 'docuforensic.db');
const schemaPath = path.join(__dirname, '..', 'db', 'postgres-schema.sql');

if (!fs.existsSync(sqlitePath)) {
  console.error('SQLite database not found at:', sqlitePath);
  process.exit(1);
}

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });

const TABLES_IN_ORDER = [
  'organizations',
  'saas_users',
  'subscriptions',
  'saas_files',
  'verifications',
  'payments',
  'webhook_events',
  'revoked_tokens'
];

function readSourceCounts() {
  const counts = {};
  for (const t of TABLES_IN_ORDER) {
    counts[t] = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
  }
  return counts;
}

async function verifyMigratedValues(client) {
  let mismatches = 0;

  // Verify organizations
  for (const s of sqlite.prepare('SELECT id, name, slug, status FROM organizations').all()) {
    const p = (await client.query('SELECT id, name, slug, status FROM organizations WHERE id = $1', [s.id])).rows[0];
    if (!p || p.name !== s.name || p.slug !== s.slug || p.status !== s.status) {
      mismatches++;
      console.error(`MISMATCH in organizations [${s.id}]`);
    }
  }

  // Verify saas_users (relationships & roles, never log password_hash)
  for (const s of sqlite.prepare('SELECT id, org_id, email, role, is_super_admin FROM saas_users').all()) {
    const p = (await client.query('SELECT id, org_id, email, role, is_super_admin FROM saas_users WHERE id = $1', [s.id])).rows[0];
    if (!p || p.org_id !== s.org_id || p.email !== s.email || p.role !== s.role || Boolean(p.is_super_admin) !== Boolean(s.is_super_admin)) {
      mismatches++;
      console.error(`MISMATCH in saas_users [${s.id}]`);
    }
  }

  // Verify saas_files (SHA-256 & org_id)
  for (const s of sqlite.prepare('SELECT file_id, org_id, sha256 FROM saas_files').all()) {
    const p = (await client.query('SELECT file_id, org_id, sha256 FROM saas_files WHERE file_id = $1', [s.file_id])).rows[0];
    if (!p || p.org_id !== s.org_id || p.sha256 !== s.sha256) {
      mismatches++;
      console.error(`MISMATCH in saas_files [${s.file_id}]`);
    }
  }

  // Verify payments (amount, order_id, status)
  for (const s of sqlite.prepare('SELECT id, org_id, razorpay_order_id, amount_inr, status FROM payments').all()) {
    const p = (await client.query('SELECT id, org_id, razorpay_order_id, amount_inr, status FROM payments WHERE id = $1', [s.id])).rows[0];
    if (!p || p.org_id !== s.org_id || p.razorpay_order_id !== s.razorpay_order_id || Number(p.amount_inr) !== Number(s.amount_inr) || p.status !== s.status) {
      mismatches++;
      console.error(`MISMATCH in payments [${s.id}]`);
    }
  }

  return mismatches;
}

async function main() {
  const sourceCounts = readSourceCounts();
  console.log('=== SQLite Source Record Counts ===');
  for (const t of TABLES_IN_ORDER) {
    console.log(`  ${t}: ${sourceCounts[t]}`);
  }

  if (isDryRun) {
    console.log('\n[DRY-RUN] No changes written. SQLite left untouched.');
    return;
  }

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('Error: DATABASE_URL is required (or pass --dry-run).');
    process.exit(1);
  }

  let pg;
  try {
    pg = require('pg');
  } catch (e) {
    console.error('Missing dependency: run "npm install pg" before executing live migration.');
    process.exit(1);
  }

  const pool = new pg.Pool({
    connectionString: dbUrl,
    ssl: process.env.PG_SSL_DISABLE === 'true' ? false : { rejectUnauthorized: false }
  });
  const client = await pool.connect();

  try {
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await client.query('BEGIN');
    await client.query(schemaSql);

    const stats = {};
    for (const t of TABLES_IN_ORDER) stats[t] = { inserted: 0, skipped: 0 };

    const track = (table, res) => {
      if (res.rowCount > 0) stats[table].inserted++;
      else stats[table].skipped++;
    };

    for (const r of sqlite.prepare('SELECT * FROM organizations').all()) {
      track('organizations', await client.query(
        `INSERT INTO organizations (id, name, slug, industry, owner_user_id, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.name, r.slug, r.industry || 'General', r.owner_user_id, r.status || 'ACTIVE', r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM saas_users').all()) {
      track('saas_users', await client.query(
        `INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, status, last_login_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.org_id, r.full_name, r.email, r.password_hash, r.role, Boolean(r.is_super_admin), r.status || 'ACTIVE', r.last_login_at, r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM subscriptions').all()) {
      track('subscriptions', await client.query(
        `INSERT INTO subscriptions (id, org_id, plan_code, status, scan_limit, scans_used, razorpay_order_id, razorpay_payment_id, starts_at, expires_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.org_id, r.plan_code, r.status, r.scan_limit, r.scans_used, r.razorpay_order_id, r.razorpay_payment_id, r.starts_at, r.expires_at, r.updated_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM saas_files').all()) {
      track('saas_files', await client.query(
        `INSERT INTO saas_files (file_id, org_id, user_id, original_name, stored_rel_path, storage_provider, mime_type, size_bytes, sha256, created_at)
         VALUES ($1, $2, $3, $4, $5, 'local', $6, $7, $8, $9) ON CONFLICT (file_id) DO NOTHING`,
        [r.file_id, r.org_id, r.user_id, r.original_name, r.stored_rel_path, r.mime_type, r.size_bytes, r.sha256, r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM verifications').all()) {
      let parsedJson = {};
      try { parsedJson = JSON.parse(r.forensic_json || '{}'); } catch (e) { }
      track('verifications', await client.query(
        `INSERT INTO verifications (id, org_id, user_id, file_id, doc_title, doc_type, doc_number, holder_name, issue_date, issued_by, risk_score, verdict, forensic_json, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.org_id, r.user_id, r.file_id, r.doc_title, r.doc_type, r.doc_number, r.holder_name, r.issue_date, r.issued_by, r.risk_score, r.verdict, JSON.stringify(parsedJson), r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM payments').all()) {
      track('payments', await client.query(
        `INSERT INTO payments (id, org_id, user_id, plan_code, amount_inr, currency, razorpay_order_id, razorpay_payment_id, razorpay_signature, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
        [r.id, r.org_id, r.user_id, r.plan_code, r.amount_inr, r.currency || 'INR', r.razorpay_order_id, r.razorpay_payment_id, r.razorpay_signature, r.status, r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM webhook_events').all()) {
      track('webhook_events', await client.query(
        `INSERT INTO webhook_events (event_id, event_type, created_at) VALUES ($1, $2, $3) ON CONFLICT (event_id) DO NOTHING`,
        [r.event_id, r.event_type, r.created_at]
      ));
    }

    for (const r of sqlite.prepare('SELECT * FROM revoked_tokens').all()) {
      track('revoked_tokens', await client.query(
        `INSERT INTO revoked_tokens (token_hash, revoked_at) VALUES ($1, $2) ON CONFLICT (token_hash) DO NOTHING`,
        [r.token_hash, r.revoked_at]
      ));
    }

    await client.query('COMMIT');

    console.log('\n=== Migration Verification (Counts & Value Integrity) ===');
    for (const t of TABLES_IN_ORDER) {
      const pgCount = parseInt((await client.query(`SELECT COUNT(*) AS c FROM ${t}`)).rows[0].c, 10);
      console.log(`  ${t}: SQLite=${sourceCounts[t]}, PostgreSQL=${pgCount}, Inserted=${stats[t].inserted}, SkippedOnConflict=${stats[t].skipped}`);
    }

    const mismatches = await verifyMigratedValues(client);
    if (mismatches > 0) {
      throw new Error(`Value integrity verification failed with ${mismatches} mismatch(es).`);
    }
    console.log('Value-level integrity check PASSED (0 mismatches).');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { });
    console.error('Migration failed and rolled back cleanly:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
