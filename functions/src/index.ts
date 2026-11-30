import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { createHash } from 'node:crypto';
import { expireReservationOrder, releaseOrderReservations, reservationRef } from './reservationLifecycle';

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

const RESERVATION_MINUTES = 30;
const CUSTOMER_REVIEW_STATUSES = ['PENDING_STORE_REVIEW', 'PROPOSAL_SENT', 'AWAITING_CUSTOMER_CONFIRMATION'];
const UPI_PAYMENT_STATUSES = ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'COMPLETED'];

function canVerifyOrderPayment(order: FirebaseFirestore.DocumentData): boolean {
  if (order.paymentMethod === 'UPI') return UPI_PAYMENT_STATUSES.includes(String(order.status));
  if (order.paymentMethod === 'PAY_AT_PICKUP') return ['READY_FOR_PICKUP', 'COMPLETED'].includes(String(order.status));
  if (order.paymentMethod === 'CASH_ON_DELIVERY') return order.status === 'COMPLETED';
  return false;
}

function checkoutOrderId(uid: string, key: unknown): string {
  if (typeof key !== 'string' || key.length < 8 || key.length > 120) {
    throw new HttpsError('invalid-argument', 'A stable checkout attempt key is required.');
  }
  return `ord_${createHash('sha256').update(`${uid}:${key}`).digest('hex').slice(0, 40)}`;
}

function validQuantity(value: unknown): number {
  const quantity = Number(value);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100 || Math.round(quantity * 1000) !== quantity * 1000) {
    throw new HttpsError('invalid-argument', 'Each item quantity must be greater than zero and at most 100.');
  }
  return quantity;
}

function addNotice(transaction: FirebaseFirestore.Transaction, id: string, recipientId: string, senderId: string, orderId: string, storeId: string, title: string, body: string, type: string, nowIso: string) {
  transaction.create(db.collection('notifications').doc(id), {
    recipientId, senderId, orderId, storeId, title, body, type, read: false, createdAt: nowIso,
  });
}

