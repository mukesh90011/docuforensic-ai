/**
 * Secure Super-Admin Password Reset & Initialization Utility
 * - Uses existing salted scrypt hashPassword() from saas/auth.js
 * - Never stores plaintext passwords or prints secrets/hashes/tokens
 * - Preserves existing Super-Admin ID, org_id, permissions, and all other users/orgs
 */
require('dotenv').config();
const readline = require('readline');
const {
  isPostgres,
  boolParam,
  initDatabase,
  closeDatabase,
  queryOne,
  execute,
  getSqliteDb
} = require('../saas/db');
const { hashPassword } = require('../saas/auth');

function validateStrength(pw) {
  if (!pw || pw.length < 12) return 'Password must be at least 12 characters long.';
  if (!/[A-Z]/.test(pw)) return 'Password must contain at least one uppercase letter.';
  if (!/[a-z]/.test(pw)) return 'Password must contain at least one lowercase letter.';
  if (!/[0-9]/.test(pw)) return 'Password must contain at least one number.';
  if (!/[^A-Za-z0-9]/.test(pw)) return 'Password must contain at least one special character.';
  return null;
}

function promptHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const origWrite = rl._writeToOutput;
    rl._writeToOutput = function (str) {
      if (rl.stdoutMuted) return;
      origWrite.call(rl, str);
    };
    rl.stdoutMuted = false;
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    rl.stdoutMuted = true;
  });
}

async function main() {
  await initDatabase();
  try {
    const admin = await queryOne(
      'SELECT id, email, org_id, role, is_super_admin FROM saas_users WHERE is_super_admin = ? LIMIT 1',
      [boolParam(true)]
    );
    if (!admin) {
      console.error('Error: No Super-Admin account found in saas_users.');
      process.exitCode = 1;
      return;
    }

    let newPassword = process.env.NEW_SUPER_ADMIN_PASSWORD || '';
    if (!newPassword) {
      if (!process.stdin.isTTY) {
        console.error('Error: Run interactively in a terminal or pass NEW_SUPER_ADMIN_PASSWORD via environment.');
        process.exitCode = 1;
        return;
      }
      newPassword = await promptHidden(`Enter new Super-Admin password for ${admin.email}: `);
      const confirm = await promptHidden('Confirm new Super-Admin password: ');
      if (newPassword !== confirm) {
        console.error('Error: Passwords do not match.');
        process.exitCode = 1;
        return;
      }
    }

    const strengthErr = validateStrength(newPassword);
    if (strengthErr) {
      console.error('Weak password rejected:', strengthErr);
      process.exitCode = 1;
      return;
    }

    const hashed = hashPassword(newPassword);

    // 1. Update SaaS Super-Admin (preserves id, org_id, role, is_super_admin)
    await execute(
      'UPDATE saas_users SET password_hash = ? WHERE id = ? AND is_super_admin = ?',
      [hashed, admin.id, boolParam(true)]
    );

    // 2. Sync matching owner hash in legacy SQLite kv_store if present (without modifying other users)
    if (!isPostgres()) {
      try {
        const sdb = getSqliteDb();
        const tbl = sdb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'kv_store'").get();
        if (tbl) {
          const kvRow = sdb.prepare("SELECT value FROM kv_store WHERE key = 'main_db'").get();
          if (kvRow && kvRow.value) {
            const mainDb = JSON.parse(kvRow.value);
            if (Array.isArray(mainDb.users)) {
              let updatedLegacy = false;
              mainDb.users = mainDb.users.map(u => {
                if (u.email && u.email.toLowerCase().trim() === admin.email.toLowerCase().trim()) {
                  updatedLegacy = true;
                  return { ...u, password: hashed };
                }
                return u;
              });
              if (updatedLegacy) {
                sdb.prepare("UPDATE kv_store SET value = ?, updated_at = ? WHERE key = 'main_db'")
                  .run(JSON.stringify(mainDb, null, 2), new Date().toISOString());
              }
            }
          }
        }
      } catch (e) {}
    }

    console.log(`SUCCESS: Super-Admin password hash updated for ${admin.email} (ID: ${admin.id}, driver: ${isPostgres() ? 'postgresql' : 'sqlite'}).`);
    console.log('All other users, organizations, and permissions were preserved unchanged.');
  } finally {
    await closeDatabase();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Reset failed:', err.message);
    process.exit(1);
  });
}

module.exports = { validateStrength };
