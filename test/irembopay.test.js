// Needs the local database: npm run db:start
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadConfig, createClient, signCallback, verifySignature } from '../irembopay.js';
import { statusGate } from '../payments.js';
import { startSimulator } from '../simulator.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const ADMIN_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const TEST_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/dame_test';
const secret = crypto.randomBytes(24).toString('hex');
let server, base, db, token, output = '';

async function recreateDatabase() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS dame_test WITH (FORCE)');
  await admin.query('CREATE DATABASE dame_test');
  await admin.end();
}

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

async function call(path, body) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const callback = async (data, header) => {
  const raw = JSON.stringify({ success: true, data });
  const res = await fetch(base + '/api/webhooks/irembopay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'irembopay-signature': header ?? signCallback(raw, secret) },
    body: raw,
  });
  return { status: res.status, body: await res.json() };
};

const balance = async () => Number((await call('/api/wallet')).body.balance);
const pay = (phone, amount = 1000, provider = 'MTN', idempotencyKey = crypto.randomUUID()) =>
  call('/api/payments/irembopay', { provider, phone, amount, idempotencyKey });
const status = (id) => call('/api/payments/irembopay/' + id);
const row = async (id) => (await db.query('SELECT * FROM payment_transactions WHERE id=$1', [id])).rows[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, tries = 50) {
  for (let i = 0; i < tries; i++) { if (await check()) return; await sleep(100); }
  assert.fail('timed out');
}
const paidInvoice = (p, extra = {}) => ({
  transactionId: p.reference, invoiceNumber: p.invoice_number, amount: Number(p.amount),
  currency: 'RWF', paymentAccountIdentifier: 'TST-RWF', paymentStatus: 'PAID', ...extra,
});

before(async () => {
  await recreateDatabase();
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATABASE_URL: TEST_URL, PAYMENT_MODE: 'mock', IREMBOPAY_MODE: 'simulator', IREMBOPAY_SECRET_KEY: secret, IREMBOPAY_SIM_DELAY_MS: '200' },
  });
  server.stdout.on('data', (d) => { output += d; });
  server.stderr.on('data', (d) => { output += d; });
  await until(async () => (await fetch(base + '/api/health').catch(() => null))?.ok, 300).catch(() => assert.fail('server did not start:\n' + output));
  db = new pg.Client({ connectionString: TEST_URL });
  await db.connect();
  const registered = await call('/api/register', { name: 'Tester', email: 'tester@example.test', password: crypto.randomBytes(12).toString('hex') });
  assert.equal(registered.status, 201, `could not create the test player: ${JSON.stringify(registered.body)}\n${output}`);
  token = registered.body.token;
});

after(async () => {
  await db?.end();
  server?.kill();
});

test('signature: accepts a correct one, rejects anything else', () => {
  const body = '{"a":1}';
  const now = Date.now();
  const good = signCallback(body, 'k', now);
  assert.ok(verifySignature(body, good, 'k', now));
  assert.ok(verifySignature(body, good.replace(',', ', '), 'k', now), 'the docs show a space after the comma');
  assert.ok(!verifySignature('{"a":2}', good, 'k', now), 'changed body');
  assert.ok(!verifySignature(body, good, 'other', now), 'wrong key');
  assert.ok(!verifySignature(body, good, 'k', now + 6 * 60000), 'too old');
  for (const bad of [undefined, '', 't=1', 's=ab', `t=${now},s=zz`]) assert.ok(!verifySignature(body, bad, 'k', now));
});

test('a refusal is reported with its code, whatever the HTTP status says', async () => {
  // The body the real sandbox sent for a made-up key.
  const refusal = { message: 'Unauthorized', success: false, errors: [{ code: 'AUTHENTICATION_FAILED', field: null, detail: 'Unauthorized' }] };
  let reply = [401, refusal];
  const fake = http.createServer((req, res) => res.writeHead(reply[0], { 'Content-Type': 'application/json' }).end(JSON.stringify(reply[1])));
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const client = createClient({ baseUrl: `http://127.0.0.1:${fake.address().port}`, secretKey: 'k', apiVersion: '2' });
  await assert.rejects(client.getInvoice('1'), { code: 'AUTHENTICATION_FAILED', status: 401, refused: true });
  reply = [200, { success: false, data: {}, errors: [{ code: 'SOMETHING_WRONG' }] }];
  await assert.rejects(client.getInvoice('1'), { code: 'SOMETHING_WRONG', refused: false });
  fake.close();
});

test('the simulator refuses the way the sandbox does', async () => {
  const sim = await startSimulator({ secretKey: 'k', callbackUrl: 'http://127.0.0.1:9', delayMs: 10 });
  const config = { baseUrl: sim.url, secretKey: 'k', paymentAccount: 'TST-RWF', productCode: 'P', apiVersion: '2' };
  await assert.rejects(createClient({ ...config, secretKey: 'wrong' }).getInvoice('1'), { code: 'AUTHENTICATION_FAILED' });
  const api = createClient(config);
  const old = await api.createInvoice({ transactionId: 't1', amount: 100, expiryAt: new Date(Date.now() - 1000) });
  await assert.rejects(api.initiatePush({ phone: '0781234567', provider: 'MTN', invoiceNumber: old.invoiceNumber }), { code: 'INVOICE_EXPIRED' });
  await assert.rejects(api.initiatePush({ provider: 'MTN', invoiceNumber: old.invoiceNumber }), { code: 'PHONE_NUMBER_MISSING' });
  sim.close();
});

