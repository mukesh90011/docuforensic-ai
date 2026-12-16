'use strict';

/**
 * DocuForensic AI - reconstructed single-file Express server
 *
 * IMPORTANT:
 * - No Gmail username/password or hardcoded email credentials are included.
 * - Configure email with RESEND_API_KEY or BREVO_API_KEY, or optional SMTP_* vars.
 * - Set TOKEN_SECRET and SIGNING_SECRET in production.
 * - Node.js 20+ recommended (Node 22 LTS preferred).
 *
 * Install:
 *   npm i express cors multer
 * Optional SMTP support:
 *   npm i nodemailer
 *
 * Run:
 *   node server.js
 */

try { require('dotenv').config(); } catch (_) {}

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const dns = require('dns').promises;
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const app = express();
const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(ROOT, 'uploads'));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const DB_FILE = path.join(DATA_DIR, 'docuforensic-store.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

if (IS_PROD && (!process.env.TOKEN_SECRET || !process.env.SIGNING_SECRET)) {
  throw new Error('Production requires TOKEN_SECRET and SIGNING_SECRET environment variables.');
}
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
const SIGNING_SECRET = process.env.SIGNING_SECRET || crypto.randomBytes(32).toString('hex');
const OWNER_EMAIL = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();

app.disable('x-powered-by');
app.set('trust proxy', IS_PROD ? 1 : false);
app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map(s => s.trim()).filter(Boolean)
    : (IS_PROD ? false : true),
  credentials: false,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// -----------------------------
// Persistent JSON store
// -----------------------------
const defaultDb = () => ({
  users: [],
  registry: [],
  policeFlags: [],
  scans: [],
  activity: [],
  loginHistory: [],
  bannedEmails: [],
  uploads: [],
  otpChallenges: [],
  resetTokens: [],
  demoRecords: [],
  settings: { createdAt: new Date().toISOString() }
});

let db = defaultDb();
try {
  if (fs.existsSync(DB_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db = { ...defaultDb(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  }
} catch (err) {
  console.error('Database load failed; starting with empty store:', err.message);
}

let saveQueue = Promise.resolve();
function saveDb() {
  saveQueue = saveQueue.then(async () => {
    const tmp = DB_FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
    await fs.promises.rename(tmp, DB_FILE);
  }).catch(err => console.error('Database save failed:', err));
  return saveQueue;
}
function id(prefix = '') { return prefix + crypto.randomUUID(); }
function now() { return new Date().toISOString(); }
function cleanEmail(value) { return String(value || '').trim().toLowerCase(); }
function safeText(value, max = 500) { return String(value ?? '').trim().slice(0, max); }
function publicUser(user) {
  if (!user) return null;
  const { passwordHash, password, ...safe } = user;
  return safe;
}
function timingSafeEqualText(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}

// -----------------------------
// Security helpers
// -----------------------------
const loginAttempts = new Map();
function rateLimit(key, max = 12, windowMs = 10 * 60 * 1000) {
  const t = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || t - entry.start > windowMs) {
    loginAttempts.set(key, { start: t, count: 1 });
    return false;
  }
  entry.count++;
  return entry.count > max;
}
function ipAddress(req) {
  return safeText(req.ip || req.socket?.remoteAddress || 'unknown', 80);
}
function makeToken(payload, ttlSeconds = 60 * 60 * 12) {
  const body = Buffer.from(JSON.stringify({
    ...payload,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    jti: crypto.randomUUID()
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function readToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(parts[0]).digest('base64url');
  if (!timingSafeEqualText(expected, parts[1])) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) { return null; }
}
function getBearer(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}
function auth(required = true) {
  return (req, res, next) => {
    const payload = readToken(getBearer(req));
    if (!payload?.sub) {
      if (!required) { req.user = null; return next(); }
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    const user = db.users.find(u => u.id === payload.sub && u.disabled !== true);
    if (!user) return res.status(401).json({ success: false, message: 'Invalid session.' });
    req.user = user;
    req.authPayload = payload;
    next();
  };
}
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || (!roles.includes(req.user.role) && req.user.role !== 'owner')) {
      return res.status(403).json({ success: false, message: 'Insufficient permission.' });
    }
    next();
  };
}
function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== 'owner') {
    return res.status(403).json({ success: false, message: 'Owner access required.' });
  }
  next();
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(String(password), salt, 64);
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`;
}
async function verifyPassword(password, encoded) {
  if (!encoded || !String(encoded).startsWith('scrypt$')) return false;
  const [, salt, hash] = String(encoded).split('$');
  if (!salt || !hash) return false;
  const derived = await scrypt(String(password), salt, 64);
  return timingSafeEqualText(Buffer.from(derived).toString('hex'), hash);
}
function validPassword(p) {
  return typeof p === 'string' && p.length >= 10 && p.length <= 200 &&
    /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);
}
function logActivity(action, user, details = {}) {
  db.activity.unshift({
    id: id('act_'), action: safeText(action, 100),
    userId: user?.id || null, email: user?.email || null,
    details, ip: 'server', createdAt: now()
  });
  db.activity = db.activity.slice(0, 5000);
  void saveDb();
}

// -----------------------------
// External HTTP helper with timeout
// -----------------------------
function requestJson(url, options = {}, timeoutMs = 9000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(parsed, {
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: timeoutMs
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { raw += chunk; if (raw.length > 2_000_000) req.destroy(new Error('Response too large')); });
      res.on('end', () => {
        let data;
        try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = { raw: raw.slice(0, 1000) }; }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const e = new Error(`External service returned ${res.statusCode}`);
          e.statusCode = res.statusCode; e.data = data; return reject(e);
        }
        resolve(data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('External request timed out')));
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// -----------------------------
// Email: NO hardcoded Gmail credentials
// -----------------------------
async function sendEmail({ to, subject, html, text: plainText }) {
  const recipient = cleanEmail(to);
  if (!recipient) throw new Error('Recipient email is required.');
  const from = process.env.EMAIL_FROM || process.env.BREVO_FROM || process.env.RESEND_FROM;
  if (!from) throw new Error('Set EMAIL_FROM (verified sender) in environment variables.');

  if (process.env.RESEND_API_KEY) {
    return requestJson('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ from, to: [recipient], subject, html, text: plainText })
    });
  }
  if (process.env.BREVO_API_KEY) {
    const [name, address] = from.includes('<')
      ? [from.split('<')[0].trim().replace(/^"|"$/g, ''), from.match(/<([^>]+)>/)?.[1] || from]
      : ['DocuForensic AI', from];
    return requestJson('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender: { name, email: address },
        to: [{ email: recipient }],
        subject, htmlContent: html || '', textContent: plainText || ''
      })
    });
  }
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    let nodemailer;
    try { nodemailer = require('nodemailer'); }
    catch (_) { throw new Error('SMTP configured but nodemailer is not installed. Run: npm i nodemailer'); }
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      tls: { rejectUnauthorized: true },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
    });
    return transporter.sendMail({ from, to: recipient, subject, html, text: plainText });
  }
  throw new Error('Email is not configured. Set RESEND_API_KEY or BREVO_API_KEY (or SMTP_* variables).');
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// -----------------------------
// Upload configuration
// -----------------------------
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 12);
    cb(null, `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 20 * 1024 * 1024), files: 5 },
  fileFilter: (_req, file, cb) => {
    const allowed = new Set([
      'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
      'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword'
    ]);
    if (!allowed.has(file.mimetype)) return cb(new Error('Unsupported file type.'));
    cb(null, true);
  }
});

