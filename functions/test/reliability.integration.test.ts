import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { initializeApp as initializeAdminApp, getApps as getAdminApps, deleteApp as deleteAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, Timestamp } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, terminate, updateDoc, writeBatch } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { expireReservationOrder } from '../src/reservationLifecycle.js';

const projectId = 'demo-bolkirana-test';
if (getAdminApps().length === 0) initializeAdminApp({ projectId });
const adminAuth = getAdminAuth();
const adminDb = getAdminFirestore();
const clients: Array<{ app: ReturnType<typeof initializeApp>; db: ReturnType<typeof getFirestore> }> = [];

after(async () => {
  await Promise.all(clients.map(async ({ app, db }) => {
    await terminate(db);
    await deleteApp(app);
  }));
  await adminDb.terminate();
  await Promise.all(getAdminApps().map(deleteAdminApp));
});

type Role = 'SHOPKEEPER' | 'CUSTOMER';
type Client = { app: ReturnType<typeof initializeApp>; db: ReturnType<typeof getFirestore>; uid: string };

function unique(prefix: string) {
  return `${prefix}_${randomUUID().replaceAll('-', '')}`;
}

async function createIdentity(role: Role, storeId = '') {
  const uid = unique(role.toLowerCase());
  const email = `${uid}@example.test`;
  const password = 'local-emulator-pass-123';
  await adminAuth.createUser({ uid, email, password });
  await adminDb.doc(`users/${uid}`).set({ uid, role, storeId, email, displayName: uid, phone: '' });
  if (role === 'SHOPKEEPER') {
    await adminDb.doc(`stores/${storeId}`).set({ ownerId: uid, name: storeId, upiId: 'test@upi', deliveryEnabled: true, createdAt: new Date().toISOString() });
  }

  const app = initializeApp({ apiKey: 'demo-api-key', authDomain: 'localhost', projectId }, unique('client'));
  const auth = getAuth(app);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  await signInWithEmailAndPassword(auth, email, password);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  const functions = getFunctions(app, 'us-central1');
  connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  clients.push({ app, db });
  return { app, db, uid, functions };
}

async function seedOrder({
  ownerId,
  storeId,
  customerId,
  status = 'READY_FOR_PICKUP',
  paymentStatus = 'UNPAID',
  paymentMethod = 'UPI',
  quantity = 2,
  stock = 5,
  reserved = 1,
  productOwnerId = ownerId,
  productStoreId = storeId,
  expectedAmountPaise = 1200,
  orderTotalPaise = 1200,
}: {
  ownerId: string;
  storeId: string;
  customerId: string;
  status?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  quantity?: number;
  stock?: number;
  reserved?: number;
  productOwnerId?: string;
  productStoreId?: string;
  expectedAmountPaise?: number;
  orderTotalPaise?: number;
}) {
  const orderId = unique('order');
  const productId = unique('product');
  const now = new Date().toISOString();
  await adminDb.doc(`products/${productId}`).set({
    ownerId: productOwnerId,
    storeId: productStoreId,
    name: 'Test rice',
    unit: 'kg',
    pricePaise: 600,
    stockQuantity: stock,
    reservedQuantity: reserved,
    createdAt: now,
    updatedAt: now,
  });
  const order = {
    orderNumber: orderId,
    customerId,
    storeId,
    storeOwnerId: ownerId,
    shopName: storeId,
    status,
    paymentMethod,
    paymentStatus,
    items: [{ productId, productNameSnapshot: 'Test rice', unitSnapshot: 'kg', quantity, unitPricePaiseSnapshot: 600, lineTotalPaise: 600 * quantity }],
    totalPaise: orderTotalPaise,
    createdAt: now,
    updatedAt: now,
  };
  await adminDb.doc(`orders/${orderId}`).set(order);
  await adminDb.doc(`payments/${orderId}`).set({
    orderId,
    customerId,
    storeId,
    storeOwnerId: ownerId,
    paymentMethod,
    expectedAmountPaise,
    paymentStatus,
    verifiedBy: null,
    verifiedAt: null,
    createdAt: now,
    updatedAt: now,
  });
  return { orderId, productId };
}

function complete(client: Awaited<ReturnType<typeof createIdentity>>, orderId: string) {
  return httpsCallable<{ orderId: string }, { completed: boolean; alreadyCompleted: boolean }>(
    client.functions,
    'completeShopkeeperOrder'
  )({ orderId });
}

