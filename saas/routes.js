const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const { isPostgres, boolParam, queryOne, queryAll, execute, withTransaction, initDatabase, sqlitePath } = require('./db');
const { hashPassword, verifyPassword, issueSaasToken, revokeSaasToken, requireAuth, requireOrgAdmin, requireSuperAdmin } = require('./auth');
const { PLANS, getEffectiveSubscription, consumeScanQuota, createRazorpayOrder, verifyAndActivateRazorpayPayment, verifyWebhookSignature, processRazorpayWebhook } = require('./billing');
const { orgUploadsRoot, getR2Config, createPresignedR2DownloadUrl, putPrivateFile, sendPrivateFile } = require('./storage');

const router = express.Router();

// Ensure active database (PostgreSQL or SQLite fallback) is initialized before serving SaaS routes
router.use(async (req, res, next) => {
  try {
    await initDatabase();
    next();
  } catch (err) {
    console.error('Database initialization error:', err.message);
    res.status(500).json({ success: false, error: 'Database unavailable.' });
  }
});

// Strict File Upload Validation (Images & PDF only, 15MB max)
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const upload = multer({
  dest: orgUploadsRoot,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext) || !ALLOWED_MIMES.has((file.mimetype || '').toLowerCase())) {
      return cb(new Error('Invalid file type. Only JPG, PNG, WEBP, and PDF documents are allowed.'));
    }
    cb(null, true);
  }
});

function hasValidMagicBytes(buf, ext) {
  if (!buf || buf.length < 4) return false;
  if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === '.png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (ext === '.pdf') return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;
  if (ext === '.webp') {
    return buf.length >= 12 &&
      buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  }
  return false;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const rateBuckets = new Map();
const rateBucketCleanup = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
}, 5 * 60 * 1000);
if (typeof rateBucketCleanup.unref === 'function') rateBucketCleanup.unref();

function rateLimit(maxRequests, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.baseUrl}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + windowMs;
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > maxRequests) {
      return res.status(429).json({ success: false, error: 'Too many requests. Please slow down and try again.' });
    }
    next();
  };
}

// 1. Secure Company Signup (Atomic Transaction across Organization + Admin User + Free Subscription)
router.post('/auth/signup', rateLimit(20, 15 * 60 * 1000), async (req, res) => {
  try {
    const { fullName, email, password, organizationName, industry } = req.body || {};
    if (typeof fullName !== 'string' || typeof email !== 'string' || typeof password !== 'string' || typeof organizationName !== 'string') {
      return res.status(400).json({ success: false, error: 'Full Name, Email, Password, and Organization Name are required.' });
    }
    const cleanEmail = email.toLowerCase().trim();
    const cleanName = fullName.trim();
    const cleanOrg = organizationName.trim();
    if (!cleanName || !cleanEmail || !password || !cleanOrg) {
      return res.status(400).json({ success: false, error: 'Full Name, Email, Password, and Organization Name are required.' });
    }
    if (cleanName.length > 120 || cleanOrg.length > 160 || cleanEmail.length > 180 || password.length > 128) {
      return res.status(400).json({ success: false, error: 'Input exceeds maximum allowed length.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ success: false, error: 'Invalid email format.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, error: 'Password must be at least 8 characters.' });
    }

    if (await queryOne('SELECT id FROM saas_users WHERE email = ?', [cleanEmail])) {
      return res.status(409).json({ success: false, error: 'An account with this email already exists.' });
    }

    const now = new Date().toISOString();
    const suffix = crypto.randomBytes(4).toString('hex');
    const orgId = 'org_' + Date.now() + '_' + suffix;
    const userId = 'usr_' + Date.now() + '_' + suffix;
    const baseSlug = cleanOrg.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'org';
    const slug = `${baseSlug}-${suffix}`;

    const userRow = {
      id: userId,
      org_id: orgId,
      full_name: cleanName,
      email: cleanEmail,
      password_hash: hashPassword(password),
      role: 'org_admin',
      is_super_admin: false,
      status: 'ACTIVE',
      created_at: now
    };

    const result = await withTransaction(async (client) => {
      await execute(
        'INSERT INTO organizations (id, name, slug, industry, owner_user_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [orgId, cleanOrg, slug, (typeof industry === 'string' && industry.trim() ? industry.trim().slice(0, 80) : 'General'), userId, 'ACTIVE', now],
        client
      );
      await execute(
        'INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [userRow.id, userRow.org_id, userRow.full_name, userRow.email, userRow.password_hash, userRow.role, boolParam(false), userRow.status, userRow.created_at],
        client
      );
      const subscription = await getEffectiveSubscription(orgId, client);
      const org = await queryOne('SELECT * FROM organizations WHERE id = ?', [orgId], client);
      return { subscription, org };
    });

    const token = issueSaasToken(userRow);
    const { password_hash: _p, ...safeUser } = userRow;
    res.json({ success: true, user: safeUser, organization: result.org, subscription: result.subscription, token });
  } catch (err) {
    console.error('Signup error:', err.message);
    res.status(500).json({ success: false, error: 'Failed to create organization account.' });
  }
});