test('status checks on one payment are spaced further apart each time', () => {
  let time = 1_000_000;
  const gate = statusGate(() => time);
  // A page asking every 2 seconds for a minute reaches IremboPay only a few times.
  let calls = 0;
  for (let second = 0; second <= 60; second += 2, time += 2000) if (gate.allow('a')) calls++;
  assert.equal(calls, 5);
  assert.ok(gate.allow('b'), 'other payments are not held up');
  gate.slowDown('b');
  time += 59000;
  assert.ok(!gate.allow('b'), 'after a rate limit answer it waits a minute');
});

test('there is no live mode', () => {
  assert.throws(() => loadConfig({ IREMBOPAY_MODE: 'production' }));
  assert.throws(() => loadConfig({ IREMBOPAY_MODE: 'sandbox' }), /IREMBOPAY_SECRET_KEY/);
});

for (const [provider, phone] of [['MTN', '0781234567'], ['AIRTEL', '0731234567']]) {
  test(`${provider}: pending first, credited once the callback arrives`, async () => {
    const start = await balance();
    const res = await pay(phone, 1000, provider);
    assert.equal(res.status, 202);
    assert.equal(res.body.status, 'pending');
    assert.equal(await balance(), start, 'nothing is credited before confirmation');
    await until(async () => (await balance()) === start + 1000);
    assert.equal((await row(res.body.id)).status, 'succeeded');
  });
}

test('repeating a request does not create a second charge', async () => {
  const start = await balance();
  const key = crypto.randomUUID();
  const first = await pay('0781234567', 500, 'MTN', key);
  const again = await pay('0781234567', 500, 'MTN', key);
  assert.equal(again.body.id, first.body.id);
  assert.equal((await pay('0781234567', 600, 'MTN', key)).status, 409);
  const mock = await call('/api/payments/mock', { direction: 'deposit', provider: 'MTN', amount: 500, idempotencyKey: key });
  assert.equal(mock.status, 409, 'the key cannot be reused on the mock route');
  await until(async () => (await balance()) === start + 500);
  await sleep(500);
  assert.equal(await balance(), start + 500);
});

test('an unpaid request stays pending, then fails after it expires', async () => {
  const start = await balance();
  const res = await pay('0780123456');
  await sleep(500);
  assert.equal((await status(res.body.id)).body.status, 'pending');
  await db.query("UPDATE payment_transactions SET created_at=now()-interval '1 hour' WHERE id=$1", [res.body.id]);
  assert.equal((await status(res.body.id)).body.status, 'failed');
  assert.equal(await balance(), start);
});

test('a lost callback is recovered by the status check', async () => {
  const start = await balance();
  const res = await pay('0781111111', 700);
  await sleep(600);
  assert.equal(await balance(), start);
  assert.equal((await status(res.body.id)).body.status, 'succeeded');
  assert.equal((await status(res.body.id)).body.status, 'succeeded');
  assert.equal(await balance(), start + 700);
});

test('a number from the other network is refused', async () => {
  const res = await pay('0731234567', 1000, 'MTN');
  assert.equal(res.status, 502);
  assert.match(res.body.error, /PAYMENT_PROVIDER_ERROR/);
});

test('bad input is rejected', async () => {
  for (const [phone, amount] of [['0612345678', 1000], ['+250781234567', 1000], ['0781234567', 99], ['0781234567', 10.5]])
    assert.equal((await pay(phone, amount)).status, 400, `${phone} ${amount}`);
});

test('forged, altered and replayed callbacks credit nothing extra', async () => {
  const start = await balance();
  const res = await pay('0780123456', 2000);
  const payment = await row(res.body.id);
  const genuine = paidInvoice(payment);
  const raw = JSON.stringify({ success: true, data: genuine });

  assert.equal((await callback(genuine, signCallback(raw, 'guessed-key'))).status, 401);
  assert.equal((await callback(genuine, signCallback(raw, secret, Date.now() - 10 * 60000))).status, 401);
  assert.equal((await callback(paidInvoice(payment, { amount: 999999 }))).status, 409);
  assert.equal((await callback(paidInvoice(payment, { currency: 'USD' }))).status, 409);
  assert.equal((await callback(paidInvoice(payment, { invoiceNumber: '880000000000' }))).status, 409);
  assert.equal((await callback(paidInvoice(payment, { transactionId: crypto.randomUUID() }))).status, 404);
  assert.equal(await balance(), start);

  const results = await Promise.all(Array.from({ length: 10 }, () => callback(genuine)));
  assert.equal(results.filter((r) => r.body.result === 'settled').length, 1);
  assert.equal(results.filter((r) => r.body.result === 'duplicate').length, 9);
  assert.equal(await balance(), start + 2000);
});

test('money that arrives after we gave up is still credited', async () => {
  const start = await balance();
  const res = await pay('0780123456', 300);
  await db.query("UPDATE payment_transactions SET status='failed' WHERE id=$1", [res.body.id]);
  assert.equal((await callback(paidInvoice(await row(res.body.id)))).body.result, 'settled');
  assert.equal(await balance(), start + 300);
});

test('the ledger balances', async () => {
  const { rows } = await db.query('SELECT sum(amount)::text AS total FROM ledger_entries');
  assert.equal(rows[0].total, '0');
});
