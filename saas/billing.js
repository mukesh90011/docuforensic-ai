const crypto = require('crypto');
const { queryOne, execute, withTransaction } = require('./db');

const IS_PROD = process.env.NODE_ENV === 'production';

const PLANS = {
  free: {
    code: 'free',
    name: 'Free Starter',
    priceInr: 0,
    scanLimit: 15,
    durationDays: 30,
    features: ['15 AI Document Scans / month', 'ELA, Benford & Neural MLP Forensics', '1 Organization Seat', 'Standard Audit History']
  },
  basic: {
    code: 'basic',
    name: 'Basic Business',
    priceInr: 499,
    scanLimit: 250,
    durationDays: 30,
    features: ['250 AI Document Scans / month', 'Live IFSC, PIN, Forex & Verhoeff APIs', 'Up to 10 Organization Team Seats', 'Downloadable Forensic Reports']
  },
  premium: {
    code: 'premium',
    name: 'Premium Enterprise',
    priceInr: 1499,
    scanLimit: 999999,
    durationDays: 30,
    features: ['Unlimited AI Document Scans', 'Gemini Vision AI + Crypto QR Signing', 'Unlimited Team Seats & API Access', 'Priority Support & Audit Exports']
  }
};

async function getEffectiveSubscription(orgId, client = null) {
  let sub = await queryOne('SELECT * FROM subscriptions WHERE org_id = ?', [orgId], client);
  const now = new Date();
  if (!sub) {
    const startsAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    sub = {
      id: 'sub_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
      org_id: orgId,
      plan_code: 'free',
      status: 'ACTIVE',
      scan_limit: PLANS.free.scanLimit,
      scans_used: 0,
      starts_at: startsAt,
      expires_at: expiresAt,
      updated_at: startsAt
    };
    await execute(
      'INSERT INTO subscriptions (id, org_id, plan_code, status, scan_limit, scans_used, starts_at, expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id) DO NOTHING',
      [sub.id, sub.org_id, sub.plan_code, sub.status, sub.scan_limit, sub.scans_used, sub.starts_at, sub.expires_at, sub.updated_at],
      client
    );
    sub = await queryOne('SELECT * FROM subscriptions WHERE org_id = ?', [orgId], client);
  }

  // Enforce Expiry: Auto-downgrade expired paid plans to Free
  if (sub.plan_code !== 'free' && new Date(sub.expires_at).getTime() < now.getTime()) {
    const newExp = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await execute(
      'UPDATE subscriptions SET plan_code = ?, status = ?, scan_limit = ?, expires_at = ?, updated_at = ? WHERE org_id = ?',
      ['free', 'EXPIRED_DOWNGRADED', PLANS.free.scanLimit, newExp, now.toISOString(), orgId],
      client
    );
    sub = await queryOne('SELECT * FROM subscriptions WHERE org_id = ?', [orgId], client);
  }

  const plan = PLANS[sub.plan_code] || PLANS.free;
  const daysRemaining = Math.max(0, Math.ceil((new Date(sub.expires_at).getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
  return { ...sub, plan, daysRemaining };
}

async function consumeScanQuota(orgId) {
  const sub = await getEffectiveSubscription(orgId);
  const now = new Date().toISOString();
  const result = await execute(
    'UPDATE subscriptions SET scans_used = scans_used + 1, updated_at = ? WHERE org_id = ? AND scans_used < scan_limit',
    [now, orgId]
  );

  if (!result || result.changes === 0) {
    return {
      allowed: false,
      error: `Monthly scan quota reached (${sub.scans_used}/${sub.scan_limit}) on ${sub.plan.name} plan. Please upgrade or renew.`
    };
  }
  return { allowed: true, scansUsed: sub.scans_used + 1, scanLimit: sub.scan_limit };
}

async function createRazorpayOrder({ orgId, userId, planCode }) {
  if (typeof planCode !== 'string' || !Object.prototype.hasOwnProperty.call(PLANS, planCode)) {
    throw new Error('Select a valid paid plan (basic or premium).');
  }
  const plan = PLANS[planCode];
  if (!plan || plan.priceInr <= 0) {
    throw new Error('Select a valid paid plan (basic or premium).');
  }

  const keyId = process.env.RAZORPAY_KEY_ID || '';
  if (keyId.startsWith('rzp_live_') && process.env.ALLOW_LIVE_PAYMENTS !== 'true') {
    throw new Error('LIVE Razorpay payments are disabled. Use rzp_test_* keys or explicitly enable ALLOW_LIVE_PAYMENTS=true.');
  }
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (IS_PROD && (!keyId || !keySecret)) {
    throw new Error('Razorpay credentials are not configured for production.');
  }

  const amountPaise = plan.priceInr * 100;
  let orderId = 'order_test_' + Date.now();
  let mode = 'RAZORPAY_SANDBOX_SIMULATION';

  if (keyId && keySecret) {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: `rcpt_${orgId.slice(0, 12)}_${Date.now()}`,
        notes: { orgId, planCode }
      })
    });
    const data = await resp.json();
    if (!resp.ok || !data.id) {
      throw new Error(data.error?.description || 'Razorpay order creation failed');
    }
    orderId = data.id;
    mode = 'RAZORPAY_LIVE_API';
  }

  const paymentId = 'payrec_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
  await execute(
    'INSERT INTO payments (id, org_id, user_id, plan_code, amount_inr, currency, razorpay_order_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [paymentId, orgId, userId, planCode, plan.priceInr, 'INR', orderId, 'CREATED', new Date().toISOString()]
  );

  return { orderId, amountPaise, amountInr: plan.priceInr, currency: 'INR', keyId: keyId || 'rzp_test_sandbox_demo', plan, mode };
}

