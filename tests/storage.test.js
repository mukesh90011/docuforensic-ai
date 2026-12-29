const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const {
  buildOrgObjectKey,
  createPresignedR2DownloadUrl,
  getR2Config,
  putPrivateFile,
  sendPrivateFile,
  deletePrivateFile
} = require('../saas/storage');

test('Cloudflare R2 Object Key Scoping & Short-Lived SigV4 Presigned URL', () => {
  const key = buildOrgObjectKey({
    orgId: 'org_123/../../evil',
    fileId: 'FILE-999',
    sha256: 'abcdef1234567890',
    ext: '.pdf'
  });
  assert.strictEqual(key, 'orgs/org_123evil/FILE-999-abcdef12.pdf');
  assert.strictEqual(key.includes('..'), false);

  const mockCfg = {
    configured: true,
    accountId: 'acc123',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'SECRETEXAMPLE',
    bucket: 'docuforensic-private',
    host: 'acc123.r2.cloudflarestorage.com',
    protocol: 'https',
    region: 'auto',
    service: 's3'
  };

  const url = createPresignedR2DownloadUrl({
    key,
    expiresSeconds: 120,
    filename: 'passport.pdf'
  }, mockCfg);

  assert.ok(url.startsWith('https://acc123.r2.cloudflarestorage.com/docuforensic-private/orgs/'));
  assert.ok(url.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256'));
  assert.ok(url.includes('X-Amz-Expires=120'));
  assert.ok(url.includes('X-Amz-Signature='));
  assert.ok(url.includes('response-content-disposition=attachment'));

  assert.strictEqual(getR2Config().configured, false);
});

test('Cloudflare R2 Mock Server Round-Trip (Signed PUT -> Presigned GET -> Signed DELETE)', async () => {
  const store = new Map();
  const server = http.createServer((req, res) => {
    const cleanPath = req.url.split('?')[0];
    if (req.method === 'PUT') {
      assert.ok((req.headers.authorization || '').startsWith('AWS4-HMAC-SHA256 '));
      assert.ok(req.headers['x-amz-content-sha256']);
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        store.set(cleanPath, Buffer.concat(chunks));
        res.writeHead(200);
        res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      assert.ok(req.url.includes('X-Amz-Signature='));
      const data = store.get(cleanPath);
      if (!data) { res.writeHead(404); return res.end(); }
      res.writeHead(200);
      return res.end(data);
    }
    if (req.method === 'DELETE') {
      assert.ok((req.headers.authorization || '').startsWith('AWS4-HMAC-SHA256 '));
      store.delete(cleanPath);
      res.writeHead(204);
      return res.end();
    }
    res.writeHead(405);
    res.end();
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const mockCfg = {
      configured: true,
      accountId: 'localmock',
      accessKeyId: 'AKIAMOCK',
      secretAccessKey: 'SECRETMOCK',
      bucket: 'private-bucket',
      host: `127.0.0.1:${port}`,
      protocol: 'http',
      region: 'auto',
      service: 's3'
    };

    const buf = Buffer.from('PRIVATE_DOC_BYTES_123');
    const up = await putPrivateFile({
      orgId: 'org_mock_1',
      fileId: 'FILE-MOCK-1',
      sha256: '1234567890abcdef',
      ext: '.pdf',
      buffer: buf,
      contentType: 'application/pdf'
    }, mockCfg);

    assert.strictEqual(up.provider, 'r2');
    assert.strictEqual(up.storedRelPath, 'orgs/org_mock_1/FILE-MOCK-1-12345678.pdf');

    // Mock Express res object for sendPrivateFile
    const headers = {};
    let sentBody = null;
    const mockRes = {
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
      status: () => mockRes,
      send: (b) => { sentBody = b; }
    };
    await sendPrivateFile({
      storedRelPath: up.storedRelPath,
      mimeType: 'application/pdf',
      originalName: 'secret.pdf',
      res: mockRes
    }, mockCfg);

    assert.strictEqual(Buffer.compare(sentBody, buf), 0);
    assert.strictEqual(headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(headers['content-disposition'], 'attachment; filename="secret.pdf"');

    const del = await deletePrivateFile({ storedRelPath: up.storedRelPath }, mockCfg);
    assert.strictEqual(del.deleted, true);
    assert.strictEqual(store.size, 0);
  } finally {
    server.close();
  }
});
