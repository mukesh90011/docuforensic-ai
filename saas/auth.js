const crypto = require('crypto');
const { queryOne, execute } = require('./db');

const IS_PROD = process.env.NODE_ENV === 'production';
if (IS_PROD && !process.env.TOKEN_SECRET) {
  throw new Error('FATAL: TOKEN_SECRET environment variable must be set in production.');
}
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string' || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, originalHash] = parts;
  if (!salt || !originalHash || !/^[0-9a-f]+$/i.test(originalHash)) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHash, 'hex');
  if (derived.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(derived, originalBuf);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function issueSaasToken(user) {
  const payload = {
    jti: crypto.randomUUID(),
    id: user.id,
    orgId: user.org_id,
    email: user.email,
    role: user.role,
    isSuperAdmin: Boolean(user.is_super_admin),
    exp: Date.now() + 24 * 60 * 60 * 1000
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(b64).digest('base64url');
  return `DFTOK.${b64}.${sig}`;
}

async function verifySaasToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'DFTOK') return null;
  const [, b64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(b64).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    const revoked = await queryOne('SELECT token_hash FROM revoked_tokens WHERE token_hash = ?', [hashToken(token)]);
    if (revoked) return null;
    return payload;
  } catch (e) {
    return null;
  }
}

async function revokeSaasToken(token) {
  if (!token) return;
  await execute(
    'INSERT INTO revoked_tokens (token_hash, revoked_at) VALUES (?, ?) ON CONFLICT (token_hash) DO NOTHING',
    [hashToken(token), new Date().toISOString()]
  );
}

function extractToken(req) {
  const auth = req.headers['authorization'] || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return '';
}

async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    const decoded = await verifySaasToken(token);
    if (!decoded || !decoded.orgId) {
      return res.status(401).json({ success: false, error: 'Unauthorized: Valid session token required.' });
    }
    req.saasUser = decoded;
    req.saasToken = token;
    next();
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Authentication check failed.' });
  }
}

function requireOrgAdmin(req, res, next) {
  if (!req.saasUser || (req.saasUser.role !== 'org_admin' && !req.saasUser.isSuperAdmin)) {
    return res.status(403).json({ success: false, error: 'Forbidden: Organization Admin role required.' });
  }
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.saasUser || !req.saasUser.isSuperAdmin) {
    return res.status(403).json({ success: false, error: 'Forbidden: Platform Super-Admin privileges required.' });
  }
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  issueSaasToken,
  verifySaasToken,
  revokeSaasToken,
  requireAuth,
  requireOrgAdmin,
  requireSuperAdmin
};