/** Trusted customer checkout: prices, ownership, fulfillment, totals and stock holds are server-owned. */
export const createCustomerCheckout = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in before placing an order.');
  const uid = request.auth.uid;
  const storeId = requiredId(request.data?.storeId, 'Store');
  const orderId = checkoutOrderId(uid, request.data?.idempotencyKey);
  const fulfillmentType = request.data?.fulfillmentType;
  const paymentMethod = request.data?.paymentMethod;
  const itemsInput = request.data?.items;
  const deliveryAddress = typeof request.data?.deliveryAddress === 'string' ? request.data.deliveryAddress.trim().slice(0, 500) : '';
  const customerNote = typeof request.data?.customerNote === 'string' ? request.data.customerNote.trim().slice(0, 300) : '';
  if (!['PICKUP', 'DELIVERY'].includes(fulfillmentType)) throw new HttpsError('invalid-argument', 'Choose pickup or delivery.');
  if (!['CASH_ON_DELIVERY', 'PAY_AT_PICKUP', 'UPI', 'UDHAAR'].includes(paymentMethod)) throw new HttpsError('invalid-argument', 'Choose a supported payment method.');
  if (!Array.isArray(itemsInput) || itemsInput.length === 0 || itemsInput.length > 100) throw new HttpsError('invalid-argument', 'Your basket is empty or too large.');
  const quantities = new Map<string, number>();
  for (const raw of itemsInput as Array<{ productId?: unknown; quantity?: unknown }>) {
    const productId = requiredId(raw?.productId, 'Product');
    quantities.set(productId, (quantities.get(productId) || 0) + validQuantity(raw.quantity));
  }
  if (quantities.size > 100) throw new HttpsError('invalid-argument', 'Your basket contains too many different items.');
  if (fulfillmentType === 'DELIVERY' && !deliveryAddress) throw new HttpsError('invalid-argument', 'A delivery address is required.');

  const userRef = db.collection('users').doc(uid);
  const storeRef = db.collection('stores').doc(storeId);
  const orderRef = db.collection('orders').doc(orderId);
  const paymentRef = db.collection('payments').doc(orderId);
  const now = Timestamp.now();
  const nowIso = now.toDate().toISOString();
  const expiry = Timestamp.fromMillis(now.toMillis() + RESERVATION_MINUTES * 60_000);
  const inputHash = createHash('sha256').update(JSON.stringify({ storeId, fulfillmentType, paymentMethod, deliveryAddress, customerNote, items: [...quantities].sort(([a], [b]) => a.localeCompare(b)) })).digest('hex');

  return db.runTransaction(async (transaction) => {
    const [userSnap, storeSnap, existingOrderSnap] = await Promise.all([
      transaction.get(userRef), transaction.get(storeRef), transaction.get(orderRef),
    ]);
    if (existingOrderSnap.exists) {
      const existing = existingOrderSnap.data()!;
      if (existing.customerId !== uid || existing.checkoutInputHash !== inputHash) throw new HttpsError('already-exists', 'This checkout key belongs to a different order attempt.');
      return { orderId, orderNumber: existing.orderNumber, totalPaise: existing.totalPaise, subtotalPaise: existing.subtotalPaise, deliveryChargePaise: existing.deliveryChargePaise, status: existing.status, recovered: true };
    }
    const profile = userSnap.data();
    if (!profile || profile.role !== 'CUSTOMER') throw new HttpsError('permission-denied', 'A customer profile is required to place an order.');
    if (!storeSnap.exists) throw new HttpsError('not-found', 'This store is no longer available.');
    const store = storeSnap.data()!;
    const ownerId = String(store.ownerId || '');
    if (!ownerId || store.isAvailable === false || store.isActive === false) throw new HttpsError('failed-precondition', 'This store is currently unavailable.');
    if (fulfillmentType === 'DELIVERY' && store.deliveryEnabled === false) throw new HttpsError('failed-precondition', 'This store supports self pickup only.');
  if (paymentMethod === 'UPI' && !String(store.upiId || '').trim()) throw new HttpsError('failed-precondition', 'This store has not configured a UPI ID. Choose another payment method.');

    const productEntries = [...quantities.entries()];
    const productSnaps = await Promise.all(productEntries.map(([productId]) => transaction.get(db.collection('products').doc(productId))));
    const verifiedItems: Array<Record<string, unknown>> = [];
    const reservationWrites: Array<{ ref: FirebaseFirestore.DocumentReference; productRef: FirebaseFirestore.DocumentReference; product: FirebaseFirestore.DocumentData; quantity: number }> = [];
    for (let index = 0; index < productEntries.length; index += 1) {
      const [productId, quantity] = productEntries[index];
      const productSnap = productSnaps[index];
      if (!productSnap.exists) throw new HttpsError('failed-precondition', 'A product in your basket is no longer available.');
      const product = productSnap.data()!;
      const stock = Number(product.stockQuantity);
      const reserved = Number(product.reservedQuantity || 0);
      const price = Number(product.pricePaise);
      if (product.storeId !== storeId || product.ownerId !== ownerId) throw new HttpsError('permission-denied', 'A basket product does not belong to this store.');
      if (product.isAvailable === false || !Number.isSafeInteger(price) || price <= 0) throw new HttpsError('failed-precondition', `${String(product.name || 'A product')} is unavailable or has an invalid price.`);
      if (!Number.isFinite(stock) || !Number.isFinite(reserved) || stock < 0 || reserved < 0 || quantity > stock - reserved) throw new HttpsError('failed-precondition', `Insufficient available stock for ${String(product.name || 'a product')}.`);
      const lineTotalPaise = Math.round(quantity * price);
      verifiedItems.push({ productId, productNameSnapshot: String(product.name || ''), unitSnapshot: String(product.unit || 'unit'), quantity, unitPricePaiseSnapshot: price, lineTotalPaise });
      reservationWrites.push({ ref: reservationRef(db, orderId, productId), productRef: productSnap.ref, product, quantity });
    }
    const subtotalPaise = verifiedItems.reduce((total, item) => total + Number(item.lineTotalPaise), 0);
    const deliveryChargePaise = fulfillmentType === 'DELIVERY' ? Math.max(0, Math.round(Number(store.deliveryChargePaise ?? 2000))) : 0;
    const totalPaise = subtotalPaise + deliveryChargePaise;
    if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0 || totalPaise > 100_000_000) throw new HttpsError('failed-precondition', 'The calculated order total is outside the supported range.');
    const orderNumber = `BK-${Date.now().toString(36).toUpperCase()}`;
    const order = {
      orderNumber, customerId: uid, storeId, storeOwnerId: ownerId, shopName: String(store.name || ''),
      customerName: String(profile.displayName || profile.name || ''), customerPhone: String(profile.phone || ''),
      deliveryAddress, fulfillmentType, status: 'PENDING_STORE_REVIEW', paymentMethod, paymentStatus: 'UNPAID',
      items: verifiedItems, subtotalPaise, deliveryChargePaise, totalPaise, customerNote, proposalNote: '',
      rejectionReason: '', revisionCount: 0, reservationExpiresAt: expiry, checkoutInputHash: inputHash,
      createdAt: nowIso, updatedAt: nowIso,
    };
    transaction.create(orderRef, order);
    transaction.create(paymentRef, {
      orderId, customerId: uid, storeId, storeOwnerId: ownerId, paymentMethod, expectedAmountPaise: totalPaise,
      paymentStatus: 'UNPAID', upiId: String(store.upiId || ''), gatewayReference: '', customerMarkedSentAt: null,
      verifiedBy: null, verifiedAt: null, refundStatus: 'NONE', createdAt: nowIso, updatedAt: nowIso,
    });
    transaction.create(db.collection('order_events').doc(`${orderId}_created`), {
      orderId, actorId: uid, actorRole: 'CUSTOMER', customerId: uid, storeOwnerId: ownerId, storeId,
      eventType: 'ORDER_CREATED', toStatus: 'PENDING_STORE_REVIEW', note: `Order ${orderNumber} submitted for store review.`, createdAt: nowIso,
    });
    addNotice(transaction, `${orderId}_new_order`, ownerId, uid, orderId, storeId, `New order ${orderNumber}`, `${String(profile.displayName || 'A customer')} requested ${verifiedItems.length} item(s). Review and send a receipt.`, 'NEW_ORDER', nowIso);
    for (const reservation of reservationWrites) {
      transaction.update(reservation.productRef, { reservedQuantity: Number(reservation.product.reservedQuantity || 0) + reservation.quantity, updatedAt: nowIso });
      transaction.create(reservation.ref, { orderId, productId: reservation.ref.id.slice(orderId.length + 1), customerId: uid, storeId, storeOwnerId: ownerId, quantity: reservation.quantity, status: 'ACTIVE', expiresAt: expiry, createdAt: nowIso, updatedAt: nowIso });
    }
    return { orderId, orderNumber, subtotalPaise, deliveryChargePaise, totalPaise, status: 'PENDING_STORE_REVIEW', recovered: false };
  });
});

