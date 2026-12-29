const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

// Isolate SQLite test state away from live data/docuforensic.db
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-webhook-test-'));
process.env.DOCUFORENSIC_DATA_DIR = tempDataDir;
delete process.env.DATABASE_URL;

const { closeDatabase } = require('../saas/db');
test.after(async () => {
  await closeDatabase();
  if (fs.existsSync(tempDataDir)) {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});

const WEBHOOK_SECRET = 'test_webhook_secret_local_only';

function signBody(bodyStr, secret = WEBHOOK_SECRET) {
  return crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
}

async function startIsolatedWebhookServer() {
  const prevSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

  const app = express();
  app.use(express.json({ limit: '5mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
  app.use('/api/saas', require('../saas/routes'));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/saas`,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      if (prevSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
      else process.env.RAZORPAY_WEBHOOK_SECRET = prevSecret;
    }
  };
}

test('Razorpay Webhook: Missing, Empty, Invalid, Valid & Duplicate x-razorpay-event-id', async () => {
  const srv = await startIsolatedWebhookServer();
  try {
    const BASE = srv.baseUrl;
    const ts = Date.now();
    const orgA = await (await fetch(`${BASE}/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'WebA', email: `wh_a_${ts}@a.com`, password: 'Password@123', organizationName: `WhA_${ts}` })
    })).json();
    const orgB = await (await fetch(`${BASE}/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'WebB', email: `wh_b_${ts}@b.com`, password: 'Password@123', organizationName: `WhB_${ts}` })
    })).json();

    const ord = await (await fetch(`${BASE}/billing/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orgA.token}` },
      body: JSON.stringify({ planCode: 'basic' })
    })).json();
    assert.strictEqual(ord.amountPaise, 49900);

    const validPayload = JSON.stringify({
      entity: 'event',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: `pay_cap_${ts}`,
            entity: 'payment',
            amount: 49900,
            currency: 'INR',
            status: 'captured',
            order_id: ord.orderId,
            notes: { orgId: orgB.organization.id }
          }
        }
      }
    });
    const validSig = signBody(validPayload);

    const missingEvt = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig },
      body: validPayload
    });
    assert.strictEqual(missingEvt.status, 400);

    const emptyEvt = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': '   ' },
      body: validPayload
    });
    assert.strictEqual(emptyEvt.status, 400);

    const invalidEvt = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': '../bad event!' },
      body: validPayload
    });
    assert.strictEqual(invalidEvt.status, 400);

    const stillFree = await (await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${orgA.token}` } })).json();
    assert.strictEqual(stillFree.subscription.plan_code, 'free');

    const stealRes = await fetch(`${BASE}/billing/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orgB.token}` },
      body: JSON.stringify({ razorpay_order_id: ord.orderId, razorpay_payment_id: 'pay_steal', razorpay_signature: 'sig' })
    });
    assert.strictEqual(stealRes.status, 400);

    const badWh = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': '0000bad', 'x-razorpay-event-id': `evt_bad_${ts}` },
      body: validPayload
    });
    assert.strictEqual(badWh.status, 400);

    const evtId = `evt_cap_${ts}`;
    const whOk = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': evtId },
      body: validPayload
    });
    const whOkJson = await whOk.json();
    assert.strictEqual(whOk.status, 200);
    assert.strictEqual(whOkJson.activated, true);
    assert.strictEqual(whOkJson.orgId, orgA.organization.id);

    const meA = await (await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${orgA.token}` } })).json();
    const meB = await (await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${orgB.token}` } })).json();
    assert.strictEqual(meA.subscription.plan_code, 'basic');
    assert.strictEqual(meA.subscription.scan_limit, 250);
    assert.strictEqual(meB.subscription.plan_code, 'free');

    const whDup = await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': validSig, 'x-razorpay-event-id': evtId },
      body: validPayload
    });
    const whDupJson = await whDup.json();
    assert.strictEqual(whDup.status, 200);
    assert.strictEqual(whDupJson.duplicate, true);
  } finally {
    await srv.close();
  }
});

test('Razorpay Webhook: payment.failed, Unknown Order & Amount Mismatch', async () => {
  const srv = await startIsolatedWebhookServer();
  try {
    const BASE = srv.baseUrl;
    const ts = Date.now();
    const orgC = await (await fetch(`${BASE}/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'WebC', email: `wh_c_${ts}@c.com`, password: 'Password@123', organizationName: `WhC_${ts}` })
    })).json();

    const ord = await (await fetch(`${BASE}/billing/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${orgC.token}` },
      body: JSON.stringify({ planCode: 'premium' })
    })).json();

    const mismatchPayload = JSON.stringify({
      entity: 'event',
      event: 'payment.captured',
      payload: { payment: { entity: { id: `pay_mis_${ts}`, amount: 100, currency: 'INR', status: 'captured', order_id: ord.orderId } } }
    });
    const misRes = await (await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signBody(mismatchPayload), 'x-razorpay-event-id': `evt_mis_${ts}` },
      body: mismatchPayload
    })).json();
    assert.strictEqual(misRes.rejected, true);

    const failPayload = JSON.stringify({
      entity: 'event',
      event: 'payment.failed',
      payload: { payment: { entity: { id: `pay_fail_${ts}`, amount: 149900, currency: 'INR', status: 'failed', order_id: ord.orderId } } }
    });
    const failRes = await (await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signBody(failPayload), 'x-razorpay-event-id': `evt_fail_${ts}` },
      body: failPayload
    })).json();
    assert.strictEqual(failRes.failedRecorded, true);

    const meC = await (await fetch(`${BASE}/me`, { headers: { Authorization: `Bearer ${orgC.token}` } })).json();
    assert.strictEqual(meC.subscription.plan_code, 'free');

    const unkPayload = JSON.stringify({
      entity: 'event',
      event: 'payment.captured',
      payload: { payment: { entity: { id: `pay_unk_${ts}`, amount: 49900, currency: 'INR', status: 'captured', order_id: `order_nonexistent_${ts}` } } }
    });
    const unkRes = await (await fetch(`${BASE}/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': signBody(unkPayload), 'x-razorpay-event-id': `evt_unk_${ts}` },
      body: unkPayload
    })).json();
    assert.strictEqual(unkRes.ignored, true);
  } finally {
    await srv.close();
  }
});