// -----------------------------
// Health and basic routes
// -----------------------------
app.get('/api/health', (_req, res) => res.json({
  success: true, status: 'ok', service: 'DocuForensic AI',
  timestamp: now(), environment: NODE_ENV
}));
app.get('/api/status', (_req, res) => res.json({
  success: true, status: 'running', emailConfigured: Boolean(
    process.env.RESEND_API_KEY || process.env.BREVO_API_KEY ||
    (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
  )
}));

// -----------------------------
// Authentication
// -----------------------------
app.post('/api/auth/register', async (req, res, next) => {
  try {
    const name = safeText(req.body.name, 100);
    const email = cleanEmail(req.body.email);
    const password = req.body.password;
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !validPassword(password)) {
      return res.status(400).json({ success: false, message: 'Valid name/email and a password of 10+ chars with upper, lower and number are required.' });
    }
    if (db.users.some(u => u.email === email)) return res.status(409).json({ success: false, message: 'Email already registered.' });
    if (db.bannedEmails.includes(email)) return res.status(403).json({ success: false, message: 'This email is blocked.' });
    const user = {
      id: id('usr_'), name, email, passwordHash: await hashPassword(password),
      role: 'citizen', verifiedGmail: false, emailVerified: false,
      disabled: false, createdAt: now(), updatedAt: now()
    };
    db.users.push(user);
    await saveDb();
    logActivity('user_registered', user);
    const token = makeToken({ sub: user.id, role: user.role });
    res.status(201).json({ success: true, user: publicUser(user), token });
  } catch (e) { next(e); }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const email = cleanEmail(req.body.email);
    const password = String(req.body.password || '');
    const key = `${ipAddress(req)}:${email}`;
    if (rateLimit(key, 10, 10 * 60 * 1000)) return res.status(429).json({ success: false, message: 'Too many login attempts. Try later.' });
    const user = db.users.find(u => u.email === email);
    if (!user || user.disabled || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }
    const token = makeToken({ sub: user.id, role: user.role });
    db.loginHistory.unshift({ id: id('login_'), userId: user.id, email, ip: ipAddress(req), userAgent: safeText(req.headers['user-agent'], 250), createdAt: now() });
    db.loginHistory = db.loginHistory.slice(0, 3000);
    await saveDb();
    logActivity('user_login', user);
    res.json({ success: true, user: publicUser(user), token });
  } catch (e) { next(e); }
});