export const proposeShopkeeperOrder = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to review orders.');
  const orderId = requiredId(request.data?.orderId, 'Order');
  const mode = request.data?.mode;
  const note = typeof request.data?.note === 'string' ? request.data.note.trim().slice(0, 300) : '';
  if (!['ACCEPT_AS_REQUESTED', 'REVISE'].includes(mode)) throw new HttpsError('invalid-argument', 'Choose accept or revise.');
  const uid = request.auth.uid;
  const orderRef = db.collection('orders').doc(orderId);
  const userRef = db.collection('users').doc(uid);
  const now = Timestamp.now(); const nowIso = now.toDate().toISOString();
  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef)]);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'Order not found.');
    const actor = requireShopkeeper(userSnap.data(), uid); const order = orderSnap.data()!;
    if (order.storeOwnerId !== uid || order.storeId !== actor.storeId) throw new HttpsError('permission-denied', 'This order belongs to another store.');
    if (order.status !== 'PENDING_STORE_REVIEW') throw new HttpsError('failed-precondition', 'This order is no longer awaiting store review.');
    const input = request.data?.items;
    if (!Array.isArray(input) || input.length === 0 || input.length > 100) throw new HttpsError('invalid-argument', 'At least one order item is required.');
    const quantities = new Map<string, number>();
    for (const row of input as Array<{ productId?: unknown; quantity?: unknown }>) {
      const productId = requiredId(row?.productId, 'Product'); quantities.set(productId, (quantities.get(productId) || 0) + validQuantity(row.quantity));
    }
    const entries = [...quantities.entries()];
    const storeSnap = await transaction.get(db.collection('stores').doc(actor.storeId));
    if (!storeSnap.exists || storeSnap.data()?.ownerId !== uid) throw new HttpsError('permission-denied', 'Store ownership could not be verified.');
    const store = storeSnap.data()!;
    const paymentSnap = await transaction.get(db.collection('payments').doc(orderId));
    if (!paymentSnap.exists || paymentSnap.data()?.paymentStatus !== 'UNPAID' ||
        Number(paymentSnap.data()?.expectedAmountPaise) !== Number(order.totalPaise) ||
        String(order.paymentStatus || 'UNPAID') !== 'UNPAID') {
      throw new HttpsError('failed-precondition', 'The order must have an unpaid, matching payment record before its receipt can be revised.');
    }
    if (order.fulfillmentType === 'DELIVERY' && store.deliveryEnabled === false) throw new HttpsError('failed-precondition', 'Delivery is no longer available for this store.');
    const [productSnaps, reservationSnaps] = await Promise.all([
      Promise.all(entries.map(([id]) => transaction.get(db.collection('products').doc(id)))),
      Promise.all(entries.map(([id]) => transaction.get(reservationRef(db, orderId, id)))),
    ]);
    const oldReservations = await Promise.all((Array.isArray(order.items) ? order.items : []).map((item: { productId?: string }) => transaction.get(reservationRef(db, orderId, String(item.productId || '')))));
    const oldByProduct = new Map(oldReservations.filter((snap) => snap.exists && snap.data()?.status === 'ACTIVE').map((snap) => [String(snap.data()!.productId), Number(snap.data()!.quantity)]));
    const cleanItems: Array<Record<string, unknown>> = [];
    const reservationPlan: Array<{ productRef: FirebaseFirestore.DocumentReference; reservationRef: FirebaseFirestore.DocumentReference; product: FirebaseFirestore.DocumentData; quantity: number; oldQuantity: number }> = [];
    for (let index = 0; index < entries.length; index += 1) {
      const [productId, quantity] = entries[index]; const productSnap = productSnaps[index];
      if (!productSnap.exists) throw new HttpsError('failed-precondition', 'A proposed product is no longer available.');
      const product = productSnap.data()!; const oldQuantity = oldByProduct.get(productId) || 0;
      if (product.ownerId !== uid || product.storeId !== actor.storeId || product.isAvailable === false) throw new HttpsError('permission-denied', 'A proposed product does not belong to this store or is unavailable.');
      const available = Number(product.stockQuantity) - Number(product.reservedQuantity || 0) + oldQuantity;
      if (!Number.isFinite(available) || quantity > available) throw new HttpsError('failed-precondition', `Insufficient available stock for ${String(product.name || 'a product')}.`);
      const price = Number(product.pricePaise); if (!Number.isSafeInteger(price) || price <= 0) throw new HttpsError('failed-precondition', 'A product has an invalid price.');
      cleanItems.push({ productId, productNameSnapshot: String(product.name || ''), unitSnapshot: String(product.unit || 'unit'), quantity, unitPricePaiseSnapshot: price, lineTotalPaise: quantity * price });
      reservationPlan.push({ productRef: productSnap.ref, reservationRef: reservationRef(db, orderId, productId), product, quantity, oldQuantity });
    }
    // Also release products removed from a revised proposal.
    const oldProductIds = [...oldByProduct.keys()];
    const removed = oldProductIds.filter((id) => !quantities.has(id));
    const removedSnaps = await Promise.all(removed.map((id) => transaction.get(db.collection('products').doc(id))));
    const subtotalPaise = cleanItems.reduce((sum, item) => sum + Number(item.lineTotalPaise), 0);
    const deliveryChargePaise = order.fulfillmentType === 'DELIVERY' ? Math.max(0, Math.round(Number(store.deliveryChargePaise ?? 2000))) : 0;
    const totalPaise = subtotalPaise + deliveryChargePaise;
    const nextStatus = mode === 'REVISE' ? 'PROPOSAL_SENT' : 'AWAITING_CUSTOMER_CONFIRMATION';
    const revision = Number(order.revisionCount || 0) + 1;
    const expiresAt = Timestamp.fromMillis(now.toMillis() + RESERVATION_MINUTES * 60_000);
    const paymentRef = db.collection('payments').doc(orderId); const receiptRef = db.collection('receipts').doc(`${orderId}_${revision}`);
    const eventRef = db.collection('order_events').doc(`${orderId}_proposal_${revision}`);
    const notificationRef = db.collection('notifications').doc(`${orderId}_proposal_${revision}`);
    for (const plan of reservationPlan) {
      transaction.update(plan.productRef, { reservedQuantity: Number(plan.product.reservedQuantity || 0) + plan.quantity - plan.oldQuantity, updatedAt: nowIso });
      const existingReservation = reservationSnaps[entries.findIndex(([id]) => id === plan.reservationRef.id.slice(orderId.length + 1))];
      const reservationData = { orderId, productId: plan.reservationRef.id.slice(orderId.length + 1), customerId: order.customerId, storeId: actor.storeId, storeOwnerId: uid, quantity: plan.quantity, status: 'ACTIVE', expiresAt, updatedAt: nowIso };
      if (existingReservation.exists) transaction.update(plan.reservationRef, reservationData); else transaction.create(plan.reservationRef, { ...reservationData, createdAt: nowIso });
    }
    removed.forEach((id, index) => {
      const reservationRefValue = reservationRef(db, orderId, id); const reservationSnap = oldReservations.find((snap) => snap.exists && snap.data()?.productId === id);
      if (removedSnaps[index].exists) transaction.update(removedSnaps[index].ref, { reservedQuantity: Math.max(0, Number(removedSnaps[index].data()!.reservedQuantity || 0) - Number(oldByProduct.get(id) || 0)), updatedAt: nowIso });
      if (reservationSnap?.exists) transaction.update(reservationRefValue, { status: 'RELEASED', quantity: 0, updatedAt: nowIso, releasedAt: nowIso });
    });
    transaction.update(orderRef, { status: nextStatus, items: cleanItems, subtotalPaise, deliveryChargePaise, totalPaise, proposalNote: note || 'Store reviewed the requested items.', revisionCount: revision, reservationExpiresAt: expiresAt, updatedAt: nowIso });
    transaction.update(paymentRef, { expectedAmountPaise: totalPaise, updatedAt: nowIso });
    transaction.create(receiptRef, { orderId, orderNumber: order.orderNumber, revision, customerId: order.customerId, storeId: actor.storeId, storeOwnerId: uid, shopName: order.shopName, customerName: order.customerName, items: cleanItems, subtotalPaise, deliveryChargePaise, finalAmountPaise: totalPaise, paymentMethod: order.paymentMethod, status: nextStatus, note, createdAt: nowIso });
    transaction.create(eventRef, { orderId, actorId: uid, actorRole: 'SHOPKEEPER', customerId: order.customerId, storeOwnerId: uid, storeId: actor.storeId, eventType: mode === 'REVISE' ? 'ITEMS_CHANGED' : 'SHOPKEEPER_ACCEPTED', fromStatus: order.status, toStatus: nextStatus, note, createdAt: nowIso });
    transaction.create(notificationRef, { recipientId: order.customerId, senderId: uid, orderId, storeId: actor.storeId, title: mode === 'REVISE' ? `Revised proposal for ${String(order.orderNumber)}` : `Receipt ready for ${String(order.orderNumber)}`, body: note || `${String(order.shopName || 'The store')} sent a receipt for confirmation.`, type: 'RECEIPT_PROPOSAL', read: false, createdAt: nowIso });
    return { status: nextStatus, totalPaise };
  });
});

