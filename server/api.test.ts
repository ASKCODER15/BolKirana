import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createDatabase } from './db.js';
import { createApp } from './index.js';
import { addRevenueBucket, summarizeCompletedRevenue } from './revenue.js';
import { withExponentialRetry } from '../src/utils/retry.js';

let server: http.Server;
let baseUrl: string;

async function req(
  path: string,
  options: { method?: string; role?: 'CUSTOMER' | 'SHOPKEEPER'; body?: unknown } = {}
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.role ? { 'x-demo-role': options.role } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

describe('BolKirana Backend & Business Logic Acceptance Suite', () => {
  it('classifies every completed gross payment status into a reconcilable bucket', () => {
    const totals = { verifiedPaid: 0, pendingVerification: 0, unpaid: 0, refunded: 0, unclassified: 0 };
    addRevenueBucket(totals, 'VERIFIED_PAID', 1000);
    addRevenueBucket(totals, 'PENDING_VERIFICATION', 2000);
    addRevenueBucket(totals, 'UNPAID', 3000);
    addRevenueBucket(totals, 'Cash on Delivery (Demo)', 4000);
    addRevenueBucket(totals, 'REFUNDED', 5000);
    addRevenueBucket(totals, 'LEGACY_UNKNOWN', 6000);
    assert.deepEqual(totals, {
      verifiedPaid: 1000,
      pendingVerification: 2000,
      unpaid: 7000,
      refunded: 5000,
      unclassified: 6000,
    });
    assert.equal(Object.values(totals).reduce((sum, amount) => sum + amount, 0), 21000);
  });

  it('revenue summary excludes cancelled, rejected and out-of-month orders', () => {
    const summary = summarizeCompletedRevenue([
      { status: 'COMPLETED', created_at: '2026-12-01', total_paise: 100, payment_status: 'PENDING_VERIFICATION' },
      { status: 'COMPLETED', createdAt: '2026-12-02', totalPaise: 200, paymentStatus: 'REFUNDED' },
      { status: 'CANCELLED', created_at: '2026-12-03', total_paise: 300, payment_status: 'VERIFIED_PAID' },
      { status: 'REJECTED', created_at: '2026-12-03', total_paise: 400, payment_status: 'UNPAID' },
      { status: 'COMPLETED', created_at: '2026-11-30', total_paise: 500, payment_status: 'VERIFIED_PAID' },
    ], '2026-12');
    assert.deepEqual(summary, {
      gross: 300, verifiedPaid: 0, pendingVerification: 100, unpaid: 0,
      refunded: 200, unclassified: 0,
    });
    assert.equal(summary.verifiedPaid + summary.pendingVerification + summary.unpaid + summary.refunded + summary.unclassified, summary.gross);
  });

  it('retries profile reads a bounded number of times and cancels stale retries', async () => {
    let calls = 0;
    const recovered = await withExponentialRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error('temporary Firestore failure');
      return 'profile';
    }, { maxRetries: 2, baseDelayMs: 0 });
    assert.equal(recovered, 'profile');
    assert.equal(calls, 3);

    calls = 0;
    await assert.rejects(withExponentialRetry(async () => {
      calls += 1;
      throw new Error('offline');
    }, { maxRetries: 2, baseDelayMs: 0 }));
    assert.equal(calls, 3);

    const controller = new AbortController();
    calls = 0;
    const pending = withExponentialRetry(async () => {
      calls += 1;
      throw new Error('offline');
    }, { maxRetries: 3, baseDelayMs: 1000, signal: controller.signal });
    setTimeout(() => controller.abort(), 0);
    await assert.rejects(pending);
    assert.equal(calls, 1);
  });

  before(async () => {
    const db = createDatabase(':memory:');
    const app = createApp(db);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it('1-2. Health endpoint reports SQLite ready without API keys', async () => {
    const { status, json } = await req('/api/health');
    assert.equal(status, 200);
    assert.equal(json.status, 'ok');
    assert.equal(json.database, 'sqlite_ready');
    assert.ok(json.shopsSeeded >= 3);
  });

  it('3-6. Voice parse + idempotent order creation with server-calculated totals', async () => {
    const voice = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: '2 kilo chawal aur 1 packet namak', shopId: 'store_sharma' },
    });
    assert.equal(voice.status, 200);
    assert.equal(voice.json.matchedItems.length, 2);

    const idemKey = 'test_idem_order_1';
    const created1 = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        shopId: 'store_sharma',
        items: [
          { productId: 'p_rice', quantity: 2 },
          { productId: 'p_salt', quantity: 1 },
        ],
        fulfillmentType: 'PICKUP',
        source: 'VOICE',
        idempotencyKey: idemKey,
      },
    });
    assert.equal(created1.status, 201);
    // 2 * 7500 + 1 * 2800 = 17800 paise
    assert.equal(created1.json.order.total_paise, 17800);

    // Duplicate click returns same order
    const created2 = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        shopId: 'store_sharma',
        items: [{ productId: 'p_rice', quantity: 2 }],
        idempotencyKey: idemKey,
      },
    });
    assert.equal(created2.status, 200);
    assert.equal(created2.json.order.id, created1.json.order.id);
    assert.equal(created2.json.deduplicated, true);
  });

  it('7-12. Order lifecycle reserves stock on ACCEPT, deducts once on COMPLETE, blocks illegal jumps, releases on CANCEL', async () => {
    const prodBefore = await req('/api/shops/store_sharma/products', { role: 'SHOPKEEPER' });
    const saltBefore = prodBefore.json.products.find((p: { id: string }) => p.id === 'p_salt');

    const ord = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { shopId: 'store_sharma', items: [{ productId: 'p_salt', quantity: 3 }] },
    });
    const orderId = ord.json.order.id;

    // Accept reserves 3
    const acc = await req(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'ACCEPTED' },
    });
    assert.equal(acc.status, 200);
    assert.equal(acc.json.order.stock_reserved, 1);

    const prodReserved = await req('/api/shops/store_sharma/products', { role: 'SHOPKEEPER' });
    const saltReserved = prodReserved.json.products.find((p: { id: string }) => p.id === 'p_salt');
    assert.equal(saltReserved.reserved_quantity, saltBefore.reserved_quantity + 3);

    // Preparing -> Ready -> Completed
    assert.equal(
      (await req(`/api/orders/${orderId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'PREPARING' } })).status,
      200
    );
    assert.equal(
      (await req(`/api/orders/${orderId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'READY_FOR_PICKUP' } })).status,
      200
    );
    const comp1 = await req(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'COMPLETED' },
    });
    assert.equal(comp1.status, 200);
    assert.equal(comp1.json.order.stock_deducted, 1);

    // Repeat COMPLETED is idempotent and does not double-deduct
    const comp2 = await req(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'COMPLETED' },
    });
    assert.equal(comp2.status, 200);
    assert.equal(comp2.json.idempotent, true);

    const prodAfter = await req('/api/shops/store_sharma/products', { role: 'SHOPKEEPER' });
    const saltAfter = prodAfter.json.products.find((p: { id: string }) => p.id === 'p_salt');
    assert.equal(saltAfter.stock_quantity, saltBefore.stock_quantity - 3);
    assert.equal(saltAfter.reserved_quantity, saltBefore.reserved_quantity);

    // Illegal jump COMPLETED -> PREPARING is rejected
    const illegal = await req(`/api/orders/${orderId}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'PREPARING' },
    });
    assert.equal(illegal.status, 400);

    // Cancel after accept releases reserved stock
    const ord2 = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { shopId: 'store_sharma', items: [{ productId: 'p_salt', quantity: 2 }] },
    });
    await req(`/api/orders/${ord2.json.order.id}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'ACCEPTED' },
    });
    await req(`/api/orders/${ord2.json.order.id}/status`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { status: 'CANCELLED' },
    });
    const prodReleased = await req('/api/shops/store_sharma/products', { role: 'SHOPKEEPER' });
    const saltReleased = prodReleased.json.products.find((p: { id: string }) => p.id === 'p_salt');
    assert.equal(saltReleased.reserved_quantity, saltBefore.reserved_quantity);
  });

  it('16-19. Monthly ration requires approval, pause blocks approval, budget counts completed orders', async () => {
    const preview = await req('/api/customers/cust_ananya/ration-plan/preview', { role: 'CUSTOMER' });
    assert.equal(preview.status, 200);
    assert.ok(preview.json.estimatedTotalPaise > 0);

    // Pause blocks approval
    await req('/api/customers/cust_ananya/ration-plan/pause', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { paused: true },
    });
    const blocked = await req('/api/customers/cust_ananya/ration-plan/approve', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {},
    });
    assert.equal(blocked.status, 400);

    // Resume then approve creates one RATION order
    await req('/api/customers/cust_ananya/ration-plan/pause', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { paused: false },
    });
    const approved = await req('/api/customers/cust_ananya/ration-plan/approve', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { idempotencyKey: 'ration_test_approve' },
    });
    assert.equal(approved.status, 201);
    assert.equal(approved.json.order.source, 'RATION');
  });

  it('20-23. Vendor purchase restocks atomically, insights include disclaimer, scope isolation enforced', async () => {
    const before = await req('/api/shops/store_sharma/products', { role: 'SHOPKEEPER' });
    const dalBefore = before.json.products.find((p: { id: string }) => p.id === 'p_dal');

    const purchase = await req('/api/shops/store_sharma/vendor-purchases', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: {
        vendor_id: 'v_agrawal',
        description: '10kg Toor Dal restock',
        amount_inr: 1200,
        restockProductId: 'p_dal',
        restockQuantity: 10,
      },
    });
    assert.equal(purchase.status, 201);
    assert.equal(purchase.json.restockedProduct.stock_quantity, dalBefore.stock_quantity + 10);

    const insights = await req('/api/shops/store_sharma/insights', { role: 'SHOPKEEPER' });
    assert.equal(insights.status, 200);
    assert.ok(insights.json.grossSalesDisclaimer.toLowerCase().includes('not net profit'));

    // Customer cannot read another customer's orders
    const forbiddenCust = await req('/api/customers/cust_priya/orders', { role: 'CUSTOMER' });
    assert.equal(forbiddenCust.status, 403);

    // Shopkeeper cannot manage another shop
    const forbiddenShop = await req('/api/shops/store_gupta/orders', { role: 'SHOPKEEPER' });
    assert.equal(forbiddenShop.status, 403);
  });

  it('reports completed gross value separately from verified and demo payments', async () => {
    const before = await req('/api/shops/store_sharma/insights', { role: 'SHOPKEEPER' });
    const created = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        shopId: 'store_sharma',
        items: [{ productId: 'p_rice', quantity: 1 }],
        idempotencyKey: 'revenue_status_classification',
      },
    });
    assert.equal(created.status, 201);
    const orderId = created.json.order.id as string;
    const orderTotal = created.json.order.total_paise as number;

    for (const status of ['ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COMPLETED']) {
      const update = await req(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        role: 'SHOPKEEPER',
        body: { status },
      });
      assert.equal(update.status, 200);
    }

    const unpaid = await req('/api/shops/store_sharma/insights', { role: 'SHOPKEEPER' });
    assert.equal(unpaid.json.monthlyGrossSalesPaise, before.json.monthlyGrossSalesPaise + orderTotal);
    assert.equal(unpaid.json.unpaidCompletedSalesPaise, before.json.unpaidCompletedSalesPaise + orderTotal);
    assert.equal(unpaid.json.paidCompletedSalesPaise, before.json.paidCompletedSalesPaise);

    const demoPayment = await req(`/api/orders/${orderId}/payment-status`, {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { paymentStatus: 'Paid via UPI (Demo)' },
    });
    assert.equal(demoPayment.status, 200);
    const afterDemo = await req('/api/shops/store_sharma/insights', { role: 'SHOPKEEPER' });
    assert.equal(afterDemo.json.monthlyGrossSalesPaise, unpaid.json.monthlyGrossSalesPaise);
    assert.equal(afterDemo.json.paidCompletedSalesPaise, unpaid.json.paidCompletedSalesPaise);
    assert.equal(afterDemo.json.unpaidCompletedSalesPaise, unpaid.json.unpaidCompletedSalesPaise - orderTotal);
  });

  it('24. Marathi voice ordering, shopkeeper voice order commands, Udhaar Khata ledger & SQLite file restart persistence', async () => {
    // 1. Marathi Devanagari voice ordering
    const mrVoice = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        transcript: 'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध घरी पाठवा',
        shopId: 'store_sharma',
      },
    });
    assert.equal(mrVoice.status, 200);
    assert.equal(mrVoice.json.detectedLanguage, 'MARATHI');
    assert.equal(mrVoice.json.fulfillmentPreference, 'DELIVERY');
    assert.equal(mrVoice.json.matchedItems.length, 3);

    // 2. Place Udhaar order, interpret shopkeeper voice command, complete -> auto-charges Udhaar once
    const udhaarBefore = await req('/api/customers/cust_ananya/udhaar', { role: 'CUSTOMER' });
    assert.equal(udhaarBefore.status, 200);
    const startBal = udhaarBefore.json.totalBalancePaise;

    const uOrder = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        shopId: 'store_sharma',
        items: [{ productId: 'p_sugar', quantity: 2 }],
        paymentMethod: 'Udhaar / Khata (Demo)',
        source: 'VOICE',
      },
    });
    assert.equal(uOrder.status, 201);
    const uId = uOrder.json.order.id;
    const uNum = uOrder.json.order.order_number;

    const cmdProp = await req('/api/voice/interpret-order-command', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { transcript: `${uNum} accept karo`, shopId: 'store_sharma' },
    });
    assert.equal(cmdProp.status, 200);
    assert.equal(cmdProp.json.orderId, uId);
    assert.equal(cmdProp.json.targetStatus, 'ACCEPTED');

    // Progress to COMPLETED -> charges 2 * 4600 = 9200 paise to Udhaar
    await req(`/api/orders/${uId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'ACCEPTED' } });
    await req(`/api/orders/${uId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'PREPARING' } });
    await req(`/api/orders/${uId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'READY_FOR_PICKUP' } });
    await req(`/api/orders/${uId}/status`, { method: 'PATCH', role: 'SHOPKEEPER', body: { status: 'COMPLETED' } });

    const udhaarCharged = await req('/api/customers/cust_ananya/udhaar', { role: 'CUSTOMER' });
    assert.equal(udhaarCharged.json.totalBalancePaise, startBal + 9200);

    // Record repayment of ₹50 (5000 paise)
    const pay = await req('/api/shops/store_sharma/udhaar/payment', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { customerId: 'cust_ananya', customerName: 'Ananya Verma', amount_inr: 50 },
    });
    assert.equal(pay.status, 201);

    const udhaarAfterPay = await req('/api/customers/cust_ananya/udhaar', { role: 'CUSTOMER' });
    assert.equal(udhaarAfterPay.json.totalBalancePaise, startBal + 9200 - 5000);

    // Customer scope isolation on Udhaar
    const forbiddenUdhaar = await req('/api/customers/cust_sunita/udhaar', { role: 'CUSTOMER' });
    assert.equal(forbiddenUdhaar.status, 403);

    // 3. Real SQLite file restart persistence (no duplicate seeding, data survives reopen)
    const tmpFile = path.join(os.tmpdir(), `bolkirana_persist_${Date.now()}.sqlite`);
    try {
      const db1 = createDatabase(tmpFile);
      const count1 = (db1.prepare('SELECT COUNT(*) as c FROM shops').get() as { c: number }).c;
      db1.prepare(
        `INSERT INTO udhaar_ledger (shop_id, customer_id, customer_name, entry_type, amount_paise, note, created_at)
         VALUES ('store_sharma', 'cust_ananya', 'Ananya Verma', 'CHARGE', 12300, 'Persistence check', ?)`
      ).run(new Date().toISOString());
      db1.close();

      const db2 = createDatabase(tmpFile);
      const count2 = (db2.prepare('SELECT COUNT(*) as c FROM shops').get() as { c: number }).c;
      const persisted = db2.prepare("SELECT amount_paise FROM udhaar_ledger WHERE note = 'Persistence check'").get() as { amount_paise: number };
      db2.close();

      assert.equal(count1, count2);
      assert.equal(persisted.amount_paise, 12300);
    } finally {
      for (const suffix of ['', '-wal', '-shm']) {
        if (fs.existsSync(`${tmpFile}${suffix}`)) fs.unlinkSync(`${tmpFile}${suffix}`);
      }
    }
  });

  it('25. Security regressions: H-1 receipt IDOR, H-2 low-stock auth, H-3 CORS allowlist, M-2 headers, M-3 limits, M-4 rate limit & L-1 validation', async () => {
    // H-1: Receipt IDOR protection
    const ownReceipt = await req('/api/orders/ord_demo_1/receipt', { role: 'CUSTOMER' });
    assert.equal(ownReceipt.status, 200);
    const otherCustReceipt = await req('/api/orders/ord_demo_2/receipt', { role: 'CUSTOMER' });
    assert.equal(otherCustReceipt.status, 403);
    const shopOwnReceipt = await req('/api/orders/ord_demo_2/receipt', { role: 'SHOPKEEPER' });
    assert.equal(shopOwnReceipt.status, 200);
    const missingReceipt = await req('/api/orders/ord_does_not_exist/receipt', { role: 'CUSTOMER' });
    assert.equal(missingReceipt.status, 404);

    // Create an order in store_gupta so we can verify shopkeeper cross-shop receipt 403
    const guptaOrd = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { shopId: 'store_gupta', items: [{ productId: 'g_p_salt', quantity: 1 }] },
    });
    assert.equal(guptaOrd.status, 201);
    const crossShopReceipt = await req(`/api/orders/${guptaOrd.json.order.id}/receipt`, { role: 'SHOPKEEPER' });
    assert.equal(crossShopReceipt.status, 403);

    // H-2: Low-stock authorization
    assert.equal((await req('/api/shops/store_sharma/low-stock', { role: 'CUSTOMER' })).status, 403);
    assert.equal((await req('/api/shops/store_gupta/low-stock', { role: 'SHOPKEEPER' })).status, 403);
    assert.equal((await req('/api/shops/store_sharma/low-stock', { role: 'SHOPKEEPER' })).status, 200);

    // H-3: CORS allowlist + OPTIONS preflight
    const approvedCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(approvedCors.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const rejectedCors = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(rejectedCors.headers.get('access-control-allow-origin'), null);

    const preflightOk = await fetch(`${baseUrl}/api/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(preflightOk.status, 204);

    const preflightBad = await fetch(`${baseUrl}/api/orders`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(preflightBad.status, 403);

    // M-2: Security headers
    assert.equal(approvedCors.headers.get('x-powered-by'), null);
    assert.equal(approvedCors.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(approvedCors.headers.get('x-frame-options'), 'DENY');
    assert.ok(approvedCors.headers.get('content-security-policy')?.includes("default-src 'self'"));

    // M-3: Transcript length limit (> 500 chars)
    const longTranscript = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: 'a'.repeat(501), shopId: 'store_sharma' },
    });
    assert.equal(longTranscript.status, 400);

    // L-1: Oversized customerNote & invalid paymentStatus rejected
    const badNote = await req('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: {
        shopId: 'store_sharma',
        items: [{ productId: 'p_salt', quantity: 1 }],
        customerNote: 'x'.repeat(301),
      },
    });
    assert.equal(badNote.status, 400);

    const badPay = await req('/api/orders/ord_demo_1/payment-status', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { paymentStatus: 'Arbitrary Injected Status' },
    });
    assert.equal(badPay.status, 400);

    // M-4: Bounded rate limiter triggers 429 + Retry-After
    const { createBoundedRateLimiter } = await import('./index.js');
    const limiter = createBoundedRateLimiter({ windowMs: 60_000, maxRequests: 2, maxKeys: 3, message: 'limited' });
    let statusCaptured = 200;
    let retryCaptured = '';
    const fakeRes = {
      setHeader(k: string, v: string) { if (k === 'Retry-After') retryCaptured = v; },
      status(code: number) { statusCaptured = code; return { json: () => {} }; },
    } as unknown as import('express').Response;
    const fakeReq = { ip: '10.0.0.1' } as unknown as import('express').Request;
    limiter(fakeReq, fakeRes, () => {});
    limiter(fakeReq, fakeRes, () => {});
    limiter(fakeReq, fakeRes, () => {});
    assert.equal(statusCaptured, 429);
    assert.ok(Number(retryCaptured) >= 1);
  });

  it('26. Unified shopkeeper voice command proposals & shop profile update security', async () => {
    // Customer role cannot call shopkeeper voice command endpoint or update shop profile
    const forbiddenCmd = await req('/api/voice/interpret-shopkeeper-command', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: 'आटा का stock 20 kilo कर दो', shopId: 'store_sharma' },
    });
    assert.equal(forbiddenCmd.status, 403);

    const forbiddenShopPatch = await req('/api/shops/store_sharma', {
      method: 'PATCH',
      role: 'CUSTOMER',
      body: { phone: '+91 98112 00000' },
    });
    assert.equal(forbiddenShopPatch.status, 403);

    // Stock adjustment proposal (does not auto-mutate)
    const stockCmd = await req('/api/voice/interpret-shopkeeper-command', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { transcript: 'आटा का stock 20 kilo कर दो', shopId: 'store_sharma' },
    });
    assert.equal(stockCmd.status, 200);
    assert.equal(stockCmd.json.kind, 'STOCK_ADJUSTMENT');
    assert.equal(stockCmd.json.requiresConfirmation, true);

    // Price update proposal
    const priceCmd = await req('/api/voice/interpret-shopkeeper-command', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { transcript: 'चाय का price 150 रुपये कर दो', shopId: 'store_sharma' },
    });
    assert.equal(priceCmd.status, 200);
    assert.equal(priceCmd.json.kind, 'PRICE_UPDATE');
    assert.equal(priceCmd.json.requiresConfirmation, true);
    assert.equal(priceCmd.json.payload.price_paise, 15000);

    // Create product proposal
    const createCmd = await req('/api/voice/interpret-shopkeeper-command', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { transcript: 'एक नया product add करो, Tata Salt, 1 kilo, 28 रुपये', shopId: 'store_sharma' },
    });
    assert.equal(createCmd.status, 200);
    assert.equal(createCmd.json.kind, 'CREATE_PRODUCT');
    assert.equal(createCmd.json.requiresConfirmation, true);
    assert.equal(createCmd.json.payload.price_paise, 2800);

    // Read-only report & Udhaar query
    const reportCmd = await req('/api/voice/interpret-shopkeeper-command', {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: { transcript: 'आज कितने orders आए?', shopId: 'store_sharma' },
    });
    assert.equal(reportCmd.status, 200);
    assert.equal(reportCmd.json.kind, 'REPORT');
    assert.equal(reportCmd.json.requiresConfirmation, false);

    // Shop profile update succeeds for owning shopkeeper
    const patchShop = await req('/api/shops/store_sharma', {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: { phone: '+91 98112 45899 (Demo)' },
    });
    assert.equal(patchShop.status, 200);
    assert.equal(patchShop.json.shop.phone, '+91 98112 45899 (Demo)');
  });

  it('27. Cross-language synonym deduplication (sugar = chini), South Indian languages & Budget Auto-Planner', async () => {
    // Saying "1 kilo sugar and 1 kilo chini" must NOT double Refined Sugar to 2 kg
    const dedup = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: '1 kilo sugar and 1 kilo chini', shopId: 'store_sharma' },
    });
    assert.equal(dedup.status, 200);
    assert.equal(dedup.json.matchedItems.length, 1);
    assert.equal(dedup.json.matchedItems[0].quantity, 1);
    assert.ok(Array.isArray(dedup.json.semanticNotes) && dedup.json.semanticNotes.length >= 1);

    // Tamil voice order recognition
    const tamil = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: '2 kilo arisi, 1 kilo sarkkarai, 2 packet paal', shopId: 'store_sharma' },
    });
    assert.equal(tamil.status, 200);
    assert.equal(tamil.json.detectedLanguage, 'TAMIL');
    assert.equal(tamil.json.matchedItems.length, 3);

    // Smart Budget Auto-Planner strictly respects budget cap
    const plan = await req('/api/voice/auto-plan', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { shopId: 'store_sharma', budgetInr: 400, goalText: 'I want to make Dal Chawal and Chai' },
    });
    assert.equal(plan.status, 200);
    assert.ok(plan.json.items.length >= 2);
    assert.ok(plan.json.totalPaise <= 40000);
  });

  it('28. Full 8-language end-to-end voice ordering verification (Hindi, Marathi, Hinglish, Tamil, Telugu, Kannada, Malayalam, English)', async () => {
    const cases: Array<{ lang: string; transcript: string; expectedItems: number }> = [
      { lang: 'HINDI', transcript: 'दो किलो बासमती चावल, एक किलो चीनी और दो पैकेट दूध', expectedItems: 3 },
      { lang: 'MARATHI', transcript: 'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध ठेवा', expectedItems: 3 },
      { lang: 'HINGLISH', transcript: 'Raju bhaiya, do kilo atta, ek kilo chini aur do packet doodh bhej dena', expectedItems: 3 },
      { lang: 'TAMIL', transcript: '2 kilo arisi, 1 kilo sarkkarai, 2 packet paal', expectedItems: 3 },
      { lang: 'TELUGU', transcript: '2 kilo biyyam, 1 kilo chakkera, 2 packet paalu', expectedItems: 3 },
      { lang: 'KANNADA', transcript: '2 kilo akki, 1 kilo sakkare, 2 packet haalu', expectedItems: 3 },
      { lang: 'MALAYALAM', transcript: '2 kilo ari, 1 kilo panchasara, 2 packet paal', expectedItems: 3 },
      { lang: 'ENGLISH', transcript: '2 kg basmati rice, 1 kg refined sugar and 2 packets milk', expectedItems: 3 },
    ];

    for (const c of cases) {
      const res = await req('/api/voice/interpret-order', {
        method: 'POST',
        role: 'CUSTOMER',
        body: { transcript: c.transcript, shopId: 'store_sharma' },
      });
      assert.equal(res.status, 200, `Failed for ${c.lang}`);
      assert.equal(res.json.detectedLanguage, c.lang, `Expected ${c.lang}, got ${res.json.detectedLanguage}`);
      assert.equal(res.json.matchedItems.length, c.expectedItems, `Item count mismatch for ${c.lang}`);
      const totalPaise = res.json.matchedItems.reduce((s: number, it: { lineTotalPaise: number }) => s + it.lineTotalPaise, 0);
      assert.ok(totalPaise > 0, `Total paise should be positive for ${c.lang}`);
    }
  });

  it('29. Real Auth + Full Order Proposal, Receipt Response, COD/UPI Payment Verification & Strict RBAC Isolation', async () => {
    const authReq = async (
      path: string,
      opts: { method?: string; token?: string; body?: unknown } = {}
    ) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method: opts.method ?? 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        },
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, json };
    };

    // 1. Register Shopkeeper A & Shopkeeper B + Customer A & Customer B
    const shopA = await authReq('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'shopa@bolkirana.test',
        password: 'password123',
        displayName: 'Rajesh Kirana',
        role: 'SHOPKEEPER',
        storeName: 'Rajesh Super Kirana',
        storeAddress: 'MG Road, Pune',
        upiId: 'rajeshkirana@upi',
      },
    });
    assert.equal(shopA.status, 201);
    const shopAToken = shopA.json.token as string;
    const shopAStoreId = shopA.json.store.id as string;

    const shopB = await authReq('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'shopb@bolkirana.test',
        password: 'password123',
        displayName: 'Other Owner',
        role: 'SHOPKEEPER',
        storeName: 'Other Store',
      },
    });
    assert.equal(shopB.status, 201);
    const shopBToken = shopB.json.token as string;

    const custA = await authReq('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'custa@bolkirana.test',
        password: 'password123',
        displayName: 'Priya Deshmukh',
        role: 'CUSTOMER',
        deliveryAddress: 'Flat 401, Kothrud, Pune',
      },
    });
    assert.equal(custA.status, 201);
    const custAToken = custA.json.token as string;

    const custB = await authReq('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'custb@bolkirana.test',
        password: 'password123',
        displayName: 'Intruder Buyer',
        role: 'CUSTOMER',
      },
    });
    assert.equal(custB.status, 201);
    const custBToken = custB.json.token as string;

    // 2. Fetch Shop A's products
    const prodRes = await authReq(`/api/shops/${shopAStoreId}/products`);
    assert.equal(prodRes.status, 200);
    const riceProd = prodRes.json.products.find((p: { name: string }) => p.name.includes('Basmati'));
    const sugarProd = prodRes.json.products.find((p: { name: string }) => p.name.includes('Sugar'));
    assert.ok(riceProd && sugarProd);

    // 3. Reject invalid qty & out-of-stock
    const badQty = await authReq('/api/v2/orders', {
      method: 'POST',
      token: custAToken,
      body: { shopId: shopAStoreId, items: [{ productId: riceProd.id, quantity: -2 }] },
    });
    assert.equal(badQty.status, 400);

    const oos = await authReq('/api/v2/orders', {
      method: 'POST',
      token: custAToken,
      body: { shopId: shopAStoreId, items: [{ productId: riceProd.id, quantity: 999 }] },
    });
    assert.equal(oos.status, 400);

    // 4. Customer A places order (idempotent) -> PENDING_STORE_REVIEW + UNPAID
    const orderKey = `idem_v2_${Date.now()}`;
    const ord1 = await authReq('/api/v2/orders', {
      method: 'POST',
      token: custAToken,
      body: {
        shopId: shopAStoreId,
        items: [
          { productId: riceProd.id, quantity: 2 },
          { productId: sugarProd.id, quantity: 1 },
        ],
        fulfillmentType: 'DELIVERY',
        paymentMethod: 'UPI',
        idempotencyKey: orderKey,
      },
    });
    assert.equal(ord1.status, 201);
    assert.equal(ord1.json.order.status, 'PENDING_STORE_REVIEW');
    assert.equal(ord1.json.order.payment.payment_status, 'UNPAID');
    const orderId = ord1.json.order.id as string;

    // Duplicate submission deduplicates cleanly
    const ordDup = await authReq('/api/v2/orders', {
      method: 'POST',
      token: custAToken,
      body: {
        shopId: shopAStoreId,
        items: [{ productId: riceProd.id, quantity: 2 }],
        fulfillmentType: 'DELIVERY',
        paymentMethod: 'UPI',
        idempotencyKey: orderKey,
      },
    });
    assert.equal(ordDup.status, 200);
    assert.equal(ordDup.json.deduplicated, true);

    // 5. RBAC isolation: Customer B & Shopkeeper B cannot view or mutate Order A
    const custBRead = await authReq(`/api/v2/orders/${orderId}`, { token: custBToken });
    assert.equal(custBRead.status, 403);
    const shopBRead = await authReq(`/api/v2/orders/${orderId}`, { token: shopBToken });
    assert.equal(shopBRead.status, 403);

    // 6. Shopkeeper A proposes item quantity change (2 -> 1.5 kg rice) -> immutable receipt generated
    const propRes = await authReq(`/api/v2/orders/${orderId}/propose`, {
      method: 'POST',
      token: shopAToken,
      body: {
        mode: 'REVISE',
        items: [
          { productId: riceProd.id, quantity: 1.5 },
          { productId: sugarProd.id, quantity: 1 },
        ],
        deliveryChargePaise: 2000,
        note: 'Only 1.5 kg Basmati Rice left today.',
      },
    });
    assert.equal(propRes.status, 200);
    assert.equal(propRes.json.order.status, 'PROPOSAL_SENT');
    assert.equal(propRes.json.order.receipts.length, 1);
    const lockedReceiptTotal = propRes.json.order.latestReceipt.final_amount_paise;
    assert.equal(lockedReceiptTotal, Math.round(1.5 * 9800) + 4800 + 2000);

    // 7. Customer A accepts proposed changes -> CONFIRMED (stock reserved)
    const respRes = await authReq(`/api/v2/orders/${orderId}/respond`, {
      method: 'POST',
      token: custAToken,
      body: { responseType: 'ACCEPT_PROPOSED_CHANGES', note: '1.5 kg is fine!' },
    });
    assert.equal(respRes.status, 200);
    assert.equal(respRes.json.order.status, 'CONFIRMED');
    assert.equal(respRes.json.order.responses.length, 1);

    // 8. Customer A marks UPI sent -> ONLY PENDING_VERIFICATION (NOT VERIFIED_PAID!)
    const sentRes = await authReq(`/api/v2/orders/${orderId}/payment/mark-sent`, {
      method: 'POST',
      token: custAToken,
      body: { gatewayReference: 'UTR123456789' },
    });
    assert.equal(sentRes.status, 200);
    assert.equal(sentRes.json.order.payment.payment_status, 'PENDING_VERIFICATION');

    // Customer A cannot self-verify payment
    const custSelfVerify = await authReq(`/api/v2/orders/${orderId}/payment/verify`, {
      method: 'POST',
      token: custAToken,
      body: {},
    });
    assert.equal(custSelfVerify.status, 403);

    // 9. Shopkeeper A verifies UPI payment -> VERIFIED_PAID with verified_by & verified_at
    const verifyRes = await authReq(`/api/v2/orders/${orderId}/payment/verify`, {
      method: 'POST',
      token: shopAToken,
      body: { gatewayReference: 'UTR123456789' },
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.json.order.payment.payment_status, 'VERIFIED_PAID');
    assert.ok(verifyRes.json.order.payment.verified_by);
    assert.ok(verifyRes.json.order.payment.verified_at);

    // 10. Shopkeeper A completes order lifecycle
    for (const st of ['PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'COMPLETED']) {
      const step = await authReq(`/api/v2/orders/${orderId}/fulfillment`, {
        method: 'PATCH',
        token: shopAToken,
        body: { status: st },
      });
      assert.equal(step.status, 200, `Failed moving to ${st}`);
      assert.equal(step.json.order.status, st);
    }

    // 11. Notifications exist for both Shopkeeper A and Customer A
    const custNotifs = await authReq('/api/v2/notifications', { token: custAToken });
    const shopNotifs = await authReq('/api/v2/notifications', { token: shopAToken });
    assert.ok(custNotifs.json.notifications.length >= 3);
    assert.ok(shopNotifs.json.notifications.length >= 2);
  });

  it('12. Mixed Hindi-English voice orders split and match all requested products', async () => {
    const voice = await req('/api/voice/interpret-order', {
      method: 'POST',
      role: 'CUSTOMER',
      body: { transcript: 'दो kilo chawal aur one packet namak', shopId: 'store_sharma' },
    });
    assert.equal(voice.status, 200);
    assert.equal(voice.json.detectedLanguage, 'HINGLISH');
    assert.equal(voice.json.matchedItems.length, 2);
    const rice = voice.json.matchedItems.find((item: { productId: string }) => item.productId === 'p_rice');
    const salt = voice.json.matchedItems.find((item: { productId: string }) => item.productId === 'p_salt');
    assert.equal(rice?.quantity, 2);
    assert.equal(salt?.quantity, 1);
  });

});