app.get('/api/auth/me', auth(), (req, res) => res.json({ success: true, user: publicUser(req.user) }));
app.post('/api/auth/logout', auth(), (req, res) => {
  // Stateless bearer token expires naturally; client must discard it.
  logActivity('user_logout', req.user);
  res.json({ success: true, message: 'Logged out. Remove the token from the client.' });
});
app.post('/api/auth/change-password', auth(), async (req, res, next) => {
  try {
    if (!await verifyPassword(String(req.body.currentPassword || ''), req.user.passwordHash)) {
      return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
    }
    if (!validPassword(req.body.newPassword)) return res.status(400).json({ success: false, message: 'New password does not meet policy.' });
    req.user.passwordHash = await hashPassword(req.body.newPassword);
    req.user.updatedAt = now();
    await saveDb();
    res.json({ success: true, message: 'Password updated. Please sign in again on other devices.' });
  } catch (e) { next(e); }
});

// Email verification: OTP is never returned or logged by the server.
app.post('/api/auth/send-otp', auth(), async (req, res, next) => {
  try {
    const code = String(crypto.randomInt(100000, 1000000));
    const challenge = { id: id('otp_'), userId: req.user.id, codeHash: crypto.createHash('sha256').update(code).digest('hex'), expiresAt: Date.now() + 10 * 60 * 1000, attempts: 0 };
    db.otpChallenges = db.otpChallenges.filter(x => x.userId !== req.user.id);
    db.otpChallenges.push(challenge);
    await saveDb();
    await sendEmail({
      to: req.user.email, subject: 'DocuForensic AI email verification',
      text: `Your verification code is ${code}. It expires in 10 minutes.`,
      html: `<p>Your verification code is <b>${code}</b>. It expires in 10 minutes.</p>`
    });
    res.json({ success: true, message: 'Verification code sent.' });
  } catch (e) { next(e); }
});
app.post('/api/auth/verify-otp', auth(), async (req, res) => {
  const code = String(req.body.code || '');
  const challenge = db.otpChallenges.find(x => x.userId === req.user.id && x.expiresAt > Date.now());
  if (!challenge || ++challenge.attempts > 5) return res.status(400).json({ success: false, message: 'Code expired or unavailable.' });
  const hash = crypto.createHash('sha256').update(code).digest('hex');
  if (!timingSafeEqualText(hash, challenge.codeHash)) {
    await saveDb();
    return res.status(400).json({ success: false, message: 'Invalid verification code.' });
  }
  req.user.emailVerified = true;
  req.user.verifiedGmail = true; // legacy field retained; means verified email, not Gmail-specific.
  db.otpChallenges = db.otpChallenges.filter(x => x.id !== challenge.id);
  await saveDb();
  res.json({ success: true, message: 'Email verified.' });
});