export const transitionCustomerOrder = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to respond to this order.');
  const orderId = requiredId(request.data?.orderId, 'Order'); const responseType = request.data?.responseType;
  if (!['CONFIRM_ORDER', 'ACCEPT_PROPOSED_CHANGES', 'REQUEST_CHANGES', 'CANCEL_ORDER'].includes(responseType)) throw new HttpsError('invalid-argument', 'Unsupported order response.');
  const uid = request.auth.uid; const orderRef = db.collection('orders').doc(orderId); const userRef = db.collection('users').doc(uid);
  const now = Timestamp.now(); const nowIso = now.toDate().toISOString(); const note = typeof request.data?.note === 'string' ? request.data.note.trim().slice(0, 300) : '';
  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef)]);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'Order not found.'); const profile = userSnap.data(); const order = orderSnap.data()!;
    if (!profile || profile.role !== 'CUSTOMER' || order.customerId !== uid) throw new HttpsError('permission-denied', 'This order belongs to another customer.');
    const nextStatus = ['CONFIRM_ORDER', 'ACCEPT_PROPOSED_CHANGES'].includes(responseType) ? 'CONFIRMED' : responseType === 'REQUEST_CHANGES' ? 'PENDING_STORE_REVIEW' : 'CANCELLED';
    if (order.status === nextStatus) return { status: nextStatus, alreadyApplied: true };
    const allowed = CUSTOMER_REVIEW_STATUSES.includes(String(order.status));
    if (!allowed) throw new HttpsError('failed-precondition', 'This order is no longer awaiting your response.');
    if (nextStatus === 'CONFIRMED' && !['AWAITING_CUSTOMER_CONFIRMATION', 'PROPOSAL_SENT'].includes(String(order.status))) throw new HttpsError('failed-precondition', 'The store has not sent a receipt to confirm.');
    if (nextStatus === 'PENDING_STORE_REVIEW' && !['AWAITING_CUSTOMER_CONFIRMATION', 'PROPOSAL_SENT'].includes(String(order.status))) throw new HttpsError('failed-precondition', 'There is no proposal to revise.');
    if (nextStatus === 'CANCELLED') await releaseOrderReservations(db, transaction, orderId, order, nowIso);
    const eventType = responseType === 'ACCEPT_PROPOSED_CHANGES' ? 'CUSTOMER_ACCEPTED_CHANGES' : responseType === 'CONFIRM_ORDER' ? 'CUSTOMER_CONFIRMED' : responseType === 'REQUEST_CHANGES' ? 'CUSTOMER_REQUESTED_CHANGES' : 'ORDER_CANCELLED';
    const update: Record<string, unknown> = { status: nextStatus, updatedAt: nowIso, ...(note ? { customerNote: note } : {}) };
    if (nextStatus === 'CONFIRMED' || nextStatus === 'CANCELLED') update.reservationExpiresAt = null;
    else update.reservationExpiresAt = Timestamp.fromMillis(now.toMillis() + RESERVATION_MINUTES * 60_000);
    transaction.update(orderRef, update);
    transaction.create(db.collection('customer_responses').doc(`${orderId}_${now.toMillis()}`), { orderId, receiptId: String(request.data?.receiptId || ''), customerId: uid, storeId: order.storeId, storeOwnerId: order.storeOwnerId, responseType, note, createdAt: nowIso });
    transaction.create(db.collection('order_events').doc(`${orderId}_customer_${now.toMillis()}`), { orderId, actorId: uid, actorRole: 'CUSTOMER', customerId: uid, storeId: order.storeId, storeOwnerId: order.storeOwnerId, eventType, fromStatus: order.status, toStatus: nextStatus, note, createdAt: nowIso });
    addNotice(transaction, `${orderId}_customer_${now.toMillis()}`, String(order.storeOwnerId), uid, orderId, String(order.storeId), `Customer replied on ${String(order.orderNumber)}`, `${String(profile.displayName || 'Customer')}: ${String(responseType).replace(/_/g, ' ')}${note ? ` — ${note}` : ''}`, 'CUSTOMER_RESPONSE', nowIso);
    return { status: nextStatus };
  });
});