// 2. Secure Login
router.post('/auth/login', rateLimit(30, 15 * 60 * 1000), async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ success: false, error: 'Email and password are required.' });
    }
    const cleanEmail = email.toLowerCase().trim();
    const user = await queryOne('SELECT * FROM saas_users WHERE email = ?', [cleanEmail]);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }
    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, error: 'Account is suspended.' });
    }

    const org = await queryOne('SELECT * FROM organizations WHERE id = ?', [user.org_id]);
    if (!org || org.status !== 'ACTIVE') {
      return res.status(403).json({ success: false, error: 'Organization account is suspended.' });
    }

    await execute('UPDATE saas_users SET last_login_at = ? WHERE id = ?', [new Date().toISOString(), user.id]);
    const subscription = await getEffectiveSubscription(user.org_id);
    const token = issueSaasToken(user);
    const { password_hash: _p, ...safeUser } = user;

    res.json({ success: true, user: safeUser, organization: org, subscription, token });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Login failed.' });
  }
});

// 2b. Secure Logout
router.post('/auth/logout', requireAuth, async (req, res) => {
  await revokeSaasToken(req.saasToken);
  res.json({ success: true });
});

// 3. Current User, Org & Subscription Info
router.get('/me', requireAuth, async (req, res) => {
  const user = await queryOne('SELECT id, org_id, full_name, email, role, is_super_admin, status, last_login_at, created_at FROM saas_users WHERE id = ?', [req.saasUser.id]);
  if (!user) return res.status(404).json({ success: false, error: 'User not found.' });
  const org = await queryOne('SELECT * FROM organizations WHERE id = ?', [user.org_id]);
  const subscription = await getEffectiveSubscription(user.org_id);
  res.json({ success: true, user, organization: org, subscription });
});

// 4. Organization Team Members (Strictly Tenant-Scoped)
router.get('/org/members', requireAuth, async (req, res) => {
  const members = await queryAll(
    'SELECT id, full_name, email, role, status, last_login_at, created_at FROM saas_users WHERE org_id = ? ORDER BY created_at DESC',
    [req.saasUser.orgId]
  );
  res.json({ success: true, members });
});