// Password reset: one-time random token; token is sent by email, never logged.
app.post('/api/auth/forgot-password', async (req, res, next) => {
  try {
    const email = cleanEmail(req.body.email);
    const user = db.users.find(u => u.email === email);
    // Same response whether or not the email exists.
    if (user) {
      const raw = crypto.randomBytes(32).toString('hex');
      db.resetTokens = db.resetTokens.filter(x => x.userId !== user.id);
      db.resetTokens.push({
        id: id('rst_'), userId: user.id,
        tokenHash: crypto.createHash('sha256').update(raw).digest('hex'),
        expiresAt: Date.now() + 30 * 60 * 1000
      });
      await saveDb();
      const link = `${process.env.APP_BASE_URL || 'http://localhost:3000'}/reset-password?token=${encodeURIComponent(raw)}`;
      await sendEmail({ to: user.email, subject: 'Reset your DocuForensic AI password', text: `Reset your password: ${link}`, html: `<p><a href="${escapeHtml(link)}">Reset password</a></p>` });
    }
    res.json({ success: true, message: 'If the account exists, a reset link has been sent.' });
  } catch (e) { next(e); }
});
app.post('/api/auth/reset-password', async (req, res, next) => {
  try {
    const raw = String(req.body.token || '');
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    const entry = db.resetTokens.find(x => x.tokenHash === hash && x.expiresAt > Date.now());
    if (!entry) return res.status(400).json({ success: false, message: 'Reset token is invalid or expired.' });
    if (!validPassword(req.body.password)) return res.status(400).json({ success: false, message: 'Password does not meet policy.' });
    const user = db.users.find(u => u.id === entry.userId);
    if (!user) return res.status(400).json({ success: false, message: 'Account not found.' });
    user.passwordHash = await hashPassword(req.body.password);
    user.updatedAt = now();
    db.resetTokens = db.resetTokens.filter(x => x.id !== entry.id);
    await saveDb();
    res.json({ success: true, message: 'Password reset successful.' });
  } catch (e) { next(e); }
});

// -----------------------------
// User, admin and activity routes
// -----------------------------
app.get('/api/users/me', auth(), (req, res) => res.json({ success: true, user: publicUser(req.user) }));
app.get('/api/users', auth(), requireOwner, (_req, res) => res.json({ success: true, users: db.users.map(publicUser) }));
app.patch('/api/admin/users/:id/role', auth(), requireOwner, async (req, res) => {
  const allowed = ['citizen', 'issuer', 'police', 'admin', 'owner'];
  const role = String(req.body.role || '');
  if (!allowed.includes(role)) return res.status(400).json({ success: false, message: 'Invalid role.' });
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
  user.role = role;
  user.updatedAt = now();
  await saveDb();
  res.json({ success: true, user: publicUser(user) });
});
app.patch('/api/admin/users/:id/disable', auth(), requireOwner, async (req, res) => {
  const user = db.users.find(u => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found.' });
  user.disabled = Boolean(req.body.disabled);
  await saveDb();
  res.json({ success: true, user: publicUser(user) });
});
app.delete('/api/admin/users/:id', auth(), requireOwner, async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ success: false, message: 'You cannot delete your own owner account.' });
  const index = db.users.findIndex(u => u.id === req.params.id);
  if (index < 0) return res.status(404).json({ success: false, message: 'User not found.' });
  db.users.splice(index, 1);
  await saveDb();
  res.json({ success: true, message: 'User deleted.' });
});
app.get('/api/admin/activity', auth(), requireOwner, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 1000);
  res.json({ success: true, activity: db.activity.slice(0, limit) });
});
app.get('/api/admin/login-history', auth(), requireOwner, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 100), 1), 1000);
  res.json({ success: true, logins: db.loginHistory.slice(0, limit) });
});
app.post('/api/admin/record-activity', auth(), requireRole('admin'), async (req, res) => {
  logActivity(safeText(req.body.action || 'admin_activity', 100), req.user, { note: safeText(req.body.note, 500) });
  res.json({ success: true });
});
app.post('/api/admin/record-login', auth(), async (req, res) => {
  db.loginHistory.unshift({ id: id('login_'), userId: req.user.id, email: req.user.email, ip: ipAddress(req), createdAt: now() });
  await saveDb();
  res.json({ success: true });
});

