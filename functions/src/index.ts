import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

if (getApps().length === 0) initializeApp();
const db = getFirestore();
const REGION = 'us-central1';

function requiredId(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.includes('/')) {
    throw new HttpsError('invalid-argument', `${label} is required.`);
  }
  return value;
}

function requireShopkeeper(profile: FirebaseFirestore.DocumentData | undefined, uid: string) {
  if (!profile || profile.role !== 'SHOPKEEPER' || typeof profile.storeId !== 'string' || !profile.storeId) {
    throw new HttpsError('permission-denied', 'Only an authenticated Shopkeeper can perform this action.');
  }
  return { uid, storeId: profile.storeId };
}

export const completeShopkeeperOrder = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to complete an order.');
  const orderId = requiredId(request.data?.orderId, 'Order');
  const uid = request.auth.uid;
  const userRef = db.collection('users').doc(uid);
  const orderRef = db.collection('orders').doc(orderId);
  const eventRef = db.collection('order_events').doc(`${orderId}_completed`);
  const notificationRef = db.collection('notifications').doc(`${orderId}_completed`);
  const nowIso = new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef)]);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'This order no longer exists. Refresh the order list.');
    const actor = requireShopkeeper(userSnap.data(), uid);
    const order = orderSnap.data()!;
    const storeId = String(order.storeId || '');
    const storeOwnerId = String(order.storeOwnerId || '');
    if (storeOwnerId !== uid || storeId !== actor.storeId) {
      throw new HttpsError('permission-denied', 'You are not authorized to complete this store order.');
    }
    if (order.status === 'COMPLETED') return { completed: true, alreadyCompleted: true };
    if (!['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(String(order.status))) {
      throw new HttpsError('failed-precondition', 'Only ready or dispatched orders can be completed. Refresh the order first.');
    }

    if (!Array.isArray(order.items) || order.items.length === 0 || order.items.length > 100) {
      throw new HttpsError('failed-precondition', 'This order has no valid inventory items. Contact support.');
    }
    const quantities = new Map<string, number>();
    for (const item of order.items as Array<{ productId?: unknown; quantity?: unknown }>) {
      const productId = typeof item.productId === 'string' ? item.productId : '';
      const quantity = Number(item.quantity);
      if (!productId || productId.includes('/') || !Number.isFinite(quantity) || quantity <= 0) {
        throw new HttpsError('failed-precondition', 'This order contains an invalid item. Contact support.');
      }
      quantities.set(productId, (quantities.get(productId) || 0) + quantity);
    }

    const products = await Promise.all(
      Array.from(quantities, ([productId, quantity]) => {
        const ref = db.collection('products').doc(productId);
        return transaction.get(ref).then((snapshot) => ({ ref, snapshot, quantity }));
      })
    );
    const updates: Array<{ ref: FirebaseFirestore.DocumentReference; stockQuantity: number }> = [];
    for (const { ref, snapshot, quantity } of products) {
      if (!snapshot.exists) throw new HttpsError('failed-precondition', 'An order product is missing. Refresh inventory.');
      const product = snapshot.data()!;
      const stock = Number(product.stockQuantity);
      const reserved = Number(product.reservedQuantity || 0);
      if (product.ownerId !== uid || product.storeId !== storeId) {
        throw new HttpsError('permission-denied', 'An order product no longer belongs to this store.');
      }
      if (!Number.isFinite(stock) || !Number.isFinite(reserved) || stock < 0 || reserved < 0 || quantity > stock - reserved) {
        throw new HttpsError('failed-precondition', `Insufficient available stock for ${String(product.name || 'an item')}.`);
      }
      updates.push({ ref, stockQuantity: Math.max(0, Number((stock - quantity).toPrecision(12))) });
    }

    transaction.update(orderRef, { status: 'COMPLETED', updatedAt: nowIso });
    for (const update of updates) transaction.update(update.ref, { stockQuantity: update.stockQuantity, updatedAt: nowIso });
    transaction.create(eventRef, {
      orderId,
      actorId: uid,
      actorRole: 'SHOPKEEPER',
      customerId: String(order.customerId || ''),
      storeOwnerId: uid,
      storeId,
      eventType: 'ORDER_COMPLETED',
      fromStatus: String(order.status),
      toStatus: 'COMPLETED',
      note: 'Order moved to COMPLETED',
      createdAt: nowIso,
    });
    transaction.create(notificationRef, {
      recipientId: String(order.customerId || ''),
      senderId: uid,
      orderId,
      storeId,
      title: `Order ${String(order.orderNumber || orderId)}: COMPLETED`,
      body: `${String(order.shopName || 'The store')} updated your order status.`,
      type: 'ORDER_STATUS',
      read: false,
      createdAt: nowIso,
    });
    return { completed: true, alreadyCompleted: false };
  });
});

