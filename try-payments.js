// Tries the IremboPay calls DAME makes, one published test number at a time, and prints what
// comes back. Uses the real sandbox when the three test values are in .env, and the local
// stand-in otherwise. There is no way to reach the live service from here.
//   npm run pay:test                  all four test numbers
//   npm run pay:test -- 0781234567    one of them
import crypto from 'node:crypto';
import http from 'node:http';
import { loadConfig, createClient, verifySignature } from './irembopay.js';
import { startSimulator } from './simulator.js';

// Only IremboPay's test numbers are accepted, so no real phone is ever prompted.
const NUMBERS = [
  { phone: '0781234567', provider: 'MTN', paid: true },
  { phone: '0780123456', provider: 'MTN', paid: false },
  { phone: '0731234567', provider: 'AIRTEL', paid: true },
  { phone: '0730123456', provider: 'AIRTEL', paid: false },
];
const AMOUNT = 100;
const KEYS = ['IREMBOPAY_SECRET_KEY', 'IREMBOPAY_PAYMENT_ACCOUNT', 'IREMBOPAY_PRODUCT_CODE'];

function stop(message) {
  console.error(message);
  process.exit(1);
}

const chosen = process.argv[2] ? NUMBERS.filter((n) => n.phone === process.argv[2]) : NUMBERS;
if (!chosen.length) stop(`Use one of the test numbers: ${NUMBERS.map((n) => n.phone).join(', ')}`);

const sandbox = process.env.IREMBOPAY_MODE === 'sandbox' || KEYS.some((key) => process.env[key]);
let config;
try {
  config = loadConfig({ ...process.env, IREMBOPAY_MODE: sandbox ? 'sandbox' : 'simulator' });
} catch (error) {
  stop(`${error.message}. Add them to .env.`);
}

const callbacks = new Set();
let listener, simulator;
if (!sandbox) {
  listener = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    const genuine = verifySignature(raw, req.headers['irembopay-signature'], config.secretKey);
    if (genuine) callbacks.add(JSON.parse(raw).data.transactionId);
    res.writeHead(genuine ? 200 : 401).end();
  });
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  simulator = await startSimulator({ secretKey: config.secretKey, callbackUrl: `http://127.0.0.1:${listener.address().port}`, delayMs: 500 });
  config.baseUrl = simulator.url;
}

console.log(sandbox
  ? `Using the IremboPay SANDBOX (${config.baseUrl}, API version ${config.apiVersion}).`
  : 'Using the LOCAL STAND-IN, not IremboPay: no test keys in .env.');

const api = createClient(config);
const sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const waits = sandbox ? [4, 8, 16, 30, 30] : [1, 1];
let failures = 0;

for (const { phone, provider, paid } of chosen) {
  console.log(`\n=== ${provider} ${phone}: should ${paid ? 'be paid' : 'NOT be paid'}`);
  try {
    const transactionId = crypto.randomUUID();
    const invoice = await api.createInvoice({ transactionId, amount: AMOUNT, expiryAt: new Date(Date.now() + 15 * 60000) });
    console.log('1. Invoice created:', JSON.stringify(invoice));
    const push = await api.initiatePush({ phone, provider, invoiceNumber: invoice.invoiceNumber });
    console.log('2. Mobile money request sent:', JSON.stringify(push));
    let latest = invoice;
    for (const wait of waits) {
      await sleep(wait);
      latest = await api.getInvoice(invoice.invoiceNumber);
      if (latest.paymentStatus === 'PAID') break;
    }
    console.log('3. Status:', JSON.stringify(latest));
    if (!sandbox) console.log(`   Signed callback received: ${callbacks.has(transactionId) ? 'yes' : 'no'}`);

    const isPaid = latest.paymentStatus === 'PAID';
    // The same fields the app compares before it credits a wallet.
    const expected = { transactionId, invoiceNumber: invoice.invoiceNumber, amount: AMOUNT, currency: 'RWF', paymentAccountIdentifier: config.paymentAccount };
    const differs = Object.keys(expected).filter((key) => (key === 'amount' ? Number(latest[key]) : latest[key]) !== expected[key]);
    if (isPaid !== paid || (isPaid && differs.length)) failures++;
    if (isPaid !== paid) console.log(`PROBLEM: paymentStatus is ${latest.paymentStatus}.`);
    else if (isPaid && differs.length) console.log(`PROBLEM: DAME would not credit this. Different: ${differs.join(', ')}.`);
    else console.log(isPaid ? 'OK: paid, and DAME would credit it.' : 'OK: not paid, nothing to credit.');
  } catch (error) {
    failures++;
    console.log(`PROBLEM: ${error.message} (HTTP ${error.status ?? '-'})`);
    if (error.code === 'AUTHENTICATION_FAILED') {
      console.log('Check IREMBOPAY_SECRET_KEY in .env. It must be the TEST secret key.');
      break;
    }
  }
}

console.log(failures ? `\n${failures} problem(s).` : '\nAll as expected.');
listener?.close();
simulator?.close();
process.exitCode = failures ? 1 : 0;
