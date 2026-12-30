// Wallet deposits collected through IremboPay: invoice, mobile money push, signed callback.
import crypto from 'node:crypto';
import express from 'express';
import { createClient, verifySignature, IremboPayError } from './irembopay.js';

const INVOICE_MINUTES = 15;
const COLUMNS = 'id,direction,provider,amount::text,status,gateway';

// What a player is told when IremboPay says no. The code follows, for support.
const REFUSALS = {
  PAYMENT_PROVIDER_ERROR: 'That number is not on the network you chose.',
  BAD_PHONE_NUMBER: 'That phone number is not valid.',
  AUTHENTICATION_FAILED: "IremboPay did not accept this app's secret key.",
  PAYMENT_ACCOUNT_NOT_FOUND: "IremboPay does not know this app's payment account.",
  PRODUCT_NOT_FOUND: "IremboPay does not know this app's product code.",
  UNREACHABLE: 'IremboPay cannot be reached. Try again in a moment.',
};
const explain = (e, otherwise) =>
  `${e.status === 429 ? 'IremboPay is busy. Try again in a minute.' : REFUSALS[e.code] || otherwise} (${e.code || 'error'})`;

// IremboPay limits how often it may be called, so status checks on one payment are spaced
// further apart each time: 4, 8, 16 and then every 30 seconds.
export function statusGate(now = Date.now) {
  const asked = new Map();
  return {
    allow(id) {
      const last = asked.get(id);
      if (last && now() < last.next) return false;
      const times = (last?.times ?? 0) + 1;
      asked.set(id, { times, next: now() + Math.min(30000, 2000 * 2 ** times) });
      return true;
    },
    slowDown: (id) => asked.set(id, { times: 4, next: now() + 60000 }),
    forget: (id) => asked.delete(id),
  };
}