async function activateSubscriptionForOrder({ paymentRow, razorpayPaymentId, signatureValue, client = null }) {
  const targetPlan = PLANS[paymentRow.plan_code];
  if (!targetPlan) {
    throw new Error('Unknown plan associated with payment order.');
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + targetPlan.durationDays * 24 * 60 * 60 * 1000).toISOString();

  await execute(
    'UPDATE payments SET razorpay_payment_id = ?, razorpay_signature = ?, status = ? WHERE id = ?',
    [razorpayPaymentId || ('pay_' + Date.now()), signatureValue || 'verified', 'CAPTURED', paymentRow.id],
    client
  );

  await getEffectiveSubscription(paymentRow.org_id, client);

  await execute(
    `UPDATE subscriptions
     SET plan_code = ?, status = 'ACTIVE', scan_limit = ?, scans_used = 0,
         razorpay_order_id = ?, razorpay_payment_id = ?, starts_at = ?, expires_at = ?, updated_at = ?
     WHERE org_id = ?`,
    [
      targetPlan.code,
      targetPlan.scanLimit,
      paymentRow.razorpay_order_id,
      razorpayPaymentId || 'verified',
      now.toISOString(),
      expiresAt,
      now.toISOString(),
      paymentRow.org_id
    ],
    client
  );

  return getEffectiveSubscription(paymentRow.org_id, client);
}

async function verifyAndActivateRazorpayPayment({ orgId, razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  if (typeof razorpay_order_id !== 'string' || !razorpay_order_id.trim()) {
    throw new Error('Valid razorpay_order_id is required.');
  }
  const paymentRow = await queryOne('SELECT * FROM payments WHERE razorpay_order_id = ? AND org_id = ?', [razorpay_order_id, orgId]);
  if (!paymentRow) {
    throw new Error('Order not found for this organization.');
  }
  if (paymentRow.status === 'CAPTURED') {
    throw new Error('Duplicate payment verification rejected: order already captured.');
  }

  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (IS_PROD && !keySecret) {
    throw new Error('Razorpay secret missing in production.');
  }

  if (keySecret && !razorpay_order_id.startsWith('order_test_')) {
    const expected = crypto.createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');
    const expBuf = Buffer.from(expected, 'hex');
    const sigBuf = Buffer.from(String(razorpay_signature || ''), 'hex');
    if (expBuf.length !== sigBuf.length || !crypto.timingSafeEqual(expBuf, sigBuf)) {
      await execute('UPDATE payments SET status = ? WHERE id = ?', ['SIGNATURE_FAILED', paymentRow.id]);
      throw new Error('Razorpay payment signature verification failed!');
    }
  } else if (IS_PROD && razorpay_order_id.startsWith('order_test_')) {
    throw new Error('Sandbox test orders are disabled in production.');
  }

  return withTransaction(async (client) => {
    const freshRow = await queryOne('SELECT * FROM payments WHERE id = ?', [paymentRow.id], client);
    if (freshRow.status === 'CAPTURED') {
      throw new Error('Duplicate payment verification rejected: order already captured.');
    }
    return activateSubscriptionForOrder({
      paymentRow: freshRow,
      razorpayPaymentId: razorpay_payment_id || ('pay_test_' + Date.now()),
      signatureValue: razorpay_signature || 'sandbox_verified',
      client
    });
  });
}

function verifyWebhookSignature(rawBody, signature) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
  if (!webhookSecret || !signature) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  const expBuf = Buffer.from(expected, 'hex');
  const sigBuf = Buffer.from(String(signature), 'hex');
  if (expBuf.length !== sigBuf.length) return false;
  return crypto.timingSafeEqual(expBuf, sigBuf);
}