// -----------------------------
// Document registry and signatures
// -----------------------------
function signRecord(record) {
  return crypto.createHmac('sha256', SIGNING_SECRET).update(JSON.stringify(record)).digest('hex');
}
app.post('/api/registry/issue-signed', auth(), requireRole('issuer', 'admin'), async (req, res) => {
  const title = safeText(req.body.title, 200);
  const documentHash = safeText(req.body.documentHash, 128);
  if (!title || !/^[a-f0-9]{32,128}$/i.test(documentHash)) {
    return res.status(400).json({ success: false, message: 'Title and valid document hash are required.' });
  }
  const record = {
    id: id('doc_'), title, documentHash: documentHash.toLowerCase(),
    ownerId: req.user.id, ownerEmail: req.user.email,
    issuerId: req.user.id, issuedAt: now(),
    metadata: req.body.metadata && typeof req.body.metadata === 'object' ? req.body.metadata : {}
  };
  record.signature = signRecord(record);
  db.registry.unshift(record);
  await saveDb();
  res.status(201).json({ success: true, record });
});
app.post('/api/registry/verify-signature', async (req, res) => {
  const record = db.registry.find(x => x.id === safeText(req.body.id, 100));
  if (!record) return res.status(404).json({ success: false, message: 'Record not found.' });
  const { signature, ...unsigned } = record;
  const expected = signRecord(unsigned);
  res.json({ success: true, valid: timingSafeEqualText(signature, expected), document: {
    id: record.id, title: record.title, documentHash: record.documentHash, issuedAt: record.issuedAt
  }});
});
app.get('/api/registry', auth(), (req, res) => {
  const own = req.user.role === 'owner' || req.user.role === 'admin' || req.user.role === 'issuer';
  const records = own ? db.registry : db.registry.filter(r => r.ownerId === req.user.id);
  res.json({ success: true, records });
});
app.get('/api/registry/:id', auth(), (req, res) => {
  const record = db.registry.find(x => x.id === req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found.' });
  if (record.ownerId !== req.user.id && !['owner', 'admin', 'issuer'].includes(req.user.role)) return res.status(403).json({ success: false, message: 'Access denied.' });
  res.json({ success: true, record });
});
app.delete('/api/registry/:id', auth(), requireOwner, async (req, res) => {
  db.registry = db.registry.filter(x => x.id !== req.params.id);
  await saveDb();
  res.json({ success: true });
});

// -----------------------------
// Police flags and scan records
// -----------------------------
app.post('/api/police/flag', auth(), requireRole('police', 'admin'), async (req, res) => {
  const targetId = safeText(req.body.userId, 100);
  const reason = safeText(req.body.reason, 1000);
  if (!targetId || !reason) return res.status(400).json({ success: false, message: 'User ID and reason are required.' });
  const flag = { id: id('flag_'), targetId, reason, createdBy: req.user.id, createdAt: now(), status: 'open' };
  db.policeFlags.unshift(flag);
  await saveDb();
  res.status(201).json({ success: true, flag });
});
app.get('/api/police/flags', auth(), requireRole('police', 'admin'), (_req, res) => res.json({ success: true, flags: db.policeFlags }));
app.patch('/api/police/flags/:id', auth(), requireRole('police', 'admin'), async (req, res) => {
  const flag = db.policeFlags.find(x => x.id === req.params.id);
  if (!flag) return res.status(404).json({ success: false, message: 'Flag not found.' });
  flag.status = ['open', 'reviewing', 'closed'].includes(req.body.status) ? req.body.status : flag.status;
  flag.updatedAt = now();
  await saveDb();
  res.json({ success: true, flag });
});
app.post('/api/scan/record', auth(), async (req, res) => {
  const scan = {
    id: id('scan_'), userId: req.user.id,
    fileName: safeText(req.body.fileName, 200),
    result: safeText(req.body.result, 100),
    score: Number.isFinite(Number(req.body.score)) ? Math.max(0, Math.min(100, Number(req.body.score))) : null,
    details: req.body.details && typeof req.body.details === 'object' ? req.body.details : {},
    createdAt: now()
  };
  db.scans.unshift(scan);
  await saveDb();
  res.status(201).json({ success: true, scan });
});
app.get('/api/scan/history', auth(), (req, res) => res.json({
  success: true, scans: db.scans.filter(x => x.userId === req.user.id || req.user.role === 'owner')
}));

// -----------------------------
// File upload / vault
// -----------------------------
app.post('/api/uploads/save', auth(), upload.array('files', 5), async (req, res) => {
  const files = (req.files || []).map(file => ({
    id: id('file_'), userId: req.user.id,
    originalName: safeText(file.originalname, 200),
    storedName: file.filename, mimeType: file.mimetype,
    size: file.size, path: file.path, createdAt: now()
  }));
  db.uploads.unshift(...files);
  await saveDb();
  res.status(201).json({ success: true, files: files.map(({ path: _p, ...f }) => f) });
});
app.get('/api/uploads', auth(), (req, res) => {
  const files = db.uploads.filter(f => f.userId === req.user.id || req.user.role === 'owner')
    .map(({ path: _p, ...f }) => f);
  res.json({ success: true, files });
});
app.get('/api/uploads/:id/download', auth(), (req, res) => {
  const file = db.uploads.find(f => f.id === req.params.id);
  if (!file) return res.status(404).json({ success: false, message: 'File not found.' });
  if (file.userId !== req.user.id && req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Access denied.' });
  if (!fs.existsSync(file.path)) return res.status(404).json({ success: false, message: 'Stored file is missing.' });
  res.download(file.path, path.basename(file.originalName));
});
app.delete('/api/uploads/:id', auth(), async (req, res) => {
  const file = db.uploads.find(f => f.id === req.params.id);
  if (!file) return res.status(404).json({ success: false, message: 'File not found.' });
  if (file.userId !== req.user.id && req.user.role !== 'owner') return res.status(403).json({ success: false, message: 'Access denied.' });
  try { if (fs.existsSync(file.path)) await fs.promises.unlink(file.path); } catch (_) {}
  db.uploads = db.uploads.filter(f => f.id !== file.id);
  await saveDb();
  res.json({ success: true });
});

// -----------------------------
// Document checksum and government ID format checks
// These checks validate format/checksum only; they do NOT verify identity
// against government databases.
// -----------------------------
function verhoeffValidate(num) {
  const d = [
    [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],
    [2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],
    [4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],
    [6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],
    [8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]
  ];
  const p = [
    [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],
    [5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
    [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],
    [2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]
  ];
  let c = 0;
  const arr = String(num).replace(/\D/g, '').split('').reverse().map(Number);
  for (let i = 0; i < arr.length; i++) c = d[c][p[i % 8][arr[i]]];
  return c === 0;
}
app.post('/api/verify/gov-id-checksum', (req, res) => {
  const type = String(req.body.type || '').toLowerCase();
  const value = String(req.body.idValue || '').replace(/\s/g, '').toUpperCase();
  let valid = false, message = 'Unsupported ID type.';
  if (type === 'aadhaar') {
    valid = /^\d{12}$/.test(value) && verhoeffValidate(value);
    message = valid ? 'Aadhaar format/checksum is valid; identity is not verified.' : 'Invalid Aadhaar format or checksum.';
  } else if (type === 'pan') {
    valid = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(value);
    message = valid ? 'PAN format is valid; PAN database match is not verified.' : 'Invalid PAN format.';
  } else if (type === 'gstin') {
    valid = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value);
    message = valid ? 'GSTIN structure is valid; GST registration is not verified.' : 'Invalid GSTIN structure.';
  }
  res.json({ success: true, type, valid, message }); // Never echo sensitive ID value.
});
app.post('/api/verify/ifsc', async (req, res) => {
  const ifsc = String(req.body.ifsc || '').trim().toUpperCase();
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return res.status(400).json({ success: false, valid: false, message: 'Invalid IFSC format.' });
  try {
    const data = await requestJson(`https://ifsc.razorpay.com/${encodeURIComponent(ifsc)}`);
    res.json({ success: true, valid: true, bank: data });
  } catch (_) { res.json({ success: true, valid: false, message: 'IFSC not found or verification service unavailable.' }); }
});
app.post('/api/verify/domain', async (req, res) => {
  const domain = String(req.body.domain || '').trim().toLowerCase();
  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(domain)) {
    return res.status(400).json({ success: false, valid: false, message: 'Invalid domain.' });
  }
  try {
    const [addresses, mx] = await Promise.all([
      dns.lookup(domain, { all: true }).catch(() => []),
      dns.resolveMx(domain).catch(() => [])
    ]);
    res.json({ success: true, valid: addresses.length > 0, domain, hasMx: mx.length > 0, addresses, mx });
  } catch (_) { res.json({ success: true, valid: false, domain, hasMx: false }); }
});

// API Setu bridge is intentionally labelled as not integrated unless provider credentials
// and a real provider API implementation are supplied.
app.post('/api/verify/api-setu-bridge', auth(), (req, res) => {
  res.status(501).json({
    success: false, connected: false,
    message: 'Live API Setu/DigiLocker verification is not implemented in this server. Configure an approved provider integration before claiming government verification.'
  });
});
app.post('/api/verify/ai-vision-forensics', auth(), (req, res) => {
  res.status(501).json({
    success: false, analyzed: false,
    message: 'AI vision forensic analysis is not connected in this server. This endpoint does not call Gemini or another AI model.'
  });
});

// -----------------------------
// PIN code, currency, IP and utility endpoints
// -----------------------------
app.get('/api/pincode/:pin', async (req, res) => {
  const pin = String(req.params.pin || '');
  if (!/^\d{6}$/.test(pin)) return res.status(400).json({ success: false, message: 'PIN code must be 6 digits.' });
  try {
    const data = await requestJson(`https://api.postalpincode.in/pincode/${pin}`);
    const first = Array.isArray(data) ? data[0] : null;
    res.json({ success: true, data: first || null });
  } catch (_) { res.status(502).json({ success: false, message: 'Postal service unavailable.' }); }
});
app.get('/api/currency', async (req, res) => {
  const base = String(req.query.base || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(base)) return res.status(400).json({ success: false, message: 'Invalid currency code.' });
  try {
    const data = await requestJson(`https://open.er-api.com/v6/latest/${base}`);
    res.json({ success: true, data });
  } catch (_) { res.status(502).json({ success: false, message: 'Currency service unavailable.' }); }
});
app.get('/api/ip-location', async (req, res) => {
  // Do not accept arbitrary IPs from unauthenticated callers.
  const ip = ipAddress(req).replace(/^::ffff:/, '');
  try {
    const data = await requestJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
    res.json({ success: true, location: {
      city: data.city, region: data.region, country: data.country_name,
      timezone: data.timezone, org: data.org
    }});
  } catch (_) { res.json({ success: true, location: null, message: 'IP location unavailable.' }); }
});

// -----------------------------
// Owner-only database operations and legacy compatibility
// -----------------------------
app.get('/api/db/sync', auth(), requireOwner, (_req, res) => {
  res.json({ success: true, data: {
    users: db.users.map(publicUser),
    registry: db.registry, policeFlags: db.policeFlags,
    scans: db.scans, activity: db.activity,
    bannedEmails: db.bannedEmails
  }});
});
app.post('/api/db/client-sync', auth(), requireOwner, async (req, res) => {
  // Deliberately does not replace the server database with arbitrary client data.
  logActivity('client_sync_requested', req.user);
  res.json({ success: true, message: 'Client sync request recorded; server remains authoritative.' });
});
app.post('/api/admin/ban-email', auth(), requireOwner, async (req, res) => {
  const email = cleanEmail(req.body.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: 'Valid email required.' });
  if (!db.bannedEmails.includes(email)) db.bannedEmails.push(email);
  await saveDb();
  res.json({ success: true });
});
app.delete('/api/admin/ban-email', auth(), requireOwner, async (req, res) => {
  const email = cleanEmail(req.body.email || req.query.email);
  db.bannedEmails = db.bannedEmails.filter(x => x !== email);
  await saveDb();
  res.json({ success: true });
});