router.post('/org/members', requireAuth, requireOrgAdmin, async (req, res) => {
  const { fullName, email, password, role } = req.body || {};
  if (typeof fullName !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ success: false, error: 'Full Name, Email, and Password (min 8 chars) required.' });
  }
  const cleanEmail = email.toLowerCase().trim();
  const cleanName = fullName.trim();
  if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || password.length < 8) {
    return res.status(400).json({ success: false, error: 'Full Name, valid Email, and Password (min 8 chars) required.' });
  }
  if (await queryOne('SELECT id FROM saas_users WHERE email = ?', [cleanEmail])) {
    return res.status(409).json({ success: false, error: 'Email already registered.' });
  }
  const memberRole = role === 'org_admin' ? 'org_admin' : 'member';
  const id = 'usr_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
  const now = new Date().toISOString();
  await execute(
    'INSERT INTO saas_users (id, org_id, full_name, email, password_hash, role, is_super_admin, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, req.saasUser.orgId, cleanName, cleanEmail, hashPassword(password), memberRole, boolParam(false), 'ACTIVE', now]
  );
  res.json({ success: true, member: { id, full_name: cleanName, email: cleanEmail, role: memberRole, status: 'ACTIVE', created_at: now } });
});

// 5. AI Document Verification + Org-Isolated Storage + Quota Enforcement
router.post('/verify', requireAuth, (req, res, next) => {
  upload.single('document')(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, error: err.message });
    next();
  });
}, async (req, res) => {
  try {
    const orgId = req.saasUser.orgId;
    let fileBuf = null;
    if (req.file) {
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      fileBuf = fs.readFileSync(req.file.path);
      if (!hasValidMagicBytes(fileBuf, ext)) {
        fs.unlinkSync(req.file.path);
        return res.status(400).json({ success: false, error: 'Security Rejection: File magic bytes do not match an allowed Image or PDF signature.' });
      }
    }

    const quota = await consumeScanQuota(orgId);
    if (!quota.allowed) {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(402).json({ success: false, error: quota.error, quotaExceeded: true });
    }

    let fileId = null;
    if (req.file && fileBuf) {
      const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      fileId = 'FILE-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
      const stored = await putPrivateFile({
        orgId,
        fileId,
        sha256,
        ext,
        tempFilePath: req.file.path,
        buffer: fileBuf,
        contentType: req.file.mimetype || 'application/octet-stream'
      });

      if (isPostgres()) {
        await execute(
          'INSERT INTO saas_files (file_id, org_id, user_id, original_name, stored_rel_path, storage_provider, mime_type, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [fileId, orgId, req.saasUser.id, path.basename(req.file.originalname || fileId), stored.storedRelPath, stored.provider, req.file.mimetype || 'application/octet-stream', req.file.size || fileBuf.length, sha256, new Date().toISOString()]
        );
      } else {
        await execute(
          'INSERT INTO saas_files (file_id, org_id, user_id, original_name, stored_rel_path, mime_type, size_bytes, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [fileId, orgId, req.saasUser.id, path.basename(req.file.originalname || fileId), stored.storedRelPath, req.file.mimetype || 'application/octet-stream', req.file.size || fileBuf.length, sha256, new Date().toISOString()]
        );
      }
    }

    const { docTitle, docType, docNumber, holderName, issueDate, issuedBy, riskScore, verdict, forensicJson } = req.body;
    const parsedScore = Math.min(100, Math.max(0, parseInt(riskScore || '0', 10) || 0));
    const finalVerdict = verdict || (parsedScore >= 50 ? 'TAMPERED / FORGED' : 'VERIFIED_AUTHENTIC');
    const verId = 'VER-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
    const now = new Date().toISOString();

    let safeForensicJson = '{}';
    if (typeof forensicJson === 'string') {
      try { safeForensicJson = JSON.stringify(JSON.parse(forensicJson || '{}')); } catch (e) { safeForensicJson = '{}'; }
    } else if (forensicJson && typeof forensicJson === 'object') {
      safeForensicJson = JSON.stringify(forensicJson);
    }

    await execute(
      `INSERT INTO verifications (id, org_id, user_id, file_id, doc_title, doc_type, doc_number, holder_name, issue_date, issued_by, risk_score, verdict, forensic_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        verId,
        orgId,
        req.saasUser.id,
        fileId,
        docTitle || (req.file ? path.basename(req.file.originalname) : 'Document Scan'),
        docType || 'Official Document',
        docNumber || '',
        holderName || '',
        issueDate || '',
        issuedBy || '',
        parsedScore,
        finalVerdict,
        safeForensicJson,
        now
      ]
    );

    const subscription = await getEffectiveSubscription(orgId);
    res.json({ success: true, verificationId: verId, fileId, subscription });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(500).json({ success: false, error: 'Verification failed.' });
  }
});

// 6. Org-Scoped Verification History
router.get('/verifications', requireAuth, async (req, res) => {
  const rows = await queryAll(`
    SELECT v.*, u.full_name as verified_by_name, u.email as verified_by_email
    FROM verifications v
    LEFT JOIN saas_users u ON v.user_id = u.id
    WHERE v.org_id = ?
    ORDER BY v.created_at DESC
    LIMIT 100
  `, [req.saasUser.orgId]);
  res.json({ success: true, verifications: rows });
});

// 7. Downloadable Forensic Verification Report (XSS-Escaped + Strictly Org-Scoped)
router.get('/verifications/:id/report', requireAuth, async (req, res) => {
  const row = await queryOne(
    'SELECT v.*, o.name as org_name, u.full_name as verifier_name FROM verifications v LEFT JOIN organizations o ON v.org_id = o.id LEFT JOIN saas_users u ON v.user_id = u.id WHERE v.id = ?',
    [req.params.id]
  );
  if (!row) return res.status(404).send('Verification record not found.');
  if (row.org_id !== req.saasUser.orgId && !req.saasUser.isSuperAdmin) {
    return res.status(403).send('Access Denied: Cross-tenant report access blocked.');
  }

  let telemetry = {};
  if (typeof row.forensic_json === 'string') {
    try { telemetry = JSON.parse(row.forensic_json || '{}'); } catch (e) {}
  } else if (row.forensic_json && typeof row.forensic_json === 'object') {
    telemetry = row.forensic_json;
  }

  const htmlReport = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>DocuForensic AI - Certificate ${escapeHtml(row.id)}</title>
<style>
  body { font-family: Arial, sans-serif; background: #0a0f1c; color: #e2e8f0; padding: 32px; }
  .card { max-width: 780px; margin: 0 auto; background: #111827; border: 1px solid #00f0ff; border-radius: 12px; padding: 28px; }
  h1 { color: #00f0ff; margin-top: 0; }
  .badge { display: inline-block; padding: 6px 12px; border-radius: 6px; font-weight: bold; background: ${row.risk_score >= 50 ? '#7f1d1d' : '#064e3b'}; color: ${row.risk_score >= 50 ? '#fca5a5' : '#6ee7b7'}; }
  table { width: 100%; border-collapse: collapse; margin-top: 18px; }
  td { padding: 10px; border-bottom: 1px solid #1f2937; font-size: 14px; }
  td.lbl { color: #94a3b8; width: 35%; font-weight: bold; }
</style>
</head>
<body>
  <div class="card">
    <h1>DocuForensic AI — Official Verification Report</h1>
    <p><strong>Organization:</strong> ${escapeHtml(row.org_name)} &nbsp;|&nbsp; <strong>Report ID:</strong> ${escapeHtml(row.id)}</p>
    <div class="badge">VERDICT: ${escapeHtml(row.verdict)} (Risk Score: ${Number(row.risk_score)}/100)</div>
    <table>
      <tr><td class="lbl">Document Title</td><td>${escapeHtml(row.doc_title)}</td></tr>
      <tr><td class="lbl">Document Type</td><td>${escapeHtml(row.doc_type)}</td></tr>
      <tr><td class="lbl">Document Number</td><td>${escapeHtml(row.doc_number || 'N/A')}</td></tr>
      <tr><td class="lbl">Holder Name</td><td>${escapeHtml(row.holder_name || 'N/A')}</td></tr>
      <tr><td class="lbl">Issue Date</td><td>${escapeHtml(row.issue_date || 'N/A')}</td></tr>
      <tr><td class="lbl">Issuing Authority</td><td>${escapeHtml(row.issued_by || 'N/A')}</td></tr>
      <tr><td class="lbl">Verified By</td><td>${escapeHtml(row.verifier_name || 'Organization Analyst')}</td></tr>
      <tr><td class="lbl">Timestamp (UTC)</td><td>${escapeHtml(row.created_at)}</td></tr>
      <tr><td class="lbl">AI Telemetry</td><td><pre style="margin:0;white-space:pre-wrap;">${escapeHtml(JSON.stringify(telemetry, null, 2))}</pre></td></tr>
    </table>
  </div>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="DocuForensic-${escapeHtml(row.id)}.html"`);
  res.send(htmlReport);
});