async function processRazorpayWebhook({ eventId, payload }) {
  const eventName = payload?.event || '';
  const paymentEntity = payload?.payload?.payment?.entity;

  if (!eventId || typeof eventId !== 'string' || !/^[A-Za-z0-9_.-]{4,128}$/.test(eventId)) {
    throw new Error('Valid x-razorpay-event-id is required.');
  }

  return withTransaction(async (client) => {
    const ins = await execute(
      'INSERT INTO webhook_events (event_id, event_type, created_at) VALUES (?, ?, ?) ON CONFLICT (event_id) DO NOTHING',
      [eventId, eventName || 'unknown', new Date().toISOString()],
      client
    );
    if (!ins || ins.changes === 0) {
      return { received: true, duplicate: true };
    }

    if (!paymentEntity || !paymentEntity.order_id) {
      return { received: true, ignored: true, reason: 'No payment order_id in payload' };
    }

    const paymentRow = await queryOne('SELECT * FROM payments WHERE razorpay_order_id = ?', [paymentEntity.order_id], client);
    if (!paymentRow) {
      return { received: true, ignored: true, reason: 'Unknown order_id' };
    }

    if (eventName === 'payment.captured') {
      if (paymentEntity.status !== 'captured') {
        return { received: true, ignored: true, reason: 'Payment entity status is not captured' };
      }

      const expectedPaise = Number(paymentRow.amount_inr) * 100;
      const actualCurrency = (paymentEntity.currency || '').toUpperCase();
      const expectedCurrency = (paymentRow.currency || 'INR').toUpperCase();

      if (Number(paymentEntity.amount) !== expectedPaise || actualCurrency !== expectedCurrency) {
        await execute(
          'UPDATE payments SET status = ? WHERE id = ? AND status != ?',
          ['AMOUNT_MISMATCH', paymentRow.id, 'CAPTURED'],
          client
        );
        return { received: true, rejected: true, reason: 'Amount or currency mismatch' };
      }

      if (paymentRow.status === 'CAPTURED') {
        return { received: true, alreadyCaptured: true };
      }

      const sub = await activateSubscriptionForOrder({
        paymentRow,
        razorpayPaymentId: paymentEntity.id,
        signatureValue: 'webhook_verified',
        client
      });
      return { received: true, activated: true, orgId: paymentRow.org_id, planCode: sub.plan_code };
    }

    if (eventName === 'payment.failed') {
      if (paymentRow.status !== 'CAPTURED') {
        await execute(
          'UPDATE payments SET razorpay_payment_id = ?, status = ? WHERE id = ?',
          [paymentEntity.id || paymentRow.razorpay_payment_id, 'FAILED', paymentRow.id],
          client
        );
      }
      return { received: true, failedRecorded: true };
    }

    return { received: true, ignored: true };
  });
}

module.exports = {
  PLANS,
  getEffectiveSubscription,
  consumeScanQuota,
  createRazorpayOrder,
  verifyAndActivateRazorpayPayment,
  verifyWebhookSignature,
  processRazorpayWebhook
};
