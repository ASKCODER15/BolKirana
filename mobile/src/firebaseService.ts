import {
  collection,
  doc,
  getDoc,
  addDoc,
  updateDoc,
  writeBatch,
  query,
  where,
  orderBy,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { getMobileFirestore, getMobileAuth, getMobileFunctions } from './firebaseClient';
import { httpsCallable } from 'firebase/functions';
import { File, Paths } from 'expo-file-system';
import { splitVoiceOrderSegments, extractVoiceQuantity, getMultilingualProductTerms } from './voiceLanguage';
import type { MobileAuthProfile } from './firebaseAuth';
import type { FulfillmentType, Order, Product, Shop, UdhaarBalance } from './api';

export function makeMobileCheckoutKey(prefix: string, fingerprint = ''): string {
  const file = new File(Paths.document, 'bolkirana-checkout-keys.json');
  let keys: Record<string, string> = {};
  try { if (file.exists) keys = JSON.parse(file.textSync()) as Record<string, string>; } catch { keys = {}; }
  const storageKey = `${prefix}:${fingerprint}`;
  if (!keys[storageKey]) {
    keys[storageKey] = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    try { if (!file.exists) file.create({ intermediates: true, overwrite: true }); file.write(JSON.stringify(keys)); } catch { /* Emulator/web runtime may not support document storage. */ }
  }
  return keys[storageKey];
}

export function rotateMobileCheckoutKey(prefix: string, fingerprint = ''): string {
  const file = new File(Paths.document, 'bolkirana-checkout-keys.json');
  let keys: Record<string, string> = {};
  try { if (file.exists) keys = JSON.parse(file.textSync()) as Record<string, string>; } catch { keys = {}; }
  delete keys[`${prefix}:${fingerprint}`];
  try { if (!file.exists) file.create({ intermediates: true, overwrite: true }); file.write(JSON.stringify(keys)); } catch { /* Best-effort persistence; checkout still uses in-memory fallback. */ }
  return makeMobileCheckoutKey(prefix, fingerprint);
}

export type MobilePaymentMethod = 'CASH_ON_DELIVERY' | 'PAY_AT_PICKUP' | 'UPI' | 'UDHAAR';
export type MobilePaymentStatus = 'UNPAID' | 'PENDING_VERIFICATION' | 'VERIFIED_PAID' | 'REFUNDED';
export type MobileCustomerReply =
  | 'CONFIRM_ORDER'
  | 'ACCEPT_PROPOSED_CHANGES'
  | 'REQUEST_CHANGES'
  | 'CANCEL_ORDER';

export interface MobileReceipt {
  id: string;
  orderId: string;
  orderNumber: string;
  revision: number;
  shopName: string;
  customerName: string;
  items: Order['items'];
  subtotalPaise: number;
  deliveryChargePaise: number;
  finalAmountPaise: number;
  paymentMethod: MobilePaymentMethod;
  status: string;
  note: string;
  createdAt: string;
}

export interface MobilePaymentRecord {
  id: string;
  orderId: string;
  customerId: string;
  storeId: string;
  storeOwnerId: string;
  paymentMethod: MobilePaymentMethod;
  expectedAmountPaise: number;
  paymentStatus: MobilePaymentStatus;
  upiId: string;
  gatewayReference: string;
  customerMarkedSentAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export interface MobileOrderEvent {
  id: string;
  orderId: string;
  eventType: string;
  actorRole: string;
  note: string;
  createdAt: string;
}

export interface MobileNotification {
  id: string;
  recipientId: string;
  orderId: string;
  title: string;
  body: string;
  type: string;
  read: boolean;
  createdAt: string;
}

export interface MobileFirebaseOrder extends Order {
  customer_id: string;
  store_owner_id: string;
  delivery_charge_paise: number;
  proposal_note: string;
  rejection_reason: string;
  revision_count: number;
}

/**
 * Shared deterministic 7-language + Hinglish product matcher against live Firestore products.
 * Includes cross-language synonym deduplication (e.g. sugar + chini -> single product entry).
 */
export function matchMobileVoiceTranscript(
  transcript: string,
  products: Product[]
): {
  matchedItems: Array<{
    productId: string;
    productName: string;
    localName: string;
    unit: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  unmatchedItems: string[];
  semanticNotes: string[];
} {
  const segments = splitVoiceOrderSegments(transcript);
  const byProductId = new Map<string, { prod: Product; qty: number; matchedTerm: string }>();
  const unmatchedItems: string[] = [];
  const semanticNotes: string[] = [];

  for (const segment of segments) {
    const lower = segment.toLocaleLowerCase();
    let best: { prod: Product; term: string; available: number } | null = null;

    for (const prod of products) {
      const available = Math.max(0, prod.stock_quantity - prod.reserved_quantity);
      if (!prod.is_available || available <= 0) continue;
      const term = getMultilingualProductTerms([prod.name, prod.local_name, prod.aliases || ''])
        .find((candidate) => lower.includes(candidate.toLocaleLowerCase()));
      if (term && (!best || term.length > best.term.length)) {
        best = { prod, term, available };
      }
    }

    if (!best) {
      if (segment.length > 1) unmatchedItems.push(segment);
      continue;
    }

    const quantity = extractVoiceQuantity(segment);
    const existing = byProductId.get(best.prod.id);
    if (existing) {
      const explicitlyAdditional =
        /\b(?:add|extra|more|additional|aur add|aur chahiye|और जोड़|ज्यादा)\b/iu.test(segment);
      const sameTerm = existing.matchedTerm === best.term;
      const proposed = explicitlyAdditional || sameTerm
        ? existing.qty + quantity
        : Math.max(existing.qty, quantity);
      existing.qty = Math.min(best.available, Number(proposed.toFixed(2)));
      if (!sameTerm) semanticNotes.push(`Combined translated mentions for ${best.prod.name} without double-counting.`);
      if (best.term.length > existing.matchedTerm.length) existing.matchedTerm = best.term;
    } else {
      byProductId.set(best.prod.id, {
        prod: best.prod,
        qty: Math.min(best.available, quantity),
        matchedTerm: best.term,
      });
    }
  }

  return {
    matchedItems: Array.from(byProductId.values()).map(({ prod, qty }) => ({
      productId: prod.id,
      productName: prod.name,
      localName: prod.local_name,
      unit: prod.unit,
      quantity: qty,
      unitPricePaise: prod.price_paise,
      lineTotalPaise: Math.round(qty * prod.price_paise),
    })),
    unmatchedItems,
    semanticNotes,
  };
}

export async function checkMobileFirebaseConnection(
  uid: string
): Promise<{ connected: true; projectId: string; checkedAt: string }> {
  const auth = getMobileAuth();
  if (!auth?.currentUser || auth.currentUser.uid !== uid) {
    throw new Error('Your BolKirana session is not active. Sign in again and retry.');
  }
  const db = getMobileFirestore();
  if (!db) throw new Error('Firebase is not configured in this app build.');
  const profile = await getDoc(doc(db, 'users', uid));
  if (!profile.exists()) {
    throw new Error('Firebase responded, but your customer/shopkeeper profile could not be read.');
  }
  return {
    connected: true,
    projectId: 'bolkirana-market-2026',
    checkedAt: new Date().toISOString(),
  };
}

function makeOrderNumber(): string {
  const num = Math.floor(1000 + Math.random() * 8999);
  const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `BK-${num}-${tag}`;
}

function mapStore(id: string, d: Record<string, unknown>): Shop & { owner_id: string; upi_id: string } {
  return {
    id,
    owner_id: String(d.ownerId || ''),
    upi_id: String(d.upiId || ''),
    name: String(d.name || 'Kirana Store'),
    owner_name: String(d.ownerName || 'Proprietor'),
    description: String(d.description || ''),
    address: String(d.address || ''),
    phone: String(d.phone || ''),
    distance_text: String(d.distanceText || '180 m'),
    prep_time_minutes: Number(d.prepTimeMinutes || 15),
    pickup_enabled: d.pickupEnabled === false ? 0 : 1,
    delivery_enabled: d.deliveryEnabled === false ? 0 : 1,
  };
}

function mapProduct(id: string, d: Record<string, unknown>): Product {
  const stock = Number(d.stockQuantity || 0);
  const reserved = Number(d.reservedQuantity || 0);
  const threshold = Number(d.lowStockThreshold || 5);
  const available = Math.max(0, stock - reserved);
  return {
    id,
    shop_id: String(d.storeId || ''),
    name: String(d.name || ''),
    local_name: String(d.localName || ''),
    aliases: String(d.description || ''),
    category: String(d.category || 'Staples'),
    unit: String(d.unit || 'kg'),
    price_paise: Math.round(Number(d.pricePaise || 0)),
    stock_quantity: stock,
    reserved_quantity: reserved,
    available_quantity: available,
    low_stock_threshold: threshold,
    is_available: d.isAvailable === false ? 0 : 1,
    is_low_stock: available <= threshold,
  };
}

function mapOrder(id: string, d: Record<string, unknown>): MobileFirebaseOrder {
  const rawItems = Array.isArray(d.items) ? (d.items as Array<Record<string, unknown>>) : [];
  return {
    id,
    order_number: String(d.orderNumber || id),
    shop_id: String(d.storeId || ''),
    shop_name: String(d.shopName || ''),
    customer_id: String(d.customerId || ''),
    store_owner_id: String(d.storeOwnerId || ''),
    customer_name: String(d.customerName || ''),
    customer_phone: String(d.customerPhone || ''),
    delivery_address: String(d.deliveryAddress || ''),
    status: String(d.status || 'PENDING_STORE_REVIEW'),
    fulfillment_type: d.fulfillmentType === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
    payment_method: String(d.paymentMethod || 'CASH_ON_DELIVERY'),
    payment_status: String(d.paymentStatus || 'UNPAID'),
    customer_note: String(d.customerNote || ''),
    proposal_note: String(d.proposalNote || ''),
    rejection_reason: String(d.rejectionReason || ''),
    revision_count: Number(d.revisionCount || 0),
    source: 'MOBILE',
    subtotal_paise: Number(d.subtotalPaise || 0),
    delivery_charge_paise: Number(d.deliveryChargePaise || 0),
    total_paise: Number(d.totalPaise || 0),
    created_at: String(d.createdAt || ''),
    items: rawItems.map((it, idx) => ({
      id: idx + 1,
      product_id: String(it.productId || ''),
      product_name_snapshot: String(it.productNameSnapshot || ''),
      unit_snapshot: String(it.unitSnapshot || ''),
      quantity: Number(it.quantity || 0),
      unit_price_paise_snapshot: Number(it.unitPricePaiseSnapshot || 0),
      line_total_paise: Number(it.lineTotalPaise || 0),
    })),
  };
}

// ==================== REAL-TIME READ SUBSCRIPTIONS (STAGE 3) ====================
export function subscribeMobileStores(
  cb: (stores: Array<Shop & { owner_id: string; upi_id: string }>) => void
): Unsubscribe {
  const db = getMobileFirestore();
  if (!db) return () => {};
  return onSnapshot(
    collection(db, 'stores'),
    (snap) => cb(snap.docs.map((d) => mapStore(d.id, d.data()))),
    () => {}
  );
}

export function subscribeMobileProducts(storeId: string, cb: (products: Product[]) => void): Unsubscribe {
  const db = getMobileFirestore();
  if (!db || !storeId) {
    cb([]);
    return () => {};
  }
  const q = query(collection(db, 'products'), where('storeId', '==', storeId), orderBy('name', 'asc'));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapProduct(d.id, d.data()))),
    () => {}
  );
}