export const rejectShopkeeperOrder = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to reject this order.');
  const orderId = requiredId(request.data?.orderId, 'Order'); const reason = typeof request.data?.reason === 'string' ? request.data.reason.trim().slice(0, 300) : '';
  if (!reason) throw new HttpsError('invalid-argument', 'A rejection reason is required.');
  const uid = request.auth.uid; const nowIso = new Date().toISOString(); const orderRef = db.collection('orders').doc(orderId); const userRef = db.collection('users').doc(uid);
  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef)]);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'Order not found.'); const actor = requireShopkeeper(userSnap.data(), uid); const order = orderSnap.data()!;
    if (order.storeOwnerId !== uid || order.storeId !== actor.storeId) throw new HttpsError('permission-denied', 'This order belongs to another store.');
    if (order.status === 'REJECTED') return { status: 'REJECTED', alreadyApplied: true };
    if (order.status !== 'PENDING_STORE_REVIEW') throw new HttpsError('failed-precondition', 'Only orders awaiting review can be rejected.');
    await releaseOrderReservations(db, transaction, orderId, order, nowIso);
    transaction.update(orderRef, { status: 'REJECTED', rejectionReason: reason, reservationExpiresAt: null, updatedAt: nowIso });
    transaction.create(db.collection('order_events').doc(`${orderId}_rejected`), { orderId, actorId: uid, actorRole: 'SHOPKEEPER', customerId: order.customerId, storeOwnerId: uid, storeId: actor.storeId, eventType: 'SHOPKEEPER_REJECTED', fromStatus: order.status, toStatus: 'REJECTED', note: reason, createdAt: nowIso });
    addNotice(transaction, `${orderId}_rejected`, String(order.customerId), uid, orderId, actor.storeId, `Order ${String(order.orderNumber)} rejected`, reason, 'ORDER_REJECTED', nowIso);
    return { status: 'REJECTED' };
  });
});

