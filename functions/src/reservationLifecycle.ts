import { Timestamp, type Firestore, type Transaction } from 'firebase-admin/firestore';

export function reservationRef(db: Firestore, orderId: string, productId: string) {
  return db.collection('inventory_reservations').doc(`${orderId}_${productId}`);
}

export async function releaseOrderReservations(
  db: Firestore,
  transaction: Transaction,
  orderId: string,
  order: FirebaseFirestore.DocumentData,
  nowIso: string
) {
  const items = Array.isArray(order.items) ? order.items as Array<{ productId?: unknown }> : [];
  const productIds = [...new Set(items.map((item) => String(item.productId || '')).filter(Boolean))];
  const refs = productIds.map((productId) => reservationRef(db, orderId, productId));
  const snapshots = await Promise.all(refs.map((ref) => transaction.get(ref)));
  const active = snapshots.flatMap((snapshot) => snapshot.exists && snapshot.data()?.status === 'ACTIVE'
    ? [{ ref: snapshot.ref, data: snapshot.data()! }]
    : []);
  const productSnapshots = await Promise.all(active.map(({ data }) => transaction.get(db.collection('products').doc(String(data.productId)))));
  active.forEach(({ ref, data }, index) => {
    const product = productSnapshots[index];
    if (product.exists) {
      transaction.update(product.ref, {
        reservedQuantity: Math.max(0, Number(product.data()!.reservedQuantity || 0) - Number(data.quantity || 0)),
        updatedAt: nowIso,
      });
    }
    transaction.update(ref, { status: 'RELEASED', updatedAt: nowIso, releasedAt: nowIso });
  });
  return active;
}

/** Called by the scheduled sweep and exported for deterministic emulator tests. */
export async function expireReservationOrder(db: Firestore, orderId: string, now = Timestamp.now()): Promise<boolean> {
  const orderRef = db.collection('orders').doc(orderId);
  const nowIso = now.toDate().toISOString();
  return db.runTransaction(async (transaction) => {
    const orderSnapshot = await transaction.get(orderRef);
    if (!orderSnapshot.exists) return false;
    const order = orderSnapshot.data()!;
    if (!['PENDING_STORE_REVIEW', 'PROPOSAL_SENT', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(String(order.status)) ||
      !(order.reservationExpiresAt instanceof Timestamp) || order.reservationExpiresAt.toMillis() > now.toMillis()) return false;

    await releaseOrderReservations(db, transaction, orderId, order, nowIso);
    transaction.update(orderRef, { status: 'CANCELLED', reservationExpiresAt: null, cancellationReason: 'RESERVATION_EXPIRED', updatedAt: nowIso });
    transaction.create(db.collection('order_events').doc(`${orderId}_reservation_expired`), {
      orderId, actorId: 'system', actorRole: 'SYSTEM', customerId: order.customerId, storeOwnerId: order.storeOwnerId,
      storeId: order.storeId, eventType: 'RESERVATION_EXPIRED', fromStatus: order.status, toStatus: 'CANCELLED',
      note: 'Order cancelled because its stock reservation expired before confirmation.', createdAt: nowIso,
    });
    transaction.create(db.collection('notifications').doc(`${orderId}_reservation_expired`), {
      recipientId: String(order.customerId), senderId: 'system', orderId, storeId: String(order.storeId),
      title: `Order ${String(order.orderNumber)} expired`,
      body: 'The order was cancelled because its stock hold expired. You can place it again.',
      type: 'ORDER_STATUS', read: false, createdAt: nowIso,
    });
    return true;
  });
}
