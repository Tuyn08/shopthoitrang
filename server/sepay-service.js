'use strict';

const crypto = require('crypto');
const { SePayPgClient } = require('sepay-pg-node');

const ALLOWED_PAYMENT_METHODS = new Set(['BANK_TRANSFER', 'CARD', 'NAPAS_BANK_TRANSFER', '']);

function getSePayConfig(overrides = {}) {
  const merchantId = String(overrides.merchantId ?? process.env.SEPAY_MERCHANT_ID ?? '').trim();
  const secretKey = String(overrides.secretKey ?? process.env.SEPAY_SECRET_KEY ?? '').trim();
  const ipnSecret = String(overrides.ipnSecret ?? process.env.SEPAY_IPN_SECRET ?? secretKey).trim();

  const rawEnv = String(overrides.env ?? process.env.SEPAY_ENV ?? '').trim().toLowerCase();
  const env =
    rawEnv === 'sandbox' || rawEnv === 'production'
      ? rawEnv
      : merchantId.toUpperCase().startsWith('SP-TEST-')
        ? 'sandbox'
        : 'production';

  return { env, merchantId, secretKey, ipnSecret };
}

function isSePayConfigured(overrides = {}) {
  const cfg = getSePayConfig(overrides);
  return Boolean(cfg.merchantId && cfg.secretKey);
}

function buildSePayClient(overrides = {}) {
  const cfg = getSePayConfig(overrides);
  if (!cfg.merchantId || !cfg.secretKey) {
    const err = new Error('Chưa cấu hình SEPAY_MERCHANT_ID và SEPAY_SECRET_KEY trong biến môi trường.');
    err.status = 503;
    throw err;
  }
  return {
    cfg,
    client: new SePayPgClient({
      env: cfg.env,
      merchant_id: cfg.merchantId,
      secret_key: cfg.secretKey,
    }),
  };
}

function createSePayCheckout({
  order,
  baseUrl,
  paymentMethod = 'BANK_TRANSFER',
  configOverrides = {},
}) {
  if (!order || !order.code) {
    const err = new Error('Thiếu thông tin đơn hàng để thanh toán SePay.');
    err.status = 400;
    throw err;
  }

  const amount = Math.round(Number(order.total) || 0);
  if (amount < 1000) {
    const err = new Error('Số tiền thanh toán SePay tối thiểu là 1.000 đ.');
    err.status = 400;
    throw err;
  }

  const { cfg, client } = buildSePayClient(configOverrides);
  const cleanBase = String(baseUrl || `http://localhost:${process.env.PORT || 3001}`).replace(/\/+$/, '');
  const encodedCode = encodeURIComponent(order.code);
  const chosenMethod = ALLOWED_PAYMENT_METHODS.has(paymentMethod) ? paymentMethod : 'BANK_TRANSFER';

  const params = {
    operation: 'PURCHASE',
    order_invoice_number: order.code,
    order_amount: amount,
    currency: 'VND',
    order_description: `Thanh toan don hang ${order.code}`,
    success_url: `${cleanBase}/payment/sepay/return?code=${encodedCode}&status=success`,
    error_url: `${cleanBase}/payment/sepay/return?code=${encodedCode}&status=error`,
    cancel_url: `${cleanBase}/payment/sepay/return?code=${encodedCode}&status=cancel`,
  };
  if (chosenMethod) {
    params.payment_method = chosenMethod;
  }

  const fields = client.checkout.initOneTimePaymentFields(params);
  const checkoutUrl = client.checkout.initCheckoutUrl();

  return {
    checkoutUrl,
    fields,
    env: cfg.env,
  };
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifySePayIpnSecret(headers = {}, configOverrides = {}) {
  const cfg = getSePayConfig(configOverrides);
  const expectedSecrets = [...new Set([cfg.ipnSecret, cfg.secretKey].filter(Boolean))];
  if (!expectedSecrets.length) return false;

  const lowerHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    lowerHeaders[k.toLowerCase()] = String(v ?? '').trim();
  }

  const xSecret = lowerHeaders['x-secret-key'] || '';
  const authHeader = lowerHeaders['authorization'] || '';
  const apiKeyMatch = authHeader.match(/^(?:Apikey|Bearer)\s+(.+)$/i);
  const provided = xSecret || (apiKeyMatch ? apiKeyMatch[1].trim() : '');

  if (!provided) return false;
  return expectedSecrets.some((secret) => timingSafeEquals(provided, secret));
}

function parseSePayIpnPayload(body = {}) {
  if (!body || typeof body !== 'object') {
    return { isPaid: false, orderCode: '', amount: 0 };
  }

  const orderObj = body.order && typeof body.order === 'object' ? body.order : null;
  const txObj = body.transaction && typeof body.transaction === 'object' ? body.transaction : null;

  const orderCode = String(
    orderObj?.order_invoice_number ||
    body.order_invoice_number ||
    ''
  )
    .trim()
    .toUpperCase();

  const rawAmount =
    txObj?.transaction_amount ??
    orderObj?.order_amount ??
    body.order_amount ??
    0;
  const amount = Math.round(Number(rawAmount) || 0);

  const notificationType = String(body.notification_type || '').trim().toUpperCase();
  const orderStatus = String(orderObj?.order_status || '').trim().toUpperCase();
  const isPaid = notificationType === 'ORDER_PAID' || orderStatus === 'CAPTURED';

  return { isPaid, orderCode, amount, notificationType, orderStatus };
}

function parseSePayRetrieveResponse(res, fallbackCode = '') {
  const payload = res?.data ?? res;
  const unwrapped = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  const orderObj = unwrapped?.order && typeof unwrapped.order === 'object' ? unwrapped.order : unwrapped;
  if (!orderObj || typeof orderObj !== 'object') return null;

  const status = String(orderObj.order_status || '').trim().toUpperCase();
  const amount = Math.round(Number(orderObj.order_amount) || 0);
  const orderCode = String(orderObj.order_invoice_number || fallbackCode || '').trim().toUpperCase();
  return {
    isPaid: status === 'CAPTURED',
    orderCode,
    amount,
    status,
  };
}

async function retrieveSePayOrder(orderCode, configOverrides = {}) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode || !isSePayConfigured(configOverrides)) return null;

  const { client } = buildSePayClient(configOverrides);
  try {
    const res = await client.order.retrieve(cleanCode);
    return parseSePayRetrieveResponse(res, cleanCode);
  } catch {
    return null;
  }
}

function resolveRequestBaseUrl(req) {
  const explicit = String(process.env.APP_BASE_URL || '').trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  if (req && typeof req.get === 'function') {
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    if (host) return `${proto === 'https' ? 'https' : 'http'}://${host}`;
  }
  const renderUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim();
  if (renderUrl) return renderUrl.replace(/\/+$/, '');
  return `http://localhost:${process.env.PORT || 3001}`;
}

module.exports = {
  getSePayConfig,
  isSePayConfigured,
  createSePayCheckout,
  verifySePayIpnSecret,
  parseSePayIpnPayload,
  parseSePayRetrieveResponse,
  retrieveSePayOrder,
  resolveRequestBaseUrl,
  ALLOWED_PAYMENT_METHODS,
};
