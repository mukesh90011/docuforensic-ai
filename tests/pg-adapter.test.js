const test = require('node:test');
const assert = require('node:assert');
const { toPgSql, isPostgres, queryOne, queryAll, execute, withTransaction } = require('../saas/db');

test('SQL ? -> $n Parameter Translation & isPostgres() Env Toggle', () => {
  const sql = "SELECT * FROM saas_users WHERE email = ? AND status = 'ACTIVE?' AND org_id = ?";
  assert.strictEqual(toPgSql(sql), "SELECT * FROM saas_users WHERE email = $1 AND status = 'ACTIVE?' AND org_id = $2");

  const prevUrl = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    assert.strictEqual(isPostgres(), false);
    process.env.DATABASE_URL = 'postgres://user:pass@localhost:5432/docuforensic_test';
    assert.strictEqual(isPostgres(), true);
  } finally {
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
  }
});

test('Mocked PostgreSQL Pool: queryOne, queryAll, execute & Transaction Commit/Rollback', async () => {
  const log = [];
  let released = false;

  const mockClient = {
    async query(sql, params = []) {
      log.push({ sql, params });
      if (sql === 'FAIL_QUERY') throw new Error('Simulated PG constraint violation');
      if (sql.startsWith('SELECT id FROM saas_users')) return { rows: [{ id: 'usr_pg_1' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
    release() { released = true; }
  };

  const mockPool = {
    async query(sql, params = []) {
      log.push({ sql, params });
      if (sql.startsWith('SELECT * FROM organizations')) return { rows: [{ id: 'org_1' }, { id: 'org_2' }], rowCount: 2 };
      if (sql.startsWith('UPDATE subscriptions')) return { rows: [], rowCount: 1 };
      return { rows: [{ id: 'usr_pg_1' }], rowCount: 1 };
    },
    async connect() {
      released = false;
      return mockClient;
    }
  };

  const one = await queryOne('SELECT id FROM saas_users WHERE email = ?', ['a@b.com'], null, mockPool);
  assert.strictEqual(one.id, 'usr_pg_1');
  assert.strictEqual(log[0].sql, 'SELECT id FROM saas_users WHERE email = $1');

  const all = await queryAll('SELECT * FROM organizations WHERE status = ?', ['ACTIVE'], null, mockPool);
  assert.strictEqual(all.length, 2);

  const exec = await execute('UPDATE subscriptions SET scans_used = scans_used + 1 WHERE org_id = ?', ['org_1'], null, mockPool);
  assert.strictEqual(exec.changes, 1);

  await withTransaction(async (client) => {
    await execute('UPDATE subscriptions SET plan_code = ? WHERE org_id = ?', ['basic', 'org_1'], client, mockPool);
  }, mockPool);
  assert.strictEqual(released, true);
  assert.ok(log.some(e => e.sql === 'BEGIN'));
  assert.ok(log.some(e => e.sql === 'COMMIT'));

  await assert.rejects(async () => {
    await withTransaction(async (client) => {
      await queryOne('FAIL_QUERY', [], client, mockPool);
    }, mockPool);
  }, /Simulated PG constraint violation/);
  assert.strictEqual(released, true);
  assert.ok(log.some(e => e.sql === 'ROLLBACK'));
});
