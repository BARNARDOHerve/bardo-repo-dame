// IremboPay REST client and callback signature check.
// Docs: https://irembopay.gitbook.io/irembopay-api-docs
import crypto from 'node:crypto';

const SANDBOX_URL = 'https://api.sandbox.irembopay.com';
const TOLERANCE_MS = 5 * 60 * 1000;

// There is deliberately no production mode: live payments stay impossible until
// licensing, identity checks and payouts exist.
export function loadConfig(env) {
  const mode = env.IREMBOPAY_MODE || 'off';
  if (mode === 'off') return { mode };
  if (mode === 'simulator') {
    return {
      mode,
      baseUrl: null, // set once the local simulator is listening
      secretKey: env.IREMBOPAY_SECRET_KEY || crypto.randomBytes(24).toString('hex'),
      paymentAccount: 'TST-RWF',
      productCode: 'PC-SIMULATOR',
      apiVersion: '2',
    };
  }
  if (mode === 'sandbox') {
    const missing = ['IREMBOPAY_SECRET_KEY', 'IREMBOPAY_PAYMENT_ACCOUNT', 'IREMBOPAY_PRODUCT_CODE'].filter((k) => !env[k]);
    if (missing.length) throw new Error(`IremboPay sandbox mode needs ${missing.join(', ')}`);
    return {
      mode,
      baseUrl: SANDBOX_URL,
      secretKey: env.IREMBOPAY_SECRET_KEY,
      paymentAccount: env.IREMBOPAY_PAYMENT_ACCOUNT,
      productCode: env.IREMBOPAY_PRODUCT_CODE,
      apiVersion: env.IREMBOPAY_API_VERSION || '2',
    };
  }
  throw new Error('IREMBOPAY_MODE must be off, simulator or sandbox; live payments are disabled');
}

export class IremboPayError extends Error {
  constructor(code, status, detail) {
    super(`IremboPay request failed: ${code}${detail ? ` (${detail})` : ''}`);
    this.code = code;
    this.status = status;
    // A 4xx answer means IremboPay refused the request. Anything else may have gone through.
    this.refused = status >= 400 && status < 500;
  }
}

export function createClient(config) {
  async function call(method, path, body) {
    let response;
    try {
      response = await fetch(config.baseUrl + path, {
        method,
        headers: {
          'irembopay-secretKey': config.secretKey,
          'X-API-Version': config.apiVersion,
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new IremboPayError('UNREACHABLE', 0);
    }
    const payload = await response.json().catch(() => null);
    // Errors look like { success: false, message, errors: [{ code, field, detail }] }.
    if (!response.ok || payload?.success === false || !payload?.data) {
      const first = payload?.errors?.[0];
      const code = first?.code || payload?.message || `HTTP_${response.status}`;
      throw new IremboPayError(String(code).slice(0, 80), response.status, first?.detail);
    }
    return payload.data;
  }

  return {
    createInvoice: ({ transactionId, amount, expiryAt }) =>
      call('POST', '/payments/invoices', {
        transactionId,
        paymentAccountIdentifier: config.paymentAccount,
        paymentItems: [{ code: config.productCode, quantity: 1, unitAmount: amount }],
        description: 'DAME wallet deposit',
        expiryAt: expiryAt.toISOString(),
        language: 'EN',
      }),
    initiatePush: ({ phone, provider, invoiceNumber }) =>
      call('POST', '/payments/transactions/initiate', {
        accountIdentifier: phone,
        paymentProvider: provider,
        invoiceNumber,
      }),
    // Accepts an invoice number or our own transactionId.
    getInvoice: (reference) => call('GET', `/payments/invoices/${encodeURIComponent(reference)}`),
  };
}

// Header: "t=<milliseconds>,s=<hex HMAC-SHA256 of `t#rawBody`>".
export function signCallback(rawBody, secretKey, timestamp = Date.now()) {
  const signature = crypto.createHmac('sha256', secretKey).update(`${timestamp}#`).update(rawBody).digest('hex');
  return `t=${timestamp},s=${signature}`;
}

export function verifySignature(rawBody, header, secretKey, now = Date.now()) {
  if (typeof header !== 'string') return false;
  const parts = Object.fromEntries(header.split(',').map((part) => part.trim().split('=')));
  if (!/^\d{1,16}$/.test(parts.t || '') || !/^[a-f0-9]{64}$/i.test(parts.s || '')) return false;
  if (Math.abs(now - Number(parts.t)) > TOLERANCE_MS) return false;
  const expected = signCallback(rawBody, secretKey, parts.t).split('s=')[1];
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts.s, 'hex'));
}
