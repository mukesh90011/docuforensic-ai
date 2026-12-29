const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
let ORIGIN = process.env.SAAS_TEST_BASE ? process.env.SAAS_TEST_BASE.replace(/\/api\/saas\/?$/, '') : '';
let BASE = process.env.SAAS_TEST_BASE || '';
let childProc = null;
let tempRoot = null;

// Real PNG header bytes for valid upload test
const VALID_PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

test.before(async () => {
  if (BASE) return;
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'df-saas-test-'));
  const dataDir = path.join(tempRoot, 'data');
  const uploadsDir = path.join(tempRoot, 'uploads');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: '0',
    DISABLE_BACKGROUND_JOBS: 'true',
    DOCUFORENSIC_DATA_DIR: dataDir,
    DOCUFORENSIC_UPLOADS_DIR: uploadsDir
  };
  delete env.DATABASE_URL;
  delete env.RAZORPAY_KEY_ID;
  delete env.RAZORPAY_KEY_SECRET;
  delete env.RAZORPAY_WEBHOOK_SECRET;
  delete env.R2_ACCOUNT_ID;

  childProc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });

  const boundPort = await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Test server startup timeout.\n${stdout}\n${stderr}`)), 10000);
    childProc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const m = stdout.match(/http:\/\/localhost:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    });
    childProc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    childProc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Test server exited early with code ${code}.\n${stdout}\n${stderr}`));
    });
  });

  ORIGIN = `http://127.0.0.1:${boundPort}`;
  BASE = `${ORIGIN}/api/saas`;
});

test.after(async () => {
  if (childProc && !childProc.killed) {
    await new Promise((resolve) => {
      childProc.once('exit', resolve);
      childProc.kill();
      setTimeout(resolve, 2000).unref();
    });
  }
  if (tempRoot && fs.existsSync(tempRoot)) {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Multi-Tenant Isolation, Magic-Byte Upload, XSS Escaping & Token Revocation', async () => {
  const ts = Date.now();
  const sA = await (await fetch(`${BASE}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Alpha Admin', email: `alpha_${ts}@a.com`, password: 'Password@123', organizationName: `Alpha_${ts}` })
  })).json();
  const sB = await (await fetch(`${BASE}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Beta Admin', email: `beta_${ts}@b.com`, password: 'Password@123', organizationName: `Beta_${ts}` })
  })).json();

  assert.strictEqual(sA.success, true);
  assert.strictEqual(sA.subscription.scan_limit, 15);

  // 1. Reject .html upload
  const badFd = new FormData();
  badFd.append('document', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  badFd.append('docTitle', 'Evil');
  badFd.append('docType', 'Passport');
  const badUpload = await fetch(`${BASE}/verify`, {
    method: 'POST', headers: { Authorization: `Bearer ${sA.token}` }, body: badFd
  });
  assert.strictEqual(badUpload.status, 400);

  // 2. Reject spoofed .png containing HTML/JS instead of real PNG magic bytes
  const spoofFd = new FormData();
  spoofFd.append('document', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'spoof.png');
  spoofFd.append('docTitle', 'Spoofed PNG');
  spoofFd.append('docType', 'Passport');
  const spoofUpload = await fetch(`${BASE}/verify`, {
    method: 'POST', headers: { Authorization: `Bearer ${sA.token}` }, body: spoofFd
  });
  assert.strictEqual(spoofUpload.status, 400);

  // 3. Valid PNG upload + XSS payload in docTitle must be escaped in report
  const goodFd = new FormData();
  goodFd.append('document', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'doc.png');
  goodFd.append('docTitle', '<script>xss()</script>');
  goodFd.append('docType', 'Passport');
  goodFd.append('riskScore', '10');
  const verA = await (await fetch(`${BASE}/verify`, {
    method: 'POST', headers: { Authorization: `Bearer ${sA.token}` }, body: goodFd
  })).json();
  assert.ok(verA.fileId);

  // 4. Cross-tenant isolation: Org B blocked from Org A file, report, members
  const fB = await fetch(`${BASE}/files/${verA.fileId}`, { headers: { Authorization: `Bearer ${sB.token}` } });
  assert.strictEqual(fB.status, 403);
  const rB = await fetch(`${BASE}/verifications/${verA.verificationId}/report`, { headers: { Authorization: `Bearer ${sB.token}` } });
  assert.strictEqual(rB.status, 403);
  const listB = await (await fetch(`${BASE}/verifications`, { headers: { Authorization: `Bearer ${sB.token}` } })).json();
  assert.strictEqual(listB.verifications.length, 0);

  // 5. Path traversal attempt on /files/:fileId blocked
  const trav = await fetch(`${BASE}/files/..%2F..%2Fserver.js`, { headers: { Authorization: `Bearer ${sA.token}` } });
  assert.strictEqual(trav.status, 400);

  // 6. Org A downloads report: verify XSS escaped & attachment header set
  const rA = await fetch(`${BASE}/verifications/${verA.verificationId}/report`, { headers: { Authorization: `Bearer ${sA.token}` } });
  assert.strictEqual(rA.status, 200);
  const reportHtml = await rA.text();
  assert.strictEqual(reportHtml.includes('<script>xss()</script>'), false);
  assert.strictEqual(reportHtml.includes('&lt;script&gt;xss()&lt;/script&gt;'), true);

  // 7. Org A downloads file: verify attachment + nosniff
  const fA = await fetch(`${BASE}/files/${verA.fileId}`, { headers: { Authorization: `Bearer ${sA.token}` } });
  assert.strictEqual(fA.status, 200);
  assert.strictEqual(fA.headers.get('x-content-type-options'), 'nosniff');
  assert.ok((fA.headers.get('content-disposition') || '').startsWith('attachment;'));

  // 8. Token revocation on Logout
  const out = await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${sB.token}` } });
  assert.strictEqual(out.status, 200);
  const afterLogout = await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${sB.token}` } });
  assert.strictEqual(afterLogout.status, 401);
});

