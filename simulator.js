// A stand-in for the IremboPay sandbox, for use until real test keys exist.
// Request and callback formats follow the public docs, and errors have the shape the real
// sandbox sends. What happens after a failed or unanswered prompt is not documented: here
// the invoice simply stays unpaid.
import http from 'node:http';
import crypto from 'node:crypto';
import { signCallback } from './irembopay.js';

const PAYS = { MTN: '0781234567', AIRTEL: '0731234567' }; // IremboPay's documented success numbers
const PAYS_WITHOUT_CALLBACK = '0781111111'; // simulator only: tests a lost callback
const PREFIXES = { MTN: /^07[89]/, AIRTEL: /^07[23]/ };

export async function startSimulator({ secretKey, callbackUrl, delayMs = 3000 }) {
  const invoices = new Map();
  const timers = new Set();

  const find = (ref) => invoices.get(ref) || [...invoices.values()].find((i) => i.transactionId === ref);

  async function pay(invoice, sendCallback) {
    const now = new Date().toISOString();
    Object.assign(invoice, { paymentStatus: 'PAID', paidAt: now, updatedAt: now, paymentReference: 'SIM' + crypto.randomBytes(8).toString('hex') });
    if (!sendCallback) return;
    const body = JSON.stringify({ success: true, data: { ...invoice, paymentMethod: 'MOMO_PUSH' } });
    try {
      await fetch(typeof callbackUrl === 'function' ? callbackUrl() : callbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'irembopay-signature': signCallback(body, secretKey) }, body });
    } catch (e) {
      console.warn('Simulator could not deliver a callback:', e.message);
    }
  }

  function handle(req, body) {
    const ok = (data) => [200, { message: 'Success', success: true, data }];
    const errors = (status, message, list) => [status, { message, success: false, errors: list }];
    const refuse = (status, code, field = null) => errors(status, code, [{ code, field, detail: code }]);
    if (req.headers['irembopay-secretkey'] !== secretKey) return errors(401, 'Unauthorized', [{ code: 'AUTHENTICATION_FAILED', field: null, detail: 'Unauthorized' }]);

    if (req.method === 'POST' && req.url === '/payments/invoices') {
      const { transactionId, paymentAccountIdentifier, paymentItems, expiryAt } = body;
      if (!transactionId) return refuse(400, 'TRANSACTION_ID_MISSING');
      if (find(transactionId)) return refuse(400, 'DUPLICATE_TRANSACTION_ID');
      if (!paymentAccountIdentifier) return refuse(400, 'PAYMENT_ACCOUNT_MISSING');
      if (!paymentItems?.length) return refuse(400, 'PRODUCT_MISSING');
      const invoice = {
        invoiceNumber: '88' + crypto.randomInt(1e9, 1e10),
        transactionId,
        paymentAccountIdentifier,
        paymentItems,
        amount: paymentItems.reduce((sum, i) => sum + i.unitAmount * i.quantity, 0),
        currency: 'RWF',
        paymentStatus: 'NEW',
        createdAt: new Date().toISOString(),
        expiryAt,
      };
      invoices.set(invoice.invoiceNumber, invoice);
      return ok(invoice);
    }

    if (req.method === 'POST' && req.url === '/payments/transactions/initiate') {
      const { accountIdentifier, paymentProvider, invoiceNumber } = body;
      const missing = [['PAYMENT_PROVIDER_MISSING', 'paymentProvider'], ['PHONE_NUMBER_MISSING', 'accountIdentifier'], ['INVOICE_MISSING', 'invoiceNumber']]
        .filter(([, field]) => !body[field]).map(([code, field]) => ({ code, field, detail: `${field} is required` }));
      if (missing.length) return errors(400, 'Invalid request', missing);
      const invoice = invoices.get(invoiceNumber);
      if (!invoice) return refuse(404, 'INVOICE_NOT_FOUND');
      if (invoice.paymentStatus === 'PAID') return refuse(400, 'INVOICE_ALREADY_PAID');
      if (invoice.expiryAt && Date.parse(invoice.expiryAt) < Date.now()) return refuse(400, 'INVOICE_EXPIRED');
      if (!PREFIXES[paymentProvider]) return refuse(400, 'BAD_PAYMENT_PROVIDER');
      if (!PREFIXES[paymentProvider].test(accountIdentifier || '')) return refuse(400, 'PAYMENT_PROVIDER_ERROR');
      const lost = accountIdentifier === PAYS_WITHOUT_CALLBACK;
      if (lost || accountIdentifier === PAYS[paymentProvider]) {
        const timer = setTimeout(() => { timers.delete(timer); pay(invoice, !lost); }, delayMs);
        timers.add(timer);
      }
      return ok({ accountIdentifier, paymentProvider, invoiceNumber, amount: invoice.amount, referenceId: crypto.randomUUID() });
    }

    const match = req.method === 'GET' && req.url.match(/^\/payments\/invoices\/([^/?]+)$/);
    if (match) {
      const invoice = find(decodeURIComponent(match[1]));
      return invoice ? ok(invoice) : refuse(404, 'INVOICE_NOT_FOUND');
    }
    return refuse(404, 'NOT_FOUND');
  }

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let status, payload;
      try {
        [status, payload] = handle(req, raw ? JSON.parse(raw) : {});
      } catch {
        [status, payload] = [400, { success: false, errors: [{ code: 'BAD_REQUEST' }] }];
      }
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => { timers.forEach(clearTimeout); server.close(); },
  };
}
