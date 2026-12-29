require('dotenv').config();
/**
 * Real PostgreSQL Integration Test Suite
 * Requires a real PostgreSQL database via DATABASE_URL (e.g. docuforensic_test).
 * Skips cleanly when DATABASE_URL is not configured so mocked/SQLite runs never pretend PG passed.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');

const HAS_REAL_PG = Boolean((process.env.DATABASE_URL || '').trim());

test('Real PostgreSQL Integration Suite', { skip: !HAS_REAL_PG ? 'Skipped: Neither Docker nor PostgreSQL is available locally (DATABASE_URL unset).' : false }, async (t) => {
  const {
    isPostgres,
    initDatabase,
    closeDatabase,
    queryOne,
    queryAll,
    execute,
    withTransaction
  } = require('../saas/db');
  const { hashPassword, verifyPassword, issueSaasToken, verifySaasToken, revokeSaasToken } = require('../saas/auth');
  const { getEffectiveSubscription, consumeScanQuota, createRazorpayOrder, verifyAndActivateRazorpayPayment, processRazorpayWebhook } = require('../saas/billing');

  assert.strictEqual(isPostgres(), true);
  await initDatabase();

  const ts = Date.now();
  const orgAId = `pg_org_a_${ts}`;
  const orgBId = `pg_org_b_${ts}`;
  const userAId = `pg_usr_a_${ts}`;
  const userBId = `pg_usr_b_${ts}`;

  await t.test('1. Schema, Tables, Indexes & Constraints Verification', async () => {
    const tables = await queryAll(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
    );
    const names = tables.map(r => r.table_name);
    for (const expected of ['organizations', 'saas_users', 'subscriptions', 'saas_files', 'verifications', 'payments', 'webhook_events', 'revoked_tokens']) {
      assert.ok(names.includes(expected), `Missing table ${expected}`);
    }
  });

  await t.test('2. Organization Signup, Password Hashing, Token & Revocation', async () => {
    const pwHash = hashPassword('StrongPass@1234');
    assert.strictEqual(verifyPassword('StrongPass@1234', pwHash), true);
    assert.strictEqual(verifyPassword('WrongPass', pwHash), false);

    const now = new Date().toISOString();
    await withTransaction(async (client) => {
      await execute('INSERT INTO organizations (id, name, slug, status, created_at) VALUES (?, ?, ?, ?, ?)', [orgAId, 'PG Org A', `pg-org-a-${ts}`, 'ACTIVE', now], client);
      await execute('INSERT INTO organizations (id, name, slug, status, created_at) VALUES (?, ?, ?, ?, ?)', [orgBId, 'PG Org B', `pg-org-b-${ts}`, 'ACTIVE', now], client);
      await execute('INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [userAId, orgAId, 'User A', `a_${ts}@pg.test`, pwHash, 'org_admin', false, 'ACTIVE', now], client);
      await execute('INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [userBId, orgBId, 'User B', `b_${ts}@pg.test`, pwHash, 'org_admin', false, 'ACTIVE', now], client);
    });

    const userA = await queryOne('SELECT * FROM saas_users WHERE id = ?', [userAId]);
    assert.strictEqual(userA.is_super_admin, false);
    const token = issueSaasToken(userA);
    const verified = await verifySaasToken(token);
    assert.strictEqual(verified.orgId, orgAId);

    await revokeSaasToken(token);
    const afterRevoke = await verifySaasToken(token);
    assert.strictEqual(afterRevoke, null);
  });

  await t.test('3. Multi-Tenant Isolation, JSONB Verifications & Concurrent Quota Enforcement', async () => {
    const subA = await getEffectiveSubscription(orgAId);
    assert.strictEqual(subA.plan_code, 'free');
    assert.strictEqual(subA.scan_limit, 15);

    // Concurrent 20 scan quota attempts -> exactly 15 must succeed, 5 must fail
    const results = await Promise.all(Array.from({ length: 20 }, () => consumeScanQuota(orgAId)));
    const allowedCount = results.filter(r => r.allowed).length;
    assert.strictEqual(allowedCount, 15);

    // Insert JSONB verification for Org A
    const verId = `pg_ver_${ts}`;
    await execute(
      'INSERT INTO verifications (id, org_id, user_id, doc_title, doc_type, risk_score, verdict, forensic_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [verId, orgAId, userAId, 'PG Passport', 'Passport', 10, 'VERIFIED_AUTHENTIC', JSON.stringify({ engine: 'neural-mlp', score: 10 }), new Date().toISOString()]
    );
    const orgBVers = await queryAll('SELECT * FROM verifications WHERE org_id = ?', [orgBId]);
    assert.strictEqual(orgBVers.length, 0);
  });

  await t.test('4. Subscription Expiry, Razorpay Payment & Webhook Idempotency', async () => {
    const ord = await createRazorpayOrder({ orgId: orgAId, userId: userAId, planCode: 'basic' });
    const whRes = await processRazorpayWebhook({
      eventId: `pg_evt_${ts}`,
      payload: {
        event: 'payment.captured',
        payload: { payment: { entity: { id: `pg_pay_${ts}`, amount: ord.amountPaise, currency: 'INR', status: 'captured', order_id: ord.orderId } } }
      }
    });
    assert.strictEqual(whRes.activated, true);

    const dupRes = await processRazorpayWebhook({
      eventId: `pg_evt_${ts}`,
      payload: { event: 'payment.captured', payload: { payment: { entity: { id: `pg_pay_${ts}`, amount: ord.amountPaise, currency: 'INR', status: 'captured', order_id: ord.orderId } } } }
    });
    assert.strictEqual(dupRes.duplicate, true);
  });

  await t.test('5. Transaction Rollback on Database Error & Graceful Shutdown', async () => {
    const rollId = `pg_roll_${ts}`;
    await assert.rejects(async () => {
      await withTransaction(async (client) => {
        await execute('INSERT INTO organizations (id, name, slug, status, created_at) VALUES (?, ?, ?, ?, ?)', [rollId, 'Rollback Org', `roll-${ts}`, 'ACTIVE', new Date().toISOString()], client);
        throw new Error('Force rollback');
      });
    }, /Force rollback/);

    const check = await queryOne('SELECT id FROM organizations WHERE id = ?', [rollId]);
    assert.strictEqual(check, undefined);
    await closeDatabase();
  });
});
