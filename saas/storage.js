const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const uploadsBaseDir = process.env.DOCUFORENSIC_UPLOADS_DIR
  ? path.resolve(process.env.DOCUFORENSIC_UPLOADS_DIR)
  : path.join(__dirname, '..', 'uploads');
const orgUploadsRoot = path.join(uploadsBaseDir, 'orgs');
if (!fs.existsSync(orgUploadsRoot)) fs.mkdirSync(orgUploadsRoot, { recursive: true });

function getR2Config(override = null) {
  if (override) return override;
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = (process.env.R2_BUCKET_NAME || '').trim();
  const configured = Boolean(accountId && accessKeyId && secretAccessKey && bucket);
  return {
    configured,
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    host: accountId ? `${accountId}.r2.cloudflarestorage.com` : '',
    protocol: 'https',
    region: 'auto',
    service: 's3'
  };
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function getSigningKey(secretKey, dateStamp, region, service) {
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function encodeR2Path(key) {
  return key.split('/').map(seg => encodeURIComponent(seg)).join('/');
}

function buildOrgObjectKey({ orgId, fileId, sha256, ext }) {
  const safeOrg = String(orgId).replace(/[^A-Za-z0-9_-]/g, '');
  const safeFile = String(fileId).replace(/[^A-Za-z0-9_-]/g, '');
  const safeExt = String(ext || '.bin').toLowerCase().replace(/[^a-z0-9.]/g, '');
  return `orgs/${safeOrg}/${safeFile}-${String(sha256).slice(0, 8)}${safeExt}`;
}

function signR2Request({ method, key, payloadHash = 'UNSIGNED-PAYLOAD', cfg }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const canonicalUri = `/${cfg.bucket}/${encodeR2Path(key)}`;
  const canonicalHeaders = `host:${cfg.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/${cfg.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, cfg.service);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    url: `${cfg.protocol || 'https'}://${cfg.host}${canonicalUri}`,
    headers: {
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      'Authorization': `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    }
  };
}

function createPresignedR2DownloadUrl({ key, expiresSeconds = 120, filename = 'document' }, r2Override = null) {
  const cfg = getR2Config(r2Override);
  if (!cfg.configured) {
    throw new Error('Cloudflare R2 is not configured.');
  }

  const ttl = Math.min(300, Math.max(30, parseInt(expiresSeconds, 10) || 120));
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${cfg.region}/${cfg.service}/aws4_request`;
  const canonicalUri = `/${cfg.bucket}/${encodeR2Path(key)}`;
  const safeFilename = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');

  const queryParams = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': 'host',
    'response-content-disposition': `attachment; filename="${safeFilename}"`
  });
  queryParams.sort();
  const canonicalQuery = queryParams.toString().replace(/\+/g, '%20');

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${cfg.host}\n`,
    'host',
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, cfg.service);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return `${cfg.protocol || 'https'}://${cfg.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

async function putPrivateFile({ orgId, fileId, sha256, ext, tempFilePath, buffer, contentType }, r2Override = null) {
  const cfg = getR2Config(r2Override);
  const objectKey = buildOrgObjectKey({ orgId, fileId, sha256, ext });

  if (cfg.configured) {
    const signed = signR2Request({ method: 'PUT', key: objectKey, payloadHash: sha256Hex(buffer), cfg });
    const resp = await fetch(signed.url, {
      method: 'PUT',
      headers: { ...signed.headers, 'Content-Type': contentType || 'application/octet-stream' },
      body: buffer
    });
    if (!resp.ok) {
      throw new Error(`Cloudflare R2 upload failed with status ${resp.status}`);
    }
    if (tempFilePath && fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    return { provider: 'r2', storedRelPath: objectKey };
  }

  const orgDir = path.join(orgUploadsRoot, orgId);
  if (!fs.existsSync(orgDir)) fs.mkdirSync(orgDir, { recursive: true });
  const relPath = path.join(orgId, `${fileId}-${sha256.slice(0, 8)}${ext}`);
  const destPath = path.join(orgUploadsRoot, relPath);
  if (tempFilePath && fs.existsSync(tempFilePath)) {
    fs.renameSync(tempFilePath, destPath);
  } else {
    fs.writeFileSync(destPath, buffer);
  }
  return { provider: 'local', storedRelPath: relPath };
}

async function deletePrivateFile({ storedRelPath }, r2Override = null) {
  const cfg = getR2Config(r2Override);
  if (cfg.configured && storedRelPath.startsWith('orgs/')) {
    const signed = signR2Request({ method: 'DELETE', key: storedRelPath, payloadHash: sha256Hex(''), cfg });
    const resp = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
    if (!resp.ok && resp.status !== 204 && resp.status !== 404) {
      throw new Error(`Cloudflare R2 delete failed with status ${resp.status}`);
    }
    return { deleted: true, provider: 'r2' };
  }

  const absPath = path.resolve(orgUploadsRoot, storedRelPath);
  if (absPath.startsWith(path.resolve(orgUploadsRoot)) && fs.existsSync(absPath)) {
    fs.unlinkSync(absPath);
    return { deleted: true, provider: 'local' };
  }
  return { deleted: false, provider: 'local' };
}

async function sendPrivateFile({ storedRelPath, mimeType, originalName, res }, r2Override = null) {
  const safeName = path.basename(originalName || 'document').replace(/[^a-zA-Z0-9._-]/g, '_');
  const cfg = getR2Config(r2Override);

  if (cfg.configured && storedRelPath.startsWith('orgs/')) {
    const signedUrl = createPresignedR2DownloadUrl({
      key: storedRelPath,
      expiresSeconds: process.env.R2_SIGNED_URL_TTL_SECONDS || 120,
      filename: safeName
    }, cfg);
    const upstream = await fetch(signedUrl);
    if (!upstream.ok) return res.status(404).send('File missing from R2 storage.');
    const arr = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    return res.send(arr);
  }

  const absPath = path.resolve(orgUploadsRoot, storedRelPath);
  if (!absPath.startsWith(path.resolve(orgUploadsRoot)) || !fs.existsSync(absPath)) {
    return res.status(404).send('File missing from storage.');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  fs.createReadStream(absPath).pipe(res);
}

module.exports = {
  orgUploadsRoot,
  getR2Config,
  buildOrgObjectKey,
  createPresignedR2DownloadUrl,
  putPrivateFile,
  deletePrivateFile,
  sendPrivateFile
};