export const advanceShopkeeperOrder = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to update this order.');
  const orderId = requiredId(request.data?.orderId, 'Order'); const nextStatus = request.data?.status;
  const allowedTransitions: Record<string, string[]> = { CONFIRMED: ['PREPARING', 'CANCELLED'], PREPARING: ['READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'CANCELLED'], READY_FOR_PICKUP: ['OUT_FOR_DELIVERY'] };
  if (!Object.hasOwn(allowedTransitions, String(request.data?.fromStatus || '')) || !allowedTransitions[String(request.data.fromStatus)].includes(String(nextStatus))) throw new HttpsError('invalid-argument', 'Unsupported fulfillment status transition.');
  const uid = request.auth.uid; const nowIso = new Date().toISOString(); const orderRef = db.collection('orders').doc(orderId); const userRef = db.collection('users').doc(uid);
  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef)]);
    if (!orderSnap.exists) throw new HttpsError('not-found', 'Order not found.'); const actor = requireShopkeeper(userSnap.data(), uid); const order = orderSnap.data()!;
    if (order.storeOwnerId !== uid || order.storeId !== actor.storeId) throw new HttpsError('permission-denied', 'This order belongs to another store.');
    if (order.status === nextStatus) return { status: nextStatus, alreadyApplied: true };
    if (order.status !== request.data.fromStatus) throw new HttpsError('failed-precondition', 'The order changed. Refresh and try again.');
    if (nextStatus === 'CANCELLED') await releaseOrderReservations(db, transaction, orderId, order, nowIso);
    transaction.update(orderRef, { status: nextStatus, ...(nextStatus === 'CANCELLED' ? { reservationExpiresAt: null } : {}), updatedAt: nowIso });
    transaction.create(db.collection('order_events').doc(`${orderId}_status_${Date.now()}`), { orderId, actorId: uid, actorRole: 'SHOPKEEPER', customerId: order.customerId, storeOwnerId: uid, storeId: actor.storeId, eventType: 'STATUS_UPDATED', fromStatus: order.status, toStatus: nextStatus, note: `Order moved to ${String(nextStatus).replace(/_/g, ' ')}`, createdAt: nowIso });
    addNotice(transaction, `${orderId}_status_${Date.now()}`, String(order.customerId), uid, orderId, actor.storeId, `Order ${String(order.orderNumber)}: ${String(nextStatus).replace(/_/g, ' ')}`, `${String(order.shopName || 'The store')} updated your order status.`, 'ORDER_STATUS', nowIso);
    return { status: nextStatus };
  });
});