function verifyPayment(client: Awaited<ReturnType<typeof createIdentity>>, orderId: string) {
  return httpsCallable<{ orderId: string }, { verified: boolean; alreadyVerified: boolean }>(
    client.functions,
    'verifyShopkeeperPayment'
  )({ orderId, reference: 'TEST-REF' });
}

function createCheckout(client: Awaited<ReturnType<typeof createIdentity>>, data: Record<string, unknown>) {
  return httpsCallable<Record<string, unknown>, { orderId: string; orderNumber: string; totalPaise: number; subtotalPaise: number; deliveryChargePaise: number; status: string; recovered: boolean }>(
    client.functions,
    'createCustomerCheckout'
  )(data);
}

function call(client: Awaited<ReturnType<typeof createIdentity>>, name: string, data: Record<string, unknown>) {
  return httpsCallable<Record<string, unknown>, Record<string, unknown>>(client.functions, name)(data);
}

async function read(path: string) {
  const snapshot = await adminDb.doc(path).get();
  assert.ok(snapshot.exists, `expected ${path} to exist`);
  return snapshot.data()!;
}

test('Firestore rules and callable reliability operations', { timeout: 120_000 }, async (t) => {
  const storeAId = unique('storeA');
  const storeBId = unique('storeB');
  const shopA = await createIdentity('SHOPKEEPER', storeAId);
  const shopB = await createIdentity('SHOPKEEPER', storeBId);
  const customer = await createIdentity('CUSTOMER');

  await t.test('trusted checkout calculates authoritative totals and reserves stock for supported payment methods', async () => {
    const productId = unique('checkout_product');
    const now = new Date().toISOString();
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'Test rice', unit: 'kg', pricePaise: 600,
      stockQuantity: 20, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    for (const [paymentMethod, fulfillmentType] of [
      ['CASH_ON_DELIVERY', 'DELIVERY'], ['PAY_AT_PICKUP', 'PICKUP'], ['UPI', 'PICKUP'], ['UDHAAR', 'PICKUP'],
    ]) {
      const result = await createCheckout(customer, {
        storeId: storeAId, items: [{ productId, quantity: 1 }], fulfillmentType, paymentMethod,
        deliveryAddress: fulfillmentType === 'DELIVERY' ? 'Test address' : '',
        customerNote: '', idempotencyKey: unique('checkout_attempt'),
        pricePaise: 1, totalPaise: 1,
      });
      const order = await read(`orders/${result.data.orderId}`);
      assert.equal(order.status, 'PENDING_STORE_REVIEW');
      assert.equal(order.paymentStatus, 'UNPAID');
      assert.equal(order.items[0].unitPricePaiseSnapshot, 600);
      assert.equal(order.subtotalPaise, 600);
      assert.equal(order.deliveryChargePaise, fulfillmentType === 'DELIVERY' ? 2000 : 0);
      assert.equal(result.data.totalPaise, fulfillmentType === 'DELIVERY' ? 2600 : 600);
      assert.equal((await read(`payments/${result.data.orderId}`)).paymentStatus, 'UNPAID');
      assert.equal((await read(`inventory_reservations/${result.data.orderId}_${productId}`)).status, 'ACTIVE');
    }
    assert.equal((await read(`products/${productId}`)).reservedQuantity, 4);
  });

  await t.test('checkout retry is idempotent and concurrent checkouts cannot oversell', async () => {
    const now = new Date().toISOString();
    const productId = unique('concurrent_product');
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'One item', unit: 'each', pricePaise: 100,
      stockQuantity: 1, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    const key = unique('stable_attempt');
    const payload = { storeId: storeAId, items: [{ productId, quantity: 1 }], fulfillmentType: 'PICKUP', paymentMethod: 'PAY_AT_PICKUP', deliveryAddress: '', customerNote: '', idempotencyKey: key };
    const [first, retry] = await Promise.all([createCheckout(customer, payload), createCheckout(customer, payload)]);
    assert.equal(first.data.orderId, retry.data.orderId);
    const raceProductId = unique('race_product');
    await adminDb.doc(`products/${raceProductId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'One race item', unit: 'each', pricePaise: 100,
      stockQuantity: 1, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    const racePayload = { ...payload, items: [{ productId: raceProductId, quantity: 1 }] };
    const attemptA = createCheckout(customer, { ...racePayload, idempotencyKey: unique('race_a') });
    const attemptB = createCheckout(customer, { ...racePayload, idempotencyKey: unique('race_b') });
    const results = await Promise.allSettled([attemptA, attemptB]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal((await read(`products/${raceProductId}`)).reservedQuantity, 1);
  });

  await t.test('reservation follows review, confirmation, fulfillment and completion atomically', async () => {
    const now = new Date().toISOString();
    const productId = unique('lifecycle_product');
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'Lifecycle item', unit: 'each', pricePaise: 250,
      stockQuantity: 4, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    const checkoutResult = await createCheckout(customer, {
      storeId: storeAId, items: [{ productId, quantity: 2 }], fulfillmentType: 'PICKUP',
      paymentMethod: 'PAY_AT_PICKUP', deliveryAddress: '', customerNote: '', idempotencyKey: unique('lifecycle'),
    });
    const { orderId } = checkoutResult.data;
    assert.equal((await read(`products/${productId}`)).reservedQuantity, 2);
    await call(shopA, 'proposeShopkeeperOrder', {
      orderId, mode: 'ACCEPT_AS_REQUESTED', items: [{ productId, quantity: 2 }], deliveryChargePaise: 0, note: 'Ready to confirm',
    });
    assert.equal((await read(`orders/${orderId}`)).status, 'AWAITING_CUSTOMER_CONFIRMATION');
    await call(customer, 'transitionCustomerOrder', { orderId, responseType: 'CONFIRM_ORDER' });
    assert.equal((await read(`orders/${orderId}`)).reservationExpiresAt, null);
    await call(shopA, 'advanceShopkeeperOrder', { orderId, fromStatus: 'CONFIRMED', status: 'PREPARING' });
    await call(shopA, 'advanceShopkeeperOrder', { orderId, fromStatus: 'PREPARING', status: 'READY_FOR_PICKUP' });
    const completion = await complete(shopA, orderId);
    assert.equal(completion.data.completed, true);
    assert.equal((await read(`products/${productId}`)).stockQuantity, 2);
    assert.equal((await read(`products/${productId}`)).reservedQuantity, 0);
    assert.equal((await read(`inventory_reservations/${orderId}_${productId}`)).status, 'CONSUMED');
    assert.equal((await read(`orders/${orderId}`)).status, 'COMPLETED');
    assert.equal((await complete(shopA, orderId)).data.alreadyCompleted, true);
    assert.equal((await read(`products/${productId}`)).stockQuantity, 2);
  });

  await t.test('shopkeeper rejection releases inventory reservation exactly once', async () => {
    const now = new Date().toISOString();
    const productId = unique('reject_product');
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'Rejected item', unit: 'each', pricePaise: 150,
      stockQuantity: 3, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    const { data } = await createCheckout(customer, {
      storeId: storeAId, items: [{ productId, quantity: 2 }], fulfillmentType: 'PICKUP',
      paymentMethod: 'PAY_AT_PICKUP', deliveryAddress: '', customerNote: '', idempotencyKey: unique('reject'),
    });
    await call(shopA, 'rejectShopkeeperOrder', { orderId: data.orderId, reason: 'Stock issue' });
    const repeat = await call(shopA, 'rejectShopkeeperOrder', { orderId: data.orderId, reason: 'Repeated request' });
    assert.equal(repeat.data.alreadyApplied, true);
    assert.equal((await read(`orders/${data.orderId}`)).status, 'REJECTED');
    assert.equal((await read(`products/${productId}`)).reservedQuantity, 0);
    assert.equal((await read(`inventory_reservations/${data.orderId}_${productId}`)).status, 'RELEASED');
  });

  await t.test('expired unconfirmed orders release stock and cancel exactly once', async () => {
    const now = new Date().toISOString();
    const productId = unique('expiry_product');
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'Expiry item', unit: 'each', pricePaise: 120,
      stockQuantity: 2, reservedQuantity: 0, isAvailable: true, createdAt: now, updatedAt: now,
    });
    const { data } = await createCheckout(customer, {
      storeId: storeAId, items: [{ productId, quantity: 1 }], fulfillmentType: 'PICKUP',
      paymentMethod: 'PAY_AT_PICKUP', deliveryAddress: '', customerNote: '', idempotencyKey: unique('expiry'),
    });
    await adminDb.doc(`orders/${data.orderId}`).update({ reservationExpiresAt: Timestamp.fromMillis(Date.now() - 1) });
    assert.equal(await expireReservationOrder(adminDb, data.orderId), true);
    assert.equal(await expireReservationOrder(adminDb, data.orderId), false);
    assert.equal((await read(`orders/${data.orderId}`)).status, 'CANCELLED');
    assert.equal((await read(`products/${productId}`)).reservedQuantity, 0);
    assert.equal((await read(`inventory_reservations/${data.orderId}_${productId}`)).status, 'RELEASED');
  });
  await t.test('checkout rules reject missing payment mirrors and forged store ownership', async () => {
    const now = new Date().toISOString();
    await assert.rejects(
      getDoc(doc(customer.db, 'orders', unique('missing_order'))),
      (error: { code?: string }) => error.code === 'permission-denied'
    );
    const orderId = unique('checkout_unpaired');
    const order = {
      customerId: customer.uid,
      storeId: storeAId,
      storeOwnerId: shopA.uid,
      status: 'PENDING_STORE_REVIEW',
      paymentStatus: 'UNPAID',
      paymentMethod: 'CASH_ON_DELIVERY',
      items: [{ productId: unique('product'), quantity: 1 }],
      totalPaise: 100,
      createdAt: now,
      updatedAt: now,
    };
    const unpaired = writeBatch(customer.db);
    unpaired.set(doc(customer.db, 'orders', orderId), order);
    await assert.rejects(unpaired.commit(), (error: { code?: string }) => error.code === 'permission-denied');

    const forgedOrderId = unique('checkout_forged');
    const forged = writeBatch(customer.db);
    forged.set(doc(customer.db, 'orders', forgedOrderId), { ...order, storeOwnerId: shopB.uid });
    forged.set(doc(customer.db, 'payments', forgedOrderId), {
      orderId: forgedOrderId,
      customerId: customer.uid,
      storeId: storeAId,
      storeOwnerId: shopB.uid,
      paymentMethod: 'CASH_ON_DELIVERY',
      expectedAmountPaise: 100,
      paymentStatus: 'UNPAID',
      createdAt: now,
      updatedAt: now,
    });
    await assert.rejects(forged.commit(), (error: { code?: string }) => error.code === 'permission-denied');

    const wrongRoleOrderId = unique('checkout_wrong_role');
    const wrongRole = writeBatch(shopB.db);
    wrongRole.set(doc(shopB.db, 'orders', wrongRoleOrderId), {
      ...order,
      customerId: shopB.uid,
    });
    wrongRole.set(doc(shopB.db, 'payments', wrongRoleOrderId), {
      orderId: wrongRoleOrderId,
      customerId: shopB.uid,
      storeId: storeAId,
      storeOwnerId: shopA.uid,
      paymentMethod: 'CASH_ON_DELIVERY',
      expectedAmountPaise: 100,
      paymentStatus: 'UNPAID',
      createdAt: now,
      updatedAt: now,
    });
    await assert.rejects(wrongRole.commit(), (error: { code?: string }) => error.code === 'permission-denied');
  });

  await t.test('authorized completion atomically updates stock, order, event and notification', async () => {
    const { orderId, productId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid });
    const result = (await complete(shopA, orderId)).data;
    assert.equal(result.completed, true);
    assert.equal((await read(`orders/${orderId}`)).status, 'COMPLETED');
    assert.equal((await read(`products/${productId}`)).stockQuantity, 3);
    assert.equal((await read(`order_events/${orderId}_completed`)).toStatus, 'COMPLETED');
    assert.equal((await read(`notifications/${orderId}_completed`)).recipientId, customer.uid);
  });

  await t.test('client cannot complete without the backend stock transaction', async () => {
    const { orderId, productId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid });
    await assert.rejects(updateDoc(doc(shopA.db, 'orders', orderId), { status: 'COMPLETED' }));
    assert.equal((await read(`orders/${orderId}`)).status, 'READY_FOR_PICKUP');
    assert.equal((await read(`products/${productId}`)).stockQuantity, 5);
  });

  await t.test('insufficient stock leaves order and inventory unchanged', async () => {
    const { orderId, productId } = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, quantity: 5, stock: 4, reserved: 1,
    });
    await assert.rejects(complete(shopA, orderId), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`orders/${orderId}`)).status, 'READY_FOR_PICKUP');
    assert.equal((await read(`products/${productId}`)).stockQuantity, 4);
  });

  await t.test('Shopkeeper cannot complete another store order or consume a foreign product', async () => {
    const foreignOrder = await seedOrder({ ownerId: shopB.uid, storeId: storeBId, customerId: customer.uid });
    await assert.rejects(complete(shopA, foreignOrder.orderId), (error: { code?: string }) => error.code === 'functions/permission-denied');
    await assert.rejects(updateDoc(doc(shopA.db, 'orders', foreignOrder.orderId), { status: 'COMPLETED' }));

    const foreignProductOrder = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid,
      productOwnerId: shopB.uid, productStoreId: storeBId,
    });
    await assert.rejects(complete(shopA, foreignProductOrder.orderId), (error: { code?: string }) => error.code === 'functions/permission-denied');
    assert.equal((await read(`orders/${foreignProductOrder.orderId}`)).status, 'READY_FOR_PICKUP');
  });

  await t.test('customer and invalid state cannot use Shopkeeper completion', async () => {
    const { orderId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid });
    await assert.rejects(complete(customer as never, orderId), (error: { code?: string }) => error.code === 'functions/permission-denied');
    await assert.rejects(updateDoc(doc(customer.db, 'orders', orderId), { status: 'PREPARING' }));

    const pending = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'PENDING_STORE_REVIEW',
    });
    await assert.rejects(complete(shopA, pending.orderId), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    await assert.rejects(updateDoc(doc(shopA.db, 'orders', pending.orderId), { status: 'COMPLETED' }));
  });

  await t.test('duplicate and concurrent completion calls deduct stock once', async () => {
    const { orderId, productId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid });
    await Promise.all([complete(shopA, orderId), complete(shopA, orderId)]);
    await complete(shopA, orderId);
    assert.equal((await read(`products/${productId}`)).stockQuantity, 3);
    assert.equal((await read(`orders/${orderId}`)).status, 'COMPLETED');
    assert.equal((await adminDb.collection('order_events').where('orderId', '==', orderId).get()).size, 1);
    assert.equal((await adminDb.collection('notifications').where('orderId', '==', orderId).get()).size, 1);
  });

  await t.test('payment verification atomically mirrors status and is idempotent', async () => {
    const { orderId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'COMPLETED' });
    await verifyPayment(shopA, orderId);
    await verifyPayment(shopA, orderId);
    assert.equal((await read(`payments/${orderId}`)).paymentStatus, 'VERIFIED_PAID');
    assert.equal((await read(`orders/${orderId}`)).paymentStatus, 'VERIFIED_PAID');
    assert.equal((await read(`order_events/${orderId}_payment_verified`)).eventType, 'PAYMENT_STATUS_CHANGED');
    assert.equal((await read(`notifications/${orderId}_payment_verified`)).type, 'PAYMENT');
  });

  await t.test('payment failure and invalid states do not partially update records', async () => {
    const wrongAmount = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'COMPLETED',
      expectedAmountPaise: 1201,
    });
    await assert.rejects(verifyPayment(shopA, wrongAmount.orderId), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`payments/${wrongAmount.orderId}`)).paymentStatus, 'UNPAID');
    assert.equal((await read(`orders/${wrongAmount.orderId}`)).paymentStatus, 'UNPAID');

    const inconsistent = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'COMPLETED',
      paymentStatus: 'PENDING_VERIFICATION',
    });
    await adminDb.doc(`payments/${inconsistent.orderId}`).update({ paymentStatus: 'UNPAID' });
    await assert.rejects(verifyPayment(shopA, inconsistent.orderId), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`orders/${inconsistent.orderId}`)).paymentStatus, 'PENDING_VERIFICATION');
    assert.equal((await read(`payments/${inconsistent.orderId}`)).paymentStatus, 'UNPAID');

    const refunded = await seedOrder({
      ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'COMPLETED', paymentStatus: 'REFUNDED',
    });
    await assert.rejects(verifyPayment(shopA, refunded.orderId), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`payments/${refunded.orderId}`)).paymentStatus, 'REFUNDED');

    const foreignPayment = await seedOrder({ ownerId: shopB.uid, storeId: storeBId, customerId: customer.uid, status: 'COMPLETED' });
    await assert.rejects(verifyPayment(shopA, foreignPayment.orderId), (error: { code?: string }) => error.code === 'functions/permission-denied');
  });

  await t.test('UPI cannot be reported or verified before the customer accepts the final receipt', async () => {
    const pending = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'PENDING_STORE_REVIEW' });
    await assert.rejects(call(customer, 'markCustomerUpiSent', { orderId: pending.orderId, reference: 'EARLY-TEST' }),
      (error: { code?: string }) => error.code === 'functions/failed-precondition');
    await assert.rejects(verifyPayment(shopA, pending.orderId),
      (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`orders/${pending.orderId}`)).paymentStatus, 'UNPAID');
    assert.equal((await read(`payments/${pending.orderId}`)).paymentStatus, 'UNPAID');

    const alreadyReported = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'PENDING_STORE_REVIEW', paymentStatus: 'PENDING_VERIFICATION' });
    await assert.rejects(call(shopA, 'proposeShopkeeperOrder', {
      orderId: alreadyReported.orderId, mode: 'REVISE', items: [{ productId: alreadyReported.productId, quantity: 2 }], note: 'test',
    }), (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`orders/${alreadyReported.orderId}`)).totalPaise, 1200);

    const udhaar = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid, status: 'COMPLETED', paymentMethod: 'UDHAAR' });
    await assert.rejects(verifyPayment(shopA, udhaar.orderId),
      (error: { code?: string }) => error.code === 'functions/failed-precondition');
    assert.equal((await read(`payments/${udhaar.orderId}`)).paymentStatus, 'UNPAID');
  });

  await t.test('rules require payment mirror writes and reject client-side verification', async () => {
    const { orderId } = await seedOrder({ ownerId: shopA.uid, storeId: storeAId, customerId: customer.uid });
    await assert.rejects(updateDoc(doc(shopA.db, 'orders', orderId), { paymentStatus: 'VERIFIED_PAID' }));
    await assert.rejects(updateDoc(doc(shopA.db, 'payments', orderId), {
      paymentStatus: 'VERIFIED_PAID', verifiedBy: shopA.uid, verifiedAt: new Date().toISOString(),
    }));
    await assert.rejects(updateDoc(doc(customer.db, 'orders', orderId), { status: 'PREPARING' }));
    await assert.rejects(updateDoc(doc(shopA.db, 'products', (await seedOrder({
      ownerId: shopB.uid, storeId: storeBId, customerId: customer.uid,
    })).productId), { stockQuantity: 0 }));

    const invalidMirror = writeBatch(shopA.db);
    invalidMirror.update(doc(shopA.db, 'orders', orderId), { paymentStatus: 'PENDING_VERIFICATION' });
    await assert.rejects(invalidMirror.commit());

    const validMirror = writeBatch(customer.db);
    validMirror.update(doc(customer.db, 'orders', orderId), { paymentStatus: 'PENDING_VERIFICATION' });
    validMirror.update(doc(customer.db, 'payments', orderId), {
      paymentStatus: 'PENDING_VERIFICATION', gatewayReference: 'UPI-LOCAL', customerMarkedSentAt: new Date().toISOString(),
    });
    await assert.rejects(validMirror.commit());
    await call(customer, 'markCustomerUpiSent', { orderId, reference: 'UPI-LOCAL' });
    assert.equal((await getDoc(doc(customer.db, 'orders', orderId))).data()?.paymentStatus, 'PENDING_VERIFICATION');
    assert.equal((await read(`payments/${orderId}`)).paymentStatus, 'PENDING_VERIFICATION');
  });

  await t.test('legacy products without reservedQuantity remain editable without allowing clients to set it', async () => {
    const productId = unique('legacy_product');
    await adminDb.doc(`products/${productId}`).set({
      ownerId: shopA.uid, storeId: storeAId, name: 'Legacy rice', unit: 'kg', pricePaise: 500,
      stockQuantity: 5, isAvailable: true,
    });
    await updateDoc(doc(shopA.db, 'products', productId), { stockQuantity: 4 });
    assert.equal((await read(`products/${productId}`)).stockQuantity, 4);
    await assert.rejects(updateDoc(doc(shopA.db, 'products', productId), { reservedQuantity: 0 }));
  });
});