// 8. Secure Org-Scoped File Download
router.get('/files/:fileId', requireAuth, async (req, res) => {
  if (!/^[A-Za-z0-9_-]+$/.test(req.params.fileId || '')) {
    return res.status(400).send('Invalid file identifier.');
  }
  const fileRow = await queryOne('SELECT * FROM saas_files WHERE file_id = ?', [req.params.fileId]);
  if (!fileRow) return res.status(404).send('File not found.');
  if (fileRow.org_id !== req.saasUser.orgId && !req.saasUser.isSuperAdmin) {
    return res.status(403).send('Access Denied: Cross-tenant file access blocked.');
  }
  await sendPrivateFile({
    storedRelPath: fileRow.stored_rel_path,
    mimeType: fileRow.mime_type,
    originalName: fileRow.original_name,
    res
  });
});

// 8b. Short-Lived Signed URL Endpoint for Private R2 Objects
router.get('/files/:fileId/signed-url', requireAuth, async (req, res) => {
  if (!/^[A-Za-z0-9_-]+$/.test(req.params.fileId || '')) {
    return res.status(400).json({ success: false, error: 'Invalid file identifier.' });
  }
  const fileRow = await queryOne('SELECT * FROM saas_files WHERE file_id = ?', [req.params.fileId]);
  if (!fileRow) return res.status(404).json({ success: false, error: 'File not found.' });
  if (fileRow.org_id !== req.saasUser.orgId && !req.saasUser.isSuperAdmin) {
    return res.status(403).json({ success: false, error: 'Access Denied: Cross-tenant file access blocked.' });
  }
  const cfg = getR2Config();
  if (!cfg.configured) {
    return res.json({ success: true, provider: 'local', downloadEndpoint: `/api/saas/files/${fileRow.file_id}` });
  }
  const ttl = Math.min(300, Math.max(30, parseInt(process.env.R2_SIGNED_URL_TTL_SECONDS || '120', 10) || 120));
  const signedUrl = createPresignedR2DownloadUrl({
    key: fileRow.stored_rel_path,
    expiresSeconds: ttl,
    filename: fileRow.original_name
  }, cfg);
  res.json({ success: true, provider: 'r2', expiresInSeconds: ttl, signedUrl });
});