export const markCustomerUpiSent = onCall({ region: REGION }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to update payment status.');
  const orderId = requiredId(request.data?.orderId, 'Order'); const uid = request.auth.uid;
  const reference = typeof request.data?.reference === 'string' ? request.data.reference.trim().slice(0, 80) : '';
  const orderRef = db.collection('orders').doc(orderId); const paymentRef = db.collection('payments').doc(orderId); const userRef = db.collection('users').doc(uid); const nowIso = new Date().toISOString();
  return db.runTransaction(async (transaction) => {
    const [userSnap, orderSnap, paymentSnap] = await Promise.all([transaction.get(userRef), transaction.get(orderRef), transaction.get(paymentRef)]);
    if (!orderSnap.exists || !paymentSnap.exists) throw new HttpsError('not-found', 'Order payment record not found.'); const profile = userSnap.data(); const order = orderSnap.data()!; const payment = paymentSnap.data()!;
    if (profile?.role !== 'CUSTOMER' || order.customerId !== uid || order.paymentMethod !== 'UPI') throw new HttpsError('permission-denied', 'Only this order customer can report a UPI payment.');
    if (!UPI_PAYMENT_STATUSES.includes(String(order.status))) throw new HttpsError('failed-precondition', 'You can report UPI only after accepting the store receipt and final total.');
    if (payment.paymentStatus === 'PENDING_VERIFICATION' && order.paymentStatus === 'PENDING_VERIFICATION') return { paymentStatus: 'PENDING_VERIFICATION', alreadyMarked: true };
    if (payment.paymentStatus !== 'UNPAID' || order.paymentStatus !== 'UNPAID') throw new HttpsError('failed-precondition', 'This payment is not awaiting a customer UPI report.');
    transaction.update(paymentRef, { paymentStatus: 'PENDING_VERIFICATION', gatewayReference: reference, customerMarkedSentAt: nowIso, updatedAt: nowIso });
    transaction.update(orderRef, { paymentStatus: 'PENDING_VERIFICATION', updatedAt: nowIso });
    transaction.create(db.collection('order_events').doc(`${orderId}_upi_reported`), { orderId, actorId: uid, actorRole: 'CUSTOMER', customerId: uid, storeId: order.storeId, storeOwnerId: order.storeOwnerId, eventType: 'PAYMENT_STATUS_CHANGED', note: 'Customer reported UPI sent; awaiting shopkeeper verification.', createdAt: nowIso });
    addNotice(transaction, `${orderId}_upi_reported`, String(order.storeOwnerId), uid, orderId, String(order.storeId), `Verify UPI for ${String(order.orderNumber)}`, `${String(profile.displayName || 'Customer')} reported UPI sent. Verify receipt before marking paid.`, 'PAYMENT', nowIso);
    return { paymentStatus: 'PENDING_VERIFICATION' };
  });
});