export function subscribeMobileOrders(
  user: MobileAuthProfile,
  cb: (orders: MobileFirebaseOrder[]) => void
): Unsubscribe {
  const db = getMobileFirestore();
  if (!db) return () => {};
  const q =
    user.role === 'SHOPKEEPER'
      ? query(collection(db, 'orders'), where('storeOwnerId', '==', user.uid), orderBy('createdAt', 'desc'))
      : query(collection(db, 'orders'), where('customerId', '==', user.uid), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => mapOrder(d.id, d.data()))),
    () => {}
  );
}

export function subscribeMobileNotifications(
  uid: string,
  cb: (items: MobileNotification[]) => void
): Unsubscribe {
  const db = getMobileFirestore();
  if (!db || !uid) return () => {};
  const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MobileNotification, 'id'>) }))),
    () => {}
  );
}

export function subscribeMobileOrderAudit(
  orderId: string,
  cb: (bundle: {
    receipts: MobileReceipt[];
    payment: MobilePaymentRecord | null;
    events: MobileOrderEvent[];
  }) => void
): Unsubscribe {
  const db = getMobileFirestore();
  if (!db || !orderId) return () => {};
  let receipts: MobileReceipt[] = [];
  let payment: MobilePaymentRecord | null = null;
  let events: MobileOrderEvent[] = [];
  const emit = () => cb({ receipts, payment, events });
  const onErr = () => {};

  const u1 = onSnapshot(
    query(collection(db, 'receipts'), where('orderId', '==', orderId), orderBy('createdAt', 'desc')),
    (s) => {
      receipts = s.docs.map((d) => {
        const data = d.data();
        const rawItems = Array.isArray(data.items) ? (data.items as Array<Record<string, unknown>>) : [];
        return {
          id: d.id,
          orderId: String(data.orderId || ''),
          orderNumber: String(data.orderNumber || ''),
          revision: Number(data.revision || 1),
          shopName: String(data.shopName || ''),
          customerName: String(data.customerName || ''),
          subtotalPaise: Number(data.subtotalPaise || 0),
          deliveryChargePaise: Number(data.deliveryChargePaise || 0),
          finalAmountPaise: Number(data.finalAmountPaise || 0),
          paymentMethod: String(data.paymentMethod || 'CASH_ON_DELIVERY') as MobilePaymentMethod,
          status: String(data.status || ''),
          note: String(data.note || ''),
          createdAt: String(data.createdAt || ''),
          items: rawItems.map((it, idx) => ({
            id: idx + 1,
            product_id: String(it.productId || ''),
            product_name_snapshot: String(it.productNameSnapshot || ''),
            unit_snapshot: String(it.unitSnapshot || ''),
            quantity: Number(it.quantity || 0),
            unit_price_paise_snapshot: Number(it.unitPricePaiseSnapshot || 0),
            line_total_paise: Number(it.lineTotalPaise || 0),
          })),
        };
      });
      emit();
    },
    onErr
  );

  const u2 = onSnapshot(
    doc(db, 'payments', orderId),
    (s) => {
      payment = s.exists() ? ({ id: s.id, ...(s.data() as Omit<MobilePaymentRecord, 'id'>) }) : null;
      emit();
    },
    onErr
  );

  const u3 = onSnapshot(
    query(collection(db, 'order_events'), where('orderId', '==', orderId), orderBy('createdAt', 'asc')),
    (s) => {
      events = s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MobileOrderEvent, 'id'>) }));
      emit();
    },
    onErr
  );

  return () => {
    u1();
    u2();
    u3();
  };
}

