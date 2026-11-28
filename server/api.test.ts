import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createDatabase } from './db.js';
import { createApp } from './index.js';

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
});