export const expireCustomerReservations = onSchedule({ schedule: 'every 5 minutes', region: REGION }, async () => {
  const now = Timestamp.now(); const expired = await db.collection('orders').where('reservationExpiresAt', '<=', now).limit(100).get();
  for (const candidate of expired.docs) {
    await expireReservationOrder(db, candidate.id, now);
  }
});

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

    const productEntries = Array.from(quantities, ([productId, quantity]) => {
        const ref = db.collection('products').doc(productId);
        return { productId, ref, quantity, reservationRef: reservationRef(db, orderId, productId) };
    });
    const [products, reservations] = await Promise.all([
      Promise.all(productEntries.map(({ ref }) => transaction.get(ref))),
      Promise.all(productEntries.map(({ reservationRef }) => transaction.get(reservationRef))),
    ]);
    const updates: Array<{ ref: FirebaseFirestore.DocumentReference; stockQuantity: number; reservedQuantity: number }> = [];
    for (let index = 0; index < productEntries.length; index += 1) {
      const { productId, quantity } = productEntries[index];
      const snapshot = products[index];
      const reservation = reservations[index];
      const { ref } = productEntries[index];
      if (!snapshot.exists) throw new HttpsError('failed-precondition', 'An order product is missing. Refresh inventory.');
      const product = snapshot.data()!;
      const stock = Number(product.stockQuantity);
      const reserved = Number(product.reservedQuantity || 0);
      if (product.ownerId !== uid || product.storeId !== storeId) {
        throw new HttpsError('permission-denied', 'An order product no longer belongs to this store.');
      }
      const reservationQuantity = reservation.exists && reservation.data()?.status === 'ACTIVE'
        ? Number(reservation.data()?.quantity)
        : 0;
      if (!Number.isFinite(stock) || !Number.isFinite(reserved) || stock < 0 || reserved < 0 ||
          (reservationQuantity > 0 ? reservationQuantity !== quantity || reserved < reservationQuantity : quantity > stock - reserved)) {
        throw new HttpsError('failed-precondition', `Insufficient available stock for ${String(product.name || 'an item')}.`);
      }
      updates.push({ ref, stockQuantity: Math.max(0, Number((stock - quantity).toPrecision(12))), reservedQuantity: Math.max(0, Number((reserved - reservationQuantity).toPrecision(12))) });
    }

    transaction.update(orderRef, { status: 'COMPLETED', reservationExpiresAt: null, updatedAt: nowIso });
    for (const update of updates) transaction.update(update.ref, { stockQuantity: update.stockQuantity, reservedQuantity: update.reservedQuantity, updatedAt: nowIso });
    reservations.forEach((reservation) => {
      if (reservation.exists && reservation.data()?.status === 'ACTIVE') transaction.update(reservation.ref, { status: 'CONSUMED', consumedAt: nowIso, updatedAt: nowIso });
    });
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
    if (!canVerifyOrderPayment(order)) {
      throw new HttpsError('failed-precondition', order.paymentMethod === 'UDHAAR'
        ? 'Udhaar is store credit and cannot be marked as collected in the order payment flow.'
        : 'Payment can be verified only after the customer accepts the receipt and the payment is collected.');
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