export function subscribeMobileUdhaar(
  user: MobileAuthProfile,
  cb: (balances: UdhaarBalance[], customerTotalPaise: number) => void
): Unsubscribe {
  const db = getMobileFirestore();
  if (!db) return () => {};
  const q =
    user.role === 'SHOPKEEPER'
      ? query(collection(db, 'udhaar_ledger'), where('storeOwnerId', '==', user.uid))
      : query(collection(db, 'udhaar_ledger'), where('customerId', '==', user.uid));
  return onSnapshot(
    q,
    (snap) => {
      const map = new Map<string, UdhaarBalance>();
      let custNet = 0;
      for (const d of snap.docs) {
        const data = d.data();
        const cid = String(data.customerId || '');
        const cname = String(data.customerName || 'Customer');
        const amt = Math.round(Number(data.amountPaise || 0));
        const isCharge = data.entryType === 'CHARGE';
        if (cid === user.uid) custNet += isCharge ? amt : -amt;
        const cur = map.get(cid) ?? {
          customer_id: cid,
          customer_name: cname,
          balance_paise: 0,
          total_charged_paise: 0,
          total_paid_paise: 0,
        };
        if (isCharge) {
          cur.total_charged_paise += amt;
          cur.balance_paise += amt;
        } else {
          cur.total_paid_paise += amt;
          cur.balance_paise -= amt;
        }
        map.set(cid, cur);
      }
      cb(Array.from(map.values()), Math.max(0, custNet));
    },
    () => {}
  );
}