// 9. Billing, Plans & Razorpay Checkout
router.get('/billing/plans', requireAuth, async (req, res) => {
  const subscription = await getEffectiveSubscription(req.saasUser.orgId);
  const payments = await queryAll(
    'SELECT id, plan_code, amount_inr, currency, razorpay_order_id, razorpay_payment_id, status, created_at FROM payments WHERE org_id = ? ORDER BY created_at DESC LIMIT 20',
    [req.saasUser.orgId]
  );
  res.json({ success: true, plans: Object.values(PLANS), subscription, payments });
});

router.post('/billing/create-order', requireAuth, requireOrgAdmin, async (req, res) => {
  try {
    const { planCode } = req.body;
    const order = await createRazorpayOrder({ orgId: req.saasUser.orgId, userId: req.saasUser.id, planCode });
    res.json({ success: true, ...order });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/billing/verify-payment', requireAuth, requireOrgAdmin, async (req, res) => {
  try {
    const subscription = await verifyAndActivateRazorpayPayment({
      orgId: req.saasUser.orgId,
      ...req.body
    });
    res.json({ success: true, subscription });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

router.post('/billing/webhook', async (req, res) => {
  if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
    return res.status(503).json({ success: false, error: 'Webhook secret not configured.' });
  }
  const sig = req.headers['x-razorpay-signature'] || '';
  const rawBuf = Buffer.isBuffer(req.rawBody)
    ? req.rawBody
    : (Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {})));

  if (!verifyWebhookSignature(rawBuf, sig)) {
    return res.status(400).json({ success: false, error: 'Invalid webhook signature.' });
  }

  const rawEventId = req.headers['x-razorpay-event-id'];
  const eventId = typeof rawEventId === 'string' ? rawEventId.trim() : '';
  if (!eventId || !/^[A-Za-z0-9_.-]{4,128}$/.test(eventId)) {
    return res.status(400).json({ success: false, error: 'Missing or invalid x-razorpay-event-id header.' });
  }

  let payload = {};
  try {
    payload = Buffer.isBuffer(req.body) ? JSON.parse(rawBuf.toString('utf8')) : (req.body || {});
  } catch (e) {
    return res.status(400).json({ success: false, error: 'Invalid JSON payload.' });
  }

  try {
    const result = await processRazorpayWebhook({ eventId, payload });
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Webhook processing failed.' });
  }
});

// 10. Super-Admin Platform Dashboard & Database Backup
router.get('/admin/overview', requireAuth, requireSuperAdmin, async (req, res) => {
  const orgs = await queryAll(`
    SELECT o.*, s.plan_code, s.status as sub_status, s.scans_used, s.scan_limit, s.expires_at,
      (SELECT COUNT(*) FROM saas_users u WHERE u.org_id = o.id) as member_count,
      (SELECT COUNT(*) FROM verifications v WHERE v.org_id = o.id) as total_verifications
    FROM organizations o
    LEFT JOIN subscriptions s ON o.id = s.org_id
    ORDER BY o.created_at DESC
  `);
  const revenueRow = await queryOne("SELECT COALESCE(SUM(amount_inr), 0) as total_inr FROM payments WHERE status = 'CAPTURED'");
  const totalScans = (await queryOne('SELECT COUNT(*) as c FROM verifications')).c;
  const totalUsers = (await queryOne('SELECT COUNT(*) as c FROM saas_users')).c;

  res.json({
    success: true,
    runtimeDriver: isPostgres() ? 'postgresql' : 'sqlite',
    metrics: {
      totalOrganizations: orgs.length,
      totalUsers: Number(totalUsers),
      totalVerifications: Number(totalScans),
      totalRevenueInr: Number(revenueRow.total_inr)
    },
    organizations: orgs
  });
});

router.post('/admin/orgs/:orgId/status', requireAuth, requireSuperAdmin, async (req, res) => {
  const { status } = req.body;
  if (!['ACTIVE', 'SUSPENDED'].includes(status)) {
    return res.status(400).json({ success: false, error: 'Invalid status.' });
  }
  await execute('UPDATE organizations SET status = ? WHERE id = ?', [status, req.params.orgId]);
  res.json({ success: true, orgId: req.params.orgId, status });
});

router.get('/admin/backup', requireAuth, requireSuperAdmin, (req, res) => {
  if (isPostgres()) {
    return res.status(501).json({ success: false, error: 'PostgreSQL active: use managed backups or pg_dump.' });
  }
  if (!fs.existsSync(sqlitePath)) return res.status(404).send('Database not found.');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="docuforensic-backup-${Date.now()}.db"`);
  fs.createReadStream(sqlitePath).pipe(res);
});

module.exports = router;