test('Quota Enforcement, Duplicate Payment Protection & Webhook Guard', async () => {
  const ts = Date.now();
  const sC = await (await fetch(`${BASE}/auth/signup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fullName: 'Charlie', email: `charlie_${ts}@c.com`, password: 'Password@123', organizationName: `Charlie_${ts}` })
  })).json();

  for (let i = 0; i < 15; i++) {
    const r = await fetch(`${BASE}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` },
      body: JSON.stringify({ docTitle: `D${i}`, docType: 'Invoice', riskScore: 5 })
    });
    assert.strictEqual(r.status, 200);
  }
  const over = await fetch(`${BASE}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` },
    body: JSON.stringify({ docTitle: 'D16', docType: 'Invoice', riskScore: 5 })
  });
  assert.strictEqual(over.status, 402);

  const ord = await (await fetch(`${BASE}/billing/create-order`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` },
    body: JSON.stringify({ planCode: 'basic' })
  })).json();
  const cap1 = await fetch(`${BASE}/billing/verify-payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` },
    body: JSON.stringify({ razorpay_order_id: ord.orderId, razorpay_payment_id: 'pay_1', razorpay_signature: 'sig', planCode: 'basic' })
  });
  assert.strictEqual(cap1.status, 200);

  const cap2 = await fetch(`${BASE}/billing/verify-payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sC.token}` },
    body: JSON.stringify({ razorpay_order_id: ord.orderId, razorpay_payment_id: 'pay_1', razorpay_signature: 'sig', planCode: 'basic' })
  });
  assert.strictEqual(cap2.status, 400);

  const wh = await fetch(`${BASE}/billing/webhook`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.strictEqual(wh.status, 503);

  const adm = await fetch(`${BASE}/admin/overview`, { headers: { Authorization: `Bearer ${sC.token}` } });
  assert.strictEqual(adm.status, 403);
});

test('Legacy Hardening: Client-Sync Injection Blocked & Super-Admin Reset Blocked', async () => {
  const health = await (await fetch(`${ORIGIN}/api/health`)).json();
  assert.strictEqual(health.status, 'ONLINE');
  assert.strictEqual(health.database, 'connected');
  assert.strictEqual(health.paymentMode, 'TEST_ONLY');

  const evilEmail = `injected_${Date.now()}@evil.com`;
  await fetch(`${ORIGIN}/api/db/client-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ users: [{ email: evilEmail, role: 'issuer', password: '123' }] })
  });
  const syncRes = await (await fetch(`${ORIGIN}/api/db/sync`)).json();
  assert.strictEqual(syncRes.users.some(u => u.email === evilEmail), false);

  const resetOwner = await fetch(`${ORIGIN}/api/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'kahanagupta84@gmail.com', resetCode: '000000', newPassword: 'HackedPassword@123' })
  });
  assert.strictEqual(resetOwner.status, 403);
});

test('No Hardcoded Passwords or Static Secret Fallbacks in Source', () => {
  const pubAuth = fs.readFileSync(path.join(ROOT, 'public', 'js', 'auth.js'), 'utf8');
  const saasDb = fs.readFileSync(path.join(ROOT, 'saas', 'db.js'), 'utf8');
  const saasAuth = fs.readFileSync(path.join(ROOT, 'saas', 'auth.js'), 'utf8');
  const srv = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.strictEqual(pubAuth.includes('Kananmukii@1020'), false);
  assert.strictEqual(saasDb.includes('Kananmukii@1020'), false);
  assert.strictEqual(saasAuth.includes('DOCUFORENSIC_JWT_HMAC_256_SECRET_2026'), false);
  assert.strictEqual(srv.includes('DOCUFORENSIC_JWT_HMAC_256_SECRET_2026'), false);
  assert.strictEqual(srv.includes('DOCUFORENSIC_MASTER_HMAC_SHA256_KEY_2026'), false);
  assert.strictEqual(srv.includes('skgbhspruscyoynn'), false);
  const resetMod = require(path.join(ROOT, 'scripts', 'reset-super-admin-password.js'));
  assert.strictEqual(typeof resetMod.validateStrength, 'function');
  assert.strictEqual(resetMod.validateStrength('short'), 'Password must be at least 12 characters long.');
  assert.strictEqual(resetMod.validateStrength('StrongPass@2026'), null);
});