// ==================== ATOMIC ORDER, RECEIPT, REPLY & PAYMENT WRITES (STAGES 4–6) ====================
export async function createMobileFirebaseOrder(
  user: MobileAuthProfile,
  store: Shop & { owner_id: string; upi_id: string },
  params: { items: Array<{ productId: string; quantity: number }>; fulfillmentType: FulfillmentType; paymentMethod: MobilePaymentMethod; deliveryAddress: string; customerNote: string; idempotencyKey: string }
): Promise<MobileFirebaseOrder> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  if (!params.items.length) throw new Error('Basket is empty');
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  const result = await httpsCallable(functions, 'createCustomerCheckout')({
    storeId: store.id, items: params.items, fulfillmentType: params.fulfillmentType,
    paymentMethod: params.paymentMethod, deliveryAddress: params.deliveryAddress,
    customerNote: params.customerNote, idempotencyKey: params.idempotencyKey,
  });
  const { orderId } = result.data as { orderId: string };
  const savedOrder = await getDoc(doc(db, 'orders', orderId));
  if (!savedOrder.exists()) throw new Error('Order accepted, but details could not be loaded. Refresh your order list before retrying.');
  return mapOrder(savedOrder.id, savedOrder.data());
}
export async function shopkeeperProposeMobileOrder(user: MobileAuthProfile, order: MobileFirebaseOrder, params: { mode: 'ACCEPT_AS_REQUESTED' | 'REVISE'; items: Order['items']; deliveryChargePaise: number; note: string }): Promise<void> {
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  await httpsCallable(functions, 'proposeShopkeeperOrder')({ orderId: order.id, mode: params.mode, items: params.items.map((item) => ({ productId: item.product_id, quantity: item.quantity })), deliveryChargePaise: params.deliveryChargePaise, note: params.note });
}
export async function shopkeeperRejectMobileOrder(user: MobileAuthProfile, order: MobileFirebaseOrder, reason: string): Promise<void> {
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  await httpsCallable(functions, 'rejectShopkeeperOrder')({ orderId: order.id, reason });
}
export async function customerReplyMobileReceipt(user: MobileAuthProfile, order: MobileFirebaseOrder, responseType: MobileCustomerReply, note = ''): Promise<void> {
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  await httpsCallable(functions, 'transitionCustomerOrder')({ orderId: order.id, responseType, note });
}
export async function shopkeeperAdvanceMobileFulfillment(user: MobileAuthProfile, order: MobileFirebaseOrder, nextStatus: string): Promise<void> {
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  const callable = nextStatus === 'COMPLETED' ? 'completeShopkeeperOrder' : 'advanceShopkeeperOrder';
  await httpsCallable(functions, callable)({ orderId: order.id, fromStatus: order.status, status: nextStatus });
}
export async function customerMarkMobileUpiSent(user: MobileAuthProfile, order: MobileFirebaseOrder, reference: string): Promise<void> {
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  await httpsCallable(functions, 'markCustomerUpiSent')({ orderId: order.id, reference });
}
export async function shopkeeperVerifyMobilePayment(
  user: MobileAuthProfile,
  order: MobileFirebaseOrder,
  reference = ''
): Promise<void> {
  if (user.role !== 'SHOPKEEPER') throw new Error('Only a shopkeeper can verify a payment.');
  const functions = getMobileFunctions();
  if (!functions) throw new Error('Firebase Functions is not initialized.');
  await httpsCallable(functions, 'verifyShopkeeperPayment')({ orderId: order.id, reference });
}