export const verifyShopkeeperPayment = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to verify payment.');
  const orderId = requiredId(request.data?.orderId, 'Order');
  const reference = typeof request.data?.reference === 'string' ? request.data.reference.trim().slice(0, 80) : '';
  const uid = request.auth.uid;
  const userRef = db.collection('users').doc(uid);
  const orderRef = db.collection('orders').doc(orderId);
  const paymentRef = db.collection('payments').doc(orderId);
  const eventRef = db.collection('order_events').doc(`${orderId}_payment_verified`);
  const notificationRef = db.collection('notifications').doc(`${orderId}_payment_verified`);
  const nowIso = new Date().toISOString();

  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap, paymentSnap, eventSnap, notificationSnap] = await Promise.all([
      transaction.get(userRef), transaction.get(orderRef), transaction.get(paymentRef),
      transaction.get(eventRef), transaction.get(notificationRef),
    ]);
    if (!orderSnap.exists || !paymentSnap.exists) {
      throw new HttpsError('not-found', 'The order payment record is missing. Contact support.');
    }
    const actor = requireShopkeeper(userSnap.data(), uid);
    const order = orderSnap.data()!;
    const payment = paymentSnap.data()!;
    if (order.storeOwnerId !== uid || order.storeId !== actor.storeId || payment.storeOwnerId !== uid || payment.storeId !== actor.storeId) {
      throw new HttpsError('permission-denied', 'You are not authorized to verify this store payment.');
    }
    if (payment.orderId !== orderId || payment.customerId !== order.customerId || payment.storeOwnerId !== order.storeOwnerId) {
      throw new HttpsError('failed-precondition', 'The payment record does not match this order. Contact support.');
    }
    if (payment.paymentMethod !== order.paymentMethod || String(payment.paymentStatus) !== String(order.paymentStatus || 'UNPAID')) {
      throw new HttpsError('failed-precondition', 'Order and payment details disagree. Contact support before verifying.');
    }
    if (order.status === 'CANCELLED' || order.status === 'REJECTED') {
      throw new HttpsError('failed-precondition', 'Cancelled or rejected orders cannot be verified as paid.');
    }
    if (Number(payment.expectedAmountPaise) !== Number(order.totalPaise)) {
      throw new HttpsError('failed-precondition', 'The payment amount does not match the current order total.');
    }
    if (!['UNPAID', 'PENDING_VERIFICATION', 'VERIFIED_PAID'].includes(String(payment.paymentStatus))) {
      throw new HttpsError('failed-precondition', 'This payment is not in a verifiable state.');
    }
    if (payment.paymentStatus === 'VERIFIED_PAID' && payment.verifiedBy && payment.verifiedBy !== uid) {
      throw new HttpsError('permission-denied', 'This payment was verified by another account.');
    }

    if (payment.paymentStatus !== 'VERIFIED_PAID') {
      transaction.update(paymentRef, {
        paymentStatus: 'VERIFIED_PAID',
        verifiedBy: uid,
        verifiedAt: nowIso,
        ...(reference ? { gatewayReference: reference } : {}),
        updatedAt: nowIso,
      });
    }
    if (order.paymentStatus !== 'VERIFIED_PAID') {
      transaction.update(orderRef, { paymentStatus: 'VERIFIED_PAID', updatedAt: nowIso });
    }
    if (!eventSnap.exists) {
      transaction.create(eventRef, {
        orderId,
        actorId: uid,
        actorRole: 'SHOPKEEPER',
        customerId: String(order.customerId || ''),
        storeOwnerId: uid,
        storeId: actor.storeId,
        eventType: 'PAYMENT_STATUS_CHANGED',
        note: `Shopkeeper verified ${String(order.paymentMethod || '').replace(/_/g, ' ')} payment.`,
        createdAt: nowIso,
      });
    }
    if (!notificationSnap.exists) {
      transaction.create(notificationRef, {
        recipientId: String(order.customerId || ''),
        senderId: uid,
        orderId,
        storeId: actor.storeId,
        title: `Payment verified for ${String(order.orderNumber || orderId)}`,
        body: `${String(order.shopName || 'The store')} confirmed receipt of your payment.`,
        type: 'PAYMENT',
        read: false,
        createdAt: nowIso,
      });
    }
    return { verified: true, alreadyVerified: payment.paymentStatus === 'VERIFIED_PAID' && order.paymentStatus === 'VERIFIED_PAID' };
  });
});