export function irembopayPayments({ config, pool, tx, fail, uuid }) {
  const enabled = config.mode !== 'off';
  const client = () => createClient(config);
  const gate = statusGate();

  // Credits the wallet for a PAID invoice. Safe to call any number of times.
  const settle = (invoice) =>
    tx(async (c) => {
      const found = await c.query(
        "SELECT id,user_id,amount::text,status,invoice_number FROM payment_transactions WHERE reference=$1 AND gateway='irembopay' FOR UPDATE",
        [String(invoice.transactionId)],
      );
      const payment = found.rows[0];
      if (!payment) return 'unknown';
      if (invoice.paymentStatus !== 'PAID') return 'ignored';
      if (
        Number(invoice.amount) !== Number(payment.amount) ||
        invoice.currency !== 'RWF' ||
        invoice.paymentAccountIdentifier !== config.paymentAccount ||
        (payment.invoice_number && invoice.invoiceNumber !== payment.invoice_number)
      ) return 'mismatch';
      if (payment.status === 'succeeded') return 'duplicate';
      // A payment we had given up on still counts: the player's money has moved.
      await c.query("UPDATE payment_transactions SET status='succeeded', invoice_number=$2 WHERE id=$1", [payment.id, invoice.invoiceNumber]);
      await c.query('INSERT INTO ledger_entries(transaction_id,account_id,amount) VALUES($1,$2,$3),($1,$4,$5)', [
        payment.id, 'wallet:' + payment.user_id, payment.amount, 'irembopay_clearing', '-' + payment.amount,
      ]);
      await c.query('INSERT INTO audit_logs(user_id,action) VALUES($1,$2)', [payment.user_id, 'irembopay_deposit']);
      return 'settled';
    });

  const markFailed = (id) => pool.query("UPDATE payment_transactions SET status='failed' WHERE id=$1 AND status='pending'", [id]);
  const view = async (id) => (await pool.query(`SELECT ${COLUMNS} FROM payment_transactions WHERE id=$1`, [id])).rows[0];

  // Must be registered before express.json: the signature covers the exact bytes received.
  function webhook(app) {
    app.post('/api/webhooks/irembopay', express.raw({ type: '*/*', limit: '64kb' }), async (req, res, next) => {
      try {
        if (!enabled) return fail(res, 404, 'Not found');
        if (!Buffer.isBuffer(req.body) || !verifySignature(req.body, req.get('irembopay-signature'), config.secretKey))
          return fail(res, 401, 'Bad signature');
        let invoice;
        try {
          invoice = JSON.parse(req.body.toString('utf8')).data;
        } catch {
          return fail(res, 400, 'Bad callback');
        }
        if (!invoice?.transactionId || !invoice.invoiceNumber) return fail(res, 400, 'Bad callback');
        const result = await settle(invoice);
        // Keep what is needed for reconciliation, not the customer's contact details.
        const { transactionId, invoiceNumber, amount, paymentStatus, paymentReference } = invoice;
        await pool.query(
          "INSERT INTO webhook_events(provider,event_id,payload) VALUES('irembopay',$1,$2) ON CONFLICT DO NOTHING",
          [`${invoiceNumber}:${paymentStatus}`, { transactionId, invoiceNumber, amount, paymentStatus, paymentReference, result }],
        );
        if (result === 'unknown') return fail(res, 404, 'Unknown transaction');
        if (result === 'mismatch') {
          console.warn(`IremboPay callback does not match our record for invoice ${invoiceNumber}`);
          return fail(res, 409, 'Callback does not match the payment');
        }
        res.json({ ok: true, result });
      } catch (e) {
        next(e);
      }
    });
  }

  function routes(app, auth) {
    app.post('/api/payments/irembopay', auth, async (req, res, next) => {
      try {
        if (!enabled) return fail(res, 503, 'IremboPay is not configured');
        const { provider, phone, amount, idempotencyKey } = req.body ?? {};
        if (!['MTN', 'AIRTEL'].includes(provider) || typeof phone !== 'string' || !/^07\d{8}$/.test(phone) ||
            !Number.isSafeInteger(amount) || amount < 100 || amount > 1000000 || !uuid(idempotencyKey))
          return fail(res, 400, 'Enter a 07XXXXXXXX phone number and an amount from 100 to 1000000 RWF');

        const reference = crypto.randomUUID();
        const claim = await tx(async (c) => {
          await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [req.user]);
          const existing = await c.query(`SELECT ${COLUMNS} FROM payment_transactions WHERE user_id=$1 AND idempotency_key=$2`, [req.user, idempotencyKey]);
          const p = existing.rows[0];
          if (p) return { existing: p, conflict: p.gateway !== 'irembopay' || p.provider !== provider || p.amount !== String(amount) };
          const made = await c.query(
            "INSERT INTO payment_transactions(user_id,idempotency_key,direction,provider,amount,status,reference,gateway) VALUES($1,$2,'deposit',$3,$4,'pending',$5,'irembopay') RETURNING id",
            [req.user, idempotencyKey, provider, amount, reference],
          );
          return { id: made.rows[0].id };
        });
        if (claim.conflict) return fail(res, 409, 'Idempotency key reused with different request');
        if (claim.existing) return res.json(claim.existing); // never send a second prompt

        const api = client();
        let invoice;
        try {
          invoice = await api.createInvoice({ transactionId: reference, amount, expiryAt: new Date(Date.now() + INVOICE_MINUTES * 60000) });
        } catch (e) {
          await markFailed(claim.id); // no prompt was sent, so nothing can be charged
          return fail(res, 502, explain(e, 'Could not create the invoice.'));
        }
        await pool.query('UPDATE payment_transactions SET invoice_number=$2 WHERE id=$1', [claim.id, invoice.invoiceNumber]);
        try {
          await api.initiatePush({ phone, provider, invoiceNumber: invoice.invoiceNumber });
        } catch (e) {
          if (e.refused) {
            await markFailed(claim.id);
            return fail(res, 502, explain(e, 'Mobile money request refused.'));
          }
          console.warn(`IremboPay push outcome unknown for invoice ${invoice.invoiceNumber}: ${e.message}`);
        }
        res.status(202).json(await view(claim.id));
      } catch (e) {
        next(e);
      }
    });

    // Status check. Asks IremboPay too, so a lost or unreachable callback does not strand a payment.
    app.get('/api/payments/irembopay/:id', auth, async (req, res, next) => {
      try {
        if (!uuid(req.params.id)) return fail(res, 404, 'Payment not found');
        const found = await pool.query(
          "SELECT id,status,reference,invoice_number, created_at < now() - make_interval(mins => $3) AS expired FROM payment_transactions WHERE id=$1 AND user_id=$2 AND gateway='irembopay'",
          [req.params.id, req.user, INVOICE_MINUTES + 1],
        );
        const payment = found.rows[0];
        if (!payment) return fail(res, 404, 'Payment not found');
        // An expired payment is always checked once more before it is marked failed.
        if (enabled && payment.status === 'pending' && (payment.expired || gate.allow(payment.id))) {
          try {
            const invoice = await client().getInvoice(payment.invoice_number || payment.reference);
            if (invoice.paymentStatus === 'PAID') await settle(invoice);
            else if (payment.expired) await markFailed(payment.id);
          } catch (e) {
            if (e.status === 429) gate.slowDown(payment.id);
            if (e.status === 404 && payment.expired) await markFailed(payment.id);
            else if (!(e instanceof IremboPayError)) throw e; // our own fault, not IremboPay's
          }
        }
        const current = await view(payment.id);
        if (current.status !== 'pending') gate.forget(payment.id);
        res.json(current);
      } catch (e) {
        next(e);
      }
    });
  }

  return { webhook, routes };
}