export async function addMobileFirebaseProduct(
  user: MobileAuthProfile,
  params: { name: string; localName: string; category: string; unit: string; priceInr: number; stockQuantity: number }
): Promise<void> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  const nowIso = new Date().toISOString();
  await addDoc(collection(db, 'products'), {
    ownerId: user.uid,
    storeId: user.storeId,
    name: params.name.trim(),
    localName: params.localName.trim(),
    category: params.category.trim() || 'Staples',
    unit: params.unit.trim() || 'kg',
    description: `${params.name} ${params.localName}`.toLowerCase(),
    pricePaise: Math.max(100, Math.round(params.priceInr * 100)),
    stockQuantity: Math.max(0, Number(params.stockQuantity) || 0),
    reservedQuantity: 0,
    lowStockThreshold: 5,
    isAvailable: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export async function updateMobileFirebaseProduct(
  productId: string,
  patch: { pricePaise?: number; stockQuantity?: number; isAvailable?: boolean }
): Promise<void> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  await updateDoc(doc(db, 'products', productId), {
    ...(patch.pricePaise !== undefined ? { pricePaise: Math.max(100, Math.round(patch.pricePaise)) } : {}),
    ...(patch.stockQuantity !== undefined ? { stockQuantity: Math.max(0, patch.stockQuantity) } : {}),
    ...(patch.isAvailable !== undefined ? { isAvailable: patch.isAvailable } : {}),
    updatedAt: new Date().toISOString(),
  });
}

export async function updateMobileStoreProfile(
  storeId: string,
  patch: { phone?: string; address?: string; upiId?: string }
): Promise<void> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  await updateDoc(doc(db, 'stores', storeId), {
    ...(patch.phone !== undefined ? { phone: patch.phone.trim() } : {}),
    ...(patch.address !== undefined ? { address: patch.address.trim() } : {}),
    ...(patch.upiId !== undefined ? { upiId: patch.upiId.trim() } : {}),
    updatedAt: new Date().toISOString(),
  });
}