// Demo data is disabled unless explicitly enabled and is never mixed silently into live records.
app.post('/api/admin/demo-data', auth(), requireOwner, async (req, res) => {
  if (process.env.ENABLE_DEMO_DATA !== 'true') return res.status(403).json({ success: false, message: 'Demo data is disabled. Set ENABLE_DEMO_DATA=true to enable.' });
  const record = { id: id('demo_'), label: 'DEMO ONLY', createdAt: now(), sample: true };
  db.demoRecords.push(record);
  await saveDb();
  res.json({ success: true, record });
});

// -----------------------------
// Portfolio / resume compatibility endpoints
// -----------------------------
app.get('/api/portfolio', (_req, res) => {
  res.json({ success: true, portfolio: {
    name: process.env.PORTFOLIO_NAME || 'DocuForensic AI',
    title: process.env.PORTFOLIO_TITLE || 'Document verification platform',
    description: process.env.PORTFOLIO_DESCRIPTION || '',
    links: []
  }});
});
app.post('/api/resume/contact', async (req, res, next) => {
  try {
    const name = safeText(req.body.name, 100);
    const email = cleanEmail(req.body.email);
    const message = safeText(req.body.message, 3000);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !message) {
      return res.status(400).json({ success: false, message: 'Name, valid email and message are required.' });
    }
    const destination = process.env.CONTACT_EMAIL;
    if (!destination) return res.status(503).json({ success: false, message: 'Contact email is not configured.' });
    await sendEmail({
      to: destination, subject: `Website contact from ${name}`,
      text: `From: ${name} (${email})\n\n${message}`,
      html: `<p>From: ${escapeHtml(name)} (${escapeHtml(email)})</p><p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>`
    });
    res.json({ success: true, message: 'Message sent.' });
  } catch (e) { next(e); }
});