export async function markMobileNotificationRead(notifId: string): Promise<void> {
  const db = getMobileFirestore();
  if (!db) return;
  await updateDoc(doc(db, 'notifications', notifId), {
    read: true,
    readAt: new Date().toISOString(),
  });
}

export async function updateMobileUserProfile(
  uid: string,
  patch: { displayName?: string; deliveryAddress?: string; preferredLanguage?: string }
): Promise<void> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  await updateDoc(doc(db, 'users', uid), {
    ...(patch.displayName !== undefined ? { displayName: patch.displayName.trim() } : {}),
    ...(patch.deliveryAddress !== undefined ? { deliveryAddress: patch.deliveryAddress.trim() } : {}),
    ...(patch.preferredLanguage !== undefined ? { preferredLanguage: patch.preferredLanguage } : {}),
    updatedAt: new Date().toISOString(),
  });
}

export async function recordMobileUdhaarEntry(
  user: MobileAuthProfile,
  params: {
    customerId: string;
    customerName: string;
    entryType: 'CHARGE' | 'PAYMENT';
    amountPaise: number;
    note: string;
  }
): Promise<void> {
  const db = getMobileFirestore();
  if (!db) throw new Error('Firestore not initialized');
  await addDoc(collection(db, 'udhaar_ledger'), {
    storeId: user.storeId || '',
    storeOwnerId: user.uid,
    customerId: params.customerId,
    customerName: params.customerName.trim(),
    entryType: params.entryType,
    amountPaise: Math.max(100, Math.round(params.amountPaise)),
    note: params.note.trim().slice(0, 200),
    createdAt: new Date().toISOString(),
  });
}