// -----------------------------
// Static frontend and fallback
// -----------------------------
if (fs.existsSync(PUBLIC_DIR)) app.use(express.static(PUBLIC_DIR, { index: false, maxAge: IS_PROD ? '1h' : 0 }));
app.get('/api/*', (_req, res) => res.status(404).json({ success: false, message: 'API route not found.' }));
app.get('*', (req, res) => {
  const index = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(index)) return res.sendFile(index);
  res.status(404).send('DocuForensic AI server is running. Frontend public/index.html was not found.');
});

// -----------------------------
// Error handler
// -----------------------------
app.use((err, req, res, _next) => {
  console.error(`[${now()}] ${req.method} ${req.originalUrl}:`, err.message);
  if (res.headersSent) return;
  const status = err instanceof multer.MulterError ? 400 : (err.statusCode || 500);
  res.status(status).json({
    success: false,
    message: status >= 500 ? 'Internal server error.' : err.message
  });
});

const server = app.listen(PORT, () => {
  console.log(`DocuForensic AI server listening on port ${PORT}`);
  console.log(`Environment: ${NODE_ENV}`);
  console.log(`Data file: ${DB_FILE}`);
  console.log(`Uploads: ${UPLOAD_DIR}`);
  console.log(`Email provider: ${
    process.env.RESEND_API_KEY ? 'Resend' :
    process.env.BREVO_API_KEY ? 'Brevo' :
    process.env.SMTP_HOST ? 'SMTP' : 'not configured'
  }`);
});

async function shutdown(signal) {
  console.log(`${signal} received; shutting down...`);
  server.close(async () => {
    await saveDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = app;
