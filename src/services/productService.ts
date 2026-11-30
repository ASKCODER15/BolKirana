import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  addDoc,
  runTransaction,
  writeBatch,
  query,
  where,
  orderBy,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseAuth, getFirebaseDb, getFirebaseFunctions, isFirebaseConfigured } from './firebaseClient';
import { splitVoiceOrderSegments, extractVoiceQuantity, getMultilingualProductTerms } from '../voiceLanguage';
import {
  describeGoogleAuthError,
  isRoleMismatch,
  roleMismatchMessage,
  validateGoogleProfileCompletion,
  type AccountRole,
  type GoogleProfileCompletionParams,
  type GoogleProfileDraft,
} from './googleAuthProfile';

export type { AccountRole, GoogleProfileCompletionParams, GoogleProfileDraft } from './googleAuthProfile';
export type GoogleSignInResult =
  | { kind: 'profile'; user: ProductUser; store: LiveStore | null }
  | { kind: 'profile_setup'; draft: GoogleProfileDraft };

export interface GoogleProfileRecordParams {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: AccountRole;
  photoURL?: string;
  deliveryAddress?: string;
  storeName?: string;
  storeAddress?: string;
  upiId?: string;
}
export type FulfillmentMode = 'PICKUP' | 'DELIVERY';
export type PaymentMethodCode = 'CASH_ON_DELIVERY' | 'PAY_AT_PICKUP' | 'UPI' | 'UDHAAR';
export type PaymentStatusCode = 'UNPAID' | 'PENDING_VERIFICATION' | 'VERIFIED_PAID' | 'REFUNDED';
export type CustomerReplyType =
  | 'CONFIRM_ORDER'
  | 'ACCEPT_PROPOSED_CHANGES'
  | 'REQUEST_CHANGES'
  | 'CANCEL_ORDER';

export type LiveOrderStatus =
  | 'PENDING_STORE_REVIEW'
  | 'AWAITING_CUSTOMER_CONFIRMATION'
  | 'PROPOSAL_SENT'
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export interface ProductUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  phone: string;
  role: AccountRole;
  storeId: string;
  deliveryAddress: string;
  preferredLanguage: string;
}

export interface LiveStore {
  id: string;
  ownerId: string;
  name: string;
  ownerName: string;
  description: string;
  address: string;
  phone: string;
  upiId: string;
  distanceText: string;
  prepTimeMinutes: number;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  active: boolean;
}

export interface LiveProduct {
  id: string;
  storeId: string;
  ownerId: string;
  name: string;
  localName: string;
  aliases: string;
  category: string;
  unit: string;
  pricePaise: number;
  stockQuantity: number;
  reservedQuantity: number;
  lowStockThreshold: number;
  isAvailable: boolean;
}

export interface LiveOrderItem {
  productId: string;
  productNameSnapshot: string;
  unitSnapshot: string;
  quantity: number;
  unitPricePaiseSnapshot: number;
  lineTotalPaise: number;
}

export interface LiveReceipt {
  id: string;
  orderId: string;
  orderNumber: string;
  revision: number;
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  customerName: string;
  items: LiveOrderItem[];
  subtotalPaise: number;
  deliveryChargePaise: number;
  finalAmountPaise: number;
  paymentMethod: PaymentMethodCode;
  status: LiveOrderStatus;
  note: string;
  createdAt: string;
}

export interface LivePayment {
  id: string;
  orderId: string;
  customerId: string;
  storeId: string;
  storeOwnerId: string;
  paymentMethod: PaymentMethodCode;
  expectedAmountPaise: number;
  paymentStatus: PaymentStatusCode;
  upiId: string;
  gatewayReference: string;
  customerMarkedSentAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  refundStatus: string;
  updatedAt: string;
}

export interface LiveOrderEvent {
  id: string;
  orderId: string;
  eventType: string;
  actorId: string;
  actorRole: string;
  note: string;
  createdAt: string;
}

export interface LiveCustomerResponse {
  id: string;
  orderId: string;
  receiptId: string;
  customerId: string;
  responseType: CustomerReplyType;
  note: string;
  createdAt: string;
}

export interface LiveOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  storeId: string;
  storeOwnerId: string;
  shopName: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  fulfillmentType: FulfillmentMode;
  status: LiveOrderStatus;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
  items: LiveOrderItem[];
  subtotalPaise: number;
  deliveryChargePaise: number;
  totalPaise: number;
  customerNote: string;
  proposalNote: string;
  rejectionReason: string;
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  latestReceipt?: LiveReceipt | null;
  receipts?: LiveReceipt[];
  payment?: LivePayment | null;
  events?: LiveOrderEvent[];
  responses?: LiveCustomerResponse[];
}

export interface LiveNotification {
  id: string;
  recipientId: string;
  orderId: string;
  title: string;
  body: string;
  type: string;
  read: boolean;
  createdAt: string;
}

export interface LiveUdhaarEntry {
  id: string;
  storeId: string;
  storeOwnerId: string;
  customerId: string;
  customerName: string;
  entryType: 'CHARGE' | 'PAYMENT';
  amountPaise: number;
  relatedOrderId: string;
  note: string;
  createdAt: string;
}

export const STARTER_CATALOGUE = [
  { name: 'Chakki Fresh Atta', localName: 'गेहूँ आटा', aliases: 'atta,aata,flour,wheat,godhumai', category: 'Staples', unit: 'kg', pricePaise: 4900, stockQuantity: 40 },
  { name: 'Basmati Rice', localName: 'बासमती चावल', aliases: 'rice,chawal,tandul,arisi,biyyam,akki,ari', category: 'Staples', unit: 'kg', pricePaise: 9800, stockQuantity: 30 },
  { name: 'Refined Sugar', localName: 'चीनी / साखर', aliases: 'sugar,chini,sakhar,sarkkarai,chakkera,sakkare,panchasara', category: 'Staples', unit: 'kg', pricePaise: 4800, stockQuantity: 25 },
  { name: 'Fresh Toned Milk', localName: 'ताज़ा दूध', aliases: 'milk,doodh,dudh,paal,paalu,haalu', category: 'Dairy', unit: 'packet', pricePaise: 3400, stockQuantity: 30 },
  { name: 'Toor Dal', localName: 'तूर दाल', aliases: 'dal,daal,tur dal,toor dal,paruppu', category: 'Pulses', unit: 'kg', pricePaise: 16500, stockQuantity: 20 },
  { name: 'Haldi Turmeric Powder', localName: 'हल्दी मसाला', aliases: 'haldi,turmeric,manjal,pasupu', category: 'Spices', unit: 'packet', pricePaise: 6200, stockQuantity: 24 },
  { name: 'Assam Tea Powder', localName: 'चाय पत्ती', aliases: 'tea,chai,chaha,tea powder', category: 'Beverages', unit: 'packet', pricePaise: 15000, stockQuantity: 18 },
  { name: 'Sunflower Cooking Oil', localName: 'खाद्य तेल', aliases: 'oil,tel,ennai,cooking oil', category: 'Oils', unit: 'litre', pricePaise: 14500, stockQuantity: 22 },
];

const LOCAL_TOKEN_KEY = 'bolkirana_auth_token_v2';

export function getBackendModeLabel(): string {
  return isFirebaseConfigured
    ? 'Firebase Spark Cloud (Auth + Cloud Firestore)'
    : 'Local Express + SQLite Server';
}

function getLocalToken(): string {
  try {
    return window.localStorage.getItem(LOCAL_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function setLocalToken(token: string): void {
  try {
    if (token) window.localStorage.setItem(LOCAL_TOKEN_KEY, token);
    else window.localStorage.removeItem(LOCAL_TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function localApi<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const token = getLocalToken();
  const res = await fetch(path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
}

function makeOrderNumber(): string {
  const num = Math.floor(1000 + Math.random() * 8999);
  const tag = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `BK-${num}-${tag}`;
}

// Deterministic client-side multilingual grocery voice matcher (works offline & on Firebase Spark without Cloud Functions)
export function matchVoiceTranscriptToStoreProducts(
  transcript: string,
  products: LiveProduct[]
): {
  matched: Array<{ product: LiveProduct; quantity: number; lineTotalPaise: number }>;
  unmatchedSegments: string[];
} {
  const segments = splitVoiceOrderSegments(transcript);
  const byProductId = new Map<string, { product: LiveProduct; quantity: number; matchedTerm: string }>();
  const unmatchedSegments: string[] = [];

  for (const segment of segments) {
    const lower = segment.toLocaleLowerCase();
    let best: { product: LiveProduct; term: string; available: number } | null = null;

    for (const product of products) {
      const available = Math.max(0, product.stockQuantity - product.reservedQuantity);
      if (!product.isAvailable || available <= 0) continue;
      const terms = getMultilingualProductTerms([product.name, product.localName, product.aliases || '']);
      const term = terms.find((candidate) => {
        const normalized = candidate.toLocaleLowerCase();
        return lower.includes(normalized);
      });
      if (term && (!best || term.length > best.term.length)) {
        best = { product, term, available };
      }
    }

    if (!best) {
      if (segment.length > 1) unmatchedSegments.push(segment);
      continue;
    }

    const quantity = extractVoiceQuantity(segment);
    const existing = byProductId.get(best.product.id);
    if (existing) {
      const explicitlyAdditional =
        /\b(?:add|extra|more|additional|aur add|aur chahiye|और जोड़|ज्यादा)\b/iu.test(segment);
      const isSameTerm = existing.matchedTerm === best.term;
      const proposed = explicitlyAdditional || isSameTerm
        ? existing.quantity + quantity
        : Math.max(existing.quantity, quantity);
      existing.quantity = Math.min(best.available, Number(proposed.toFixed(2)));
      if (best.term.length > existing.matchedTerm.length) existing.matchedTerm = best.term;
    } else {
      byProductId.set(best.product.id, {
        product: best.product,
        quantity: Math.min(best.available, quantity),
        matchedTerm: best.term,
      });
    }
  }

  return {
    matched: Array.from(byProductId.values()).map(({ product, quantity }) => ({
      product,
      quantity,
      lineTotalPaise: Math.round(quantity * product.pricePaise),
    })),
    unmatchedSegments,
  };
}

// Bound authentication/database operations so the UI can always leave its loading state.
function withAuthTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

// ==================== AUTHENTICATION ====================
function mapFirestoreUser(fbUser: FirebaseUser | null, d: Record<string, unknown>): ProductUser {
  return {
    uid: String(d.uid || fbUser?.uid || ''),
    email: String(d.email || fbUser?.email || ''),
    displayName: String(d.displayName || fbUser?.displayName || 'User'),
    photoURL: String(d.photoURL || fbUser?.photoURL || ''),
    phone: String(d.phone || ''),
    role: d.role === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER',
    storeId: String(d.storeId || ''),
    deliveryAddress: String(d.deliveryAddress || ''),
    preferredLanguage: String(d.preferredLanguage || 'HINGLISH'),
  };
}

async function loadStoreForUser(storeId: string): Promise<LiveStore | null> {
  if (!storeId) return null;
  const db = getFirebaseDb();
  if (!db) return null;
  const snap = await getDoc(doc(db, 'stores', storeId));
  return snap.exists() ? mapFirestoreStore(snap.id, snap.data()) : null;
}

async function loadProfileForUid(uid: string): Promise<{ user: ProductUser; store: LiveStore | null } | null> {
  const db = getFirebaseDb();
  if (!db) return null;
  const snap = await getDoc(doc(db, 'users', uid));
  if (!snap.exists()) return null;
  const user = { ...mapFirestoreUser(null, snap.data()), uid };
  return { user, store: await loadStoreForUser(user.storeId) };
}

/**
 * One-time profile creation. The Firestore transaction re-reads users/{uid} before writing,
 * so a double submit or a second tab can never duplicate a store or overwrite an existing role.
 */
async function createUserAndStoreProfile(
  params: GoogleProfileRecordParams
): Promise<{ user: ProductUser; store: LiveStore | null }> {
  const db = getFirebaseDb()!;
  const uid = params.uid;
  const nowIso = new Date().toISOString();
  let storeId = '';
  let created = false;
  // Generate product document references before entering the transaction.
  // Firestore may retry the transaction callback; its document IDs must remain stable.
  const productRefs = STARTER_CATALOGUE.map(() => doc(collection(db, 'products')));

  await withAuthTimeout(
    runTransaction(db, async (tx) => {
    const userRef = doc(db, 'users', uid);
    const existing = await tx.get(userRef);
    if (existing.exists()) return;

    created = true;
    let store: LiveStore | null = null;

    if (params.role === 'SHOPKEEPER') {
      storeId = `store_${uid.slice(0, 10)}`;
      store = {
        id: storeId,
        ownerId: uid,
        name: (params.storeName || `${params.displayName}'s Kirana`).trim(),
        ownerName: params.displayName.trim(),
        description: 'Neighbourhood kirana & fresh daily essentials',
        address: (params.storeAddress || 'Local Market Lane').trim(),
        phone: params.phone.trim(),
        upiId: (params.upiId || '').trim(),
        distanceText: '180 m',
        prepTimeMinutes: 15,
        pickupEnabled: true,
        deliveryEnabled: true,
        active: true,
      };
      tx.set(doc(db, 'stores', storeId), {
        ownerId: uid,
        name: store.name,
        ownerName: store.ownerName,
        description: store.description,
        address: store.address,
        phone: store.phone,
        upiId: store.upiId,
        distanceText: store.distanceText,
        prepTimeMinutes: store.prepTimeMinutes,
        rating: 4.8,
        pickupEnabled: true,
        deliveryEnabled: true,
        active: true,
        isOpen: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      STARTER_CATALOGUE.forEach((item, index) => {
        tx.set(productRefs[index], {
          ownerId: uid,
          storeId,
          name: item.name,
          localName: item.localName,
          category: item.category,
          unit: item.unit,
          description: item.aliases,
          pricePaise: Math.round(item.pricePaise),
          stockQuantity: item.stockQuantity,
          reservedQuantity: 0,
          lowStockThreshold: 5,
          isAvailable: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      });
    }

    const email = params.email.trim().toLowerCase();
    tx.set(userRef, {
      uid,
      role: params.role,
      displayName: params.displayName.trim(),
      photoURL: (params.photoURL || '').trim(),
      email,
      phone: params.phone.trim(),
      deliveryAddress: (params.deliveryAddress || '').trim(),
      preferredLanguage: 'HINGLISH',
      storeId,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    }),
    20000,
    'Saving your account and store is taking too long. Check your internet connection and retry using the same email.'
  );

  if (!created) {
    const existing = await loadProfileForUid(uid);
    if (existing) return existing;
    throw new Error('Account profile could not be created. Please try again.');
  }

  return {
    user: {
      uid,
      email: params.email.trim().toLowerCase(),
      displayName: params.displayName.trim(),
      photoURL: (params.photoURL || '').trim(),
      phone: params.phone.trim(),
      role: params.role,
      storeId,
      deliveryAddress: (params.deliveryAddress || '').trim(),
      preferredLanguage: 'HINGLISH',
    },
    store: await loadStoreForUser(storeId),
  };
}

export async function registerUserAccount(params: {
  email: string;
  password: string;
  displayName: string;
  phone: string;
  role: AccountRole;
  deliveryAddress?: string;
  storeName?: string;
  storeAddress?: string;
  upiId?: string;
}): Promise<{ user: ProductUser; store: LiveStore | null }> {
  if (isFirebaseConfigured) {
    const auth = getFirebaseAuth()!;
    const normalizedEmail = params.email.trim().toLowerCase();
    let firebaseUser: FirebaseUser;

    try {
      const credential = await withAuthTimeout(
        createUserWithEmailAndPassword(auth, normalizedEmail, params.password),
        15000,
        'Account creation is taking too long. Check your internet connection and try again.'
      );
      firebaseUser = credential.user;
    } catch (createError) {
      const code = typeof createError === 'object' && createError && 'code' in createError
        ? String((createError as { code?: unknown }).code || '')
        : '';
      if (code !== 'auth/email-already-in-use') throw createError;

      // If a previous attempt created the Firebase login but did not finish its
      // Firestore profile, let the same email/password resume setup.
      const credential = await withAuthTimeout(
        signInWithEmailAndPassword(auth, normalizedEmail, params.password),
        15000,
        'We found your login, but could not resume account setup. Check your connection and retry.'
      );
      firebaseUser = credential.user;

      const existing = await withAuthTimeout(
        loadProfileForUid(firebaseUser.uid),
        12000,
        'Your account exists, but its profile could not be loaded. Check your connection and retry.'
      );
      if (existing) {
        if (isRoleMismatch(params.role, existing.user.role)) {
          await signOut(auth);
          throw new Error(roleMismatchMessage(params.role));
        }
        return existing;
      }
    }

    await withAuthTimeout(
      updateProfile(firebaseUser, { displayName: params.displayName.trim() }),
      10000,
      'Your login was created, but updating your profile is taking too long. Retry with the same email.'
    );

    const result = await createUserAndStoreProfile({
      uid: firebaseUser.uid,
      email: firebaseUser.email || normalizedEmail,
      displayName: params.displayName,
      phone: params.phone,
      role: params.role,
      photoURL: firebaseUser.photoURL || '',
      deliveryAddress: params.deliveryAddress,
      storeName: params.storeName,
      storeAddress: params.storeAddress,
      upiId: params.upiId,
    });

    if (isRoleMismatch(params.role, result.user.role)) {
      await signOut(auth);
      throw new Error(roleMismatchMessage(params.role));
    }
    return result;
  }

  const res = await withAuthTimeout(
    localApi<{ token: string; user: Record<string, unknown>; store: Record<string, unknown> | null }>(
      '/api/auth/register',
      {
        method: 'POST',
        body: JSON.stringify(params),
      }
    ),
    15000,
    'Account creation is taking too long. Check your connection and try again.'
  );
  setLocalToken(res.token);
  return {
    user: mapLocalUser(res.user),
    store: res.store ? mapLocalStore(res.store) : null,
  };
}

export async function signInUserAccount(
  email: string,
  password: string
): Promise<{ user: ProductUser; store: LiveStore | null }> {
  if (isFirebaseConfigured) {
    const auth = getFirebaseAuth()!;
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const profile = await loadProfileForUid(cred.user.uid);
    if (!profile) throw new Error('Account profile missing. Please register again.');
    return profile;
  }

  const res = await localApi<{ token: string; user: Record<string, unknown>; store: Record<string, unknown> | null }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }
  );
  setLocalToken(res.token);
  return {
    user: mapLocalUser(res.user),
    store: res.store ? mapLocalStore(res.store) : null,
  };
}

/** Real Firebase Google popup sign-in. Existing profiles win; new users get a setup draft. */
export async function signInWithGoogleAccount(role: AccountRole): Promise<GoogleSignInResult> {
  const auth = getFirebaseAuth();
  if (!isFirebaseConfigured || !auth) throw new Error('Firebase Google sign-in is not configured.');
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    const profile = await loadProfileForUid(cred.user.uid);
    if (profile) {
      if (isRoleMismatch(role, profile.user.role)) {
        await signOut(auth);
        throw new Error(roleMismatchMessage(role));
      }
      return { kind: 'profile', ...profile };
    }
    return {
      kind: 'profile_setup',
      draft: {
        uid: cred.user.uid,
        email: cred.user.email || '',
        displayName: cred.user.displayName || '',
        photoURL: cred.user.photoURL || '',
        role,
      },
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('experience for this account')) throw err;
    throw new Error(describeGoogleAuthError(err));
  }
}

/** Completes a first-time Google profile once, using the authenticated Firebase identity. */
export async function completeGoogleProfile(
  draft: GoogleProfileDraft,
  params: GoogleProfileCompletionParams
): Promise<{ user: ProductUser; store: LiveStore | null }> {
  const auth = getFirebaseAuth();
  const currentUser = auth?.currentUser;
  if (!auth || !currentUser) throw new Error('Google session expired. Please sign in again.');
  if (currentUser.uid !== draft.uid) {
    await signOut(auth);
    throw new Error('Google session changed. Please sign in again.');
  }

  const validationError = validateGoogleProfileCompletion(params, draft.role);
  if (validationError) throw new Error(validationError);

  const existing = await loadProfileForUid(draft.uid);
  if (existing) {
    if (isRoleMismatch(draft.role, existing.user.role)) throw new Error(roleMismatchMessage(draft.role));
    return existing;
  }

  await updateProfile(currentUser, {
    displayName: params.displayName.trim(),
    photoURL: draft.photoURL || null,
  });
  return createUserAndStoreProfile({
    uid: draft.uid,
    email: draft.email,
    displayName: params.displayName,
    phone: params.phone,
    role: draft.role,
    photoURL: draft.photoURL,
    deliveryAddress: params.deliveryAddress,
    storeName: params.storeName,
    storeAddress: params.storeAddress,
    upiId: params.upiId,
  });
}

export async function signOutUserAccount(): Promise<void> {
  if (isFirebaseConfigured) {
    const auth = getFirebaseAuth();
    if (auth) await signOut(auth);
    return;
  }
  try {
    await localApi('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
  setLocalToken('');
}

export function subscribeAuthSession(
  cb: (session: {
    user: ProductUser | null;
    store: LiveStore | null;
    ready: boolean;
    recoveryError?: string;
    retryProfile?: () => void;
  }) => void
): Unsubscribe {
  if (isFirebaseConfigured) {
    const auth = getFirebaseAuth()!;
    // Explicit local persistence keeps web sessions across reloads/restarts.
    void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
    let active = true;
    let generation = 0;
    let retryCurrentProfile = () => {};
    const loadProfile = async (fbUser: FirebaseUser, expectedGeneration: number) => {
      try {
        // A signed-in Google user without a profile remains available for GOOGLE_SETUP.
        const profile = await withAuthTimeout(
          loadProfileForUid(fbUser.uid),
          15000,
          'Your Firebase session is still active, but your profile could not be loaded. Check your connection and retry.'
        );
        if (!active || expectedGeneration !== generation) return;
        if (!profile) {
          cb({ user: null, store: null, ready: true });
          return;
        }
        cb({ user: { ...profile.user, uid: fbUser.uid }, store: profile.store, ready: true });
      } catch (error) {
        if (!active || expectedGeneration !== generation) return;
        cb({
          user: null,
          store: null,
          ready: false,
          recoveryError: error instanceof Error ? error.message : 'Could not load your profile. Check your connection and retry.',
          retryProfile: retryCurrentProfile,
        });
      }
    };
    retryCurrentProfile = () => {
      const fbUser = auth.currentUser;
      if (!active || !fbUser) return;
      const nextGeneration = ++generation;
      cb({ user: null, store: null, ready: false });
      void loadProfile(fbUser, nextGeneration);
    };
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        generation += 1;
        if (active) cb({ user: null, store: null, ready: true });
        return;
      }
      const currentGeneration = ++generation;
      if (active) cb({ user: null, store: null, ready: false });
      void loadProfile(fbUser, currentGeneration);
    });
    return () => {
      active = false;
      generation += 1;
      unsubscribe();
    };
  }

  let active = true;
  (async () => {
    if (!getLocalToken()) {
      if (active) cb({ user: null, store: null, ready: true });
      return;
    }
    try {
      const res = await localApi<{ user: Record<string, unknown>; store: Record<string, unknown> | null }>('/api/auth/me');
      if (active) {
        cb({
          user: mapLocalUser(res.user),
          store: res.store ? mapLocalStore(res.store) : null,
          ready: true,
        });
      }
    } catch {
      setLocalToken('');
      if (active) cb({ user: null, store: null, ready: true });
    }
  })();
  return () => {
    active = false;
  };
}

// ==================== STORES & PRODUCTS ====================
export function subscribeStores(cb: (stores: LiveStore[]) => void): Unsubscribe {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    return onSnapshot(collection(db, 'stores'), (snap) => {
      cb(snap.docs.map((d) => mapFirestoreStore(d.id, d.data())));
    });
  }
  let cancelled = false;
  const load = async () => {
    try {
      const res = await localApi<{ shops: Array<Record<string, unknown>> }>('/api/shops');
      if (!cancelled) cb(res.shops.map(mapLocalStore));
    } catch {
      // ignore
    }
  };
  void load();
  return () => {
    cancelled = true;
  };
}

export function subscribeStoreProducts(storeId: string, cb: (products: LiveProduct[]) => void): Unsubscribe {
  if (!storeId) {
    cb([]);
    return () => {};
  }
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const q = query(collection(db, 'products'), where('storeId', '==', storeId), orderBy('name', 'asc'));
    return onSnapshot(q, (snap) => {
      cb(snap.docs.map((d) => mapFirestoreProduct(d.id, d.data())));
    });
  }
  let cancelled = false;
  const load = async () => {
    try {
      const res = await localApi<{ products: Array<Record<string, unknown>> }>(`/api/shops/${storeId}/products`);
      if (!cancelled) cb(res.products.map(mapLocalProduct));
    } catch {
      // ignore
    }
  };
  void load();
  return () => {
    cancelled = true;
  };
}

export async function addStoreProduct(
  user: ProductUser,
  params: { name: string; localName: string; category: string; unit: string; priceInr: number; stockQuantity: number }
): Promise<void> {
  const pricePaise = Math.round(params.priceInr * 100);
  if (pricePaise <= 0) throw new Error('Price must be greater than ₹0.');
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    await addDoc(collection(db, 'products'), {
      ownerId: user.uid,
      storeId: user.storeId,
      name: params.name.trim(),
      localName: params.localName.trim(),
      category: params.category.trim() || 'Staples',
      unit: params.unit.trim() || 'kg',
      description: `${params.name} ${params.localName}`.toLowerCase(),
      pricePaise,
      stockQuantity: Math.max(0, Number(params.stockQuantity) || 0),
      reservedQuantity: 0,
      lowStockThreshold: 5,
      isAvailable: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    return;
  }
  await localApi(`/api/shops/${user.storeId}/products`, {
    method: 'POST',
    headers: { 'x-demo-role': 'SHOPKEEPER' },
    body: JSON.stringify({
      name: params.name.trim(),
      local_name: params.localName.trim(),
      category: params.category.trim() || 'Staples',
      unit: params.unit.trim() || 'kg',
      price_inr: params.priceInr,
      stock_quantity: params.stockQuantity,
    }),
  });
}

export async function updateStoreProduct(
  product: LiveProduct,
  patch: { pricePaise?: number; stockQuantity?: number; isAvailable?: boolean }
): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    await updateDoc(doc(db, 'products', product.id), {
      ...(patch.pricePaise !== undefined ? { pricePaise: Math.round(patch.pricePaise) } : {}),
      ...(patch.stockQuantity !== undefined ? { stockQuantity: Math.max(0, patch.stockQuantity) } : {}),
      ...(patch.isAvailable !== undefined ? { isAvailable: patch.isAvailable } : {}),
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  await localApi(`/api/products/${product.id}`, {
    method: 'PATCH',
    headers: { 'x-demo-role': 'SHOPKEEPER' },
    body: JSON.stringify({
      ...(patch.pricePaise !== undefined ? { price_paise: Math.round(patch.pricePaise) } : {}),
      ...(patch.isAvailable !== undefined ? { is_available: patch.isAvailable ? 1 : 0 } : {}),
    }),
  });
  if (patch.stockQuantity !== undefined) {
    await localApi(`/api/products/${product.id}/stock-adjustments`, {
      method: 'POST',
      headers: { 'x-demo-role': 'SHOPKEEPER' },
      body: JSON.stringify({ action: 'SET', quantity: patch.stockQuantity, note: 'Inventory update' }),
    });
  }
}

export async function updateStoreUpiSettings(user: ProductUser, upiId: string): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    await updateDoc(doc(db, 'stores', user.storeId), {
      upiId: upiId.trim(),
      updatedAt: new Date().toISOString(),
    });
    return;
  }
  await localApi('/api/v2/store/payment-settings', {
    method: 'PATCH',
    body: JSON.stringify({ upiId: upiId.trim() }),
  });
}

// ==================== ORDERS, RECEIPTS, RESPONSES & PAYMENTS ====================
export async function submitCustomerOrder(
  user: ProductUser,
  store: LiveStore,
  params: {
    items: Array<{ product: LiveProduct; quantity: number }>;
    fulfillmentType: FulfillmentMode;
    paymentMethod: PaymentMethodCode;
    deliveryAddress: string;
    customerNote: string;
    idempotencyKey: string;
  }
): Promise<LiveOrder> {
  if (params.items.length === 0) throw new Error('Cart is empty.');
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    const orderId = params.idempotencyKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || `ord_${Date.now()}`;

    // A retry after a successful submit returns the original order, even if stock changed.
    const existingOrder = await getDoc(doc(db, 'orders', orderId));
    if (existingOrder.exists()) {
      const prior = existingOrder.data();
      if (prior.customerId !== user.uid || prior.storeId !== store.id) {
        throw new Error('This order reference already belongs to another account or store.');
      }
      return { id: orderId, ...prior } as LiveOrder;
    }

    // Always re-read trusted product prices & stock from Firestore before saving
    const verifiedItems: LiveOrderItem[] = [];
    for (const entry of params.items) {
      if (!Number.isFinite(entry.quantity) || entry.quantity <= 0) {
        throw new Error(`Invalid quantity for ${entry.product.name}.`);
      }
      const pSnap = await getDoc(doc(db, 'products', entry.product.id));
      if (!pSnap.exists()) throw new Error(`${entry.product.name} is no longer listed.`);
      const pd = pSnap.data();
      if (pd.isAvailable === false) throw new Error(`${pd.name} is currently unavailable.`);
      const avail = Math.max(0, Number(pd.stockQuantity || 0) - Number(pd.reservedQuantity || 0));
      if (entry.quantity > avail) {
        throw new Error(`Insufficient stock for ${pd.name}. Available: ${avail} ${pd.unit}.`);
      }
      const unitPrice = Math.round(Number(pd.pricePaise));
      verifiedItems.push({
        productId: pSnap.id,
        productNameSnapshot: String(pd.name),
        unitSnapshot: String(pd.unit),
        quantity: entry.quantity,
        unitPricePaiseSnapshot: unitPrice,
        lineTotalPaise: Math.round(entry.quantity * unitPrice),
      });
    }

    const subtotalPaise = verifiedItems.reduce((sum, it) => sum + it.lineTotalPaise, 0);
    const deliveryChargePaise = params.fulfillmentType === 'DELIVERY' ? 2000 : 0;
    const totalPaise = Math.round(subtotalPaise + deliveryChargePaise);
    const orderNumber = makeOrderNumber();

    const orderDoc = {
      orderNumber,
      customerId: user.uid,
      storeId: store.id,
      storeOwnerId: store.ownerId,
      shopName: store.name,
      customerName: user.displayName,
      customerPhone: user.phone,
      deliveryAddress: params.deliveryAddress.trim(),
      fulfillmentType: params.fulfillmentType,
      status: 'PENDING_STORE_REVIEW' as LiveOrderStatus,
      paymentMethod: params.paymentMethod,
      paymentStatus: 'UNPAID' as PaymentStatusCode,
      items: verifiedItems,
      subtotalPaise,
      deliveryChargePaise,
      totalPaise,
      customerNote: params.customerNote.trim().slice(0, 300),
      proposalNote: '',
      rejectionReason: '',
      revisionCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'orders', orderId), orderDoc);
    batch.set(doc(db, 'payments', orderId), {
      orderId,
      customerId: user.uid,
      storeId: store.id,
      storeOwnerId: store.ownerId,
      paymentMethod: params.paymentMethod,
      expectedAmountPaise: totalPaise,
      paymentStatus: 'UNPAID',
      upiId: store.upiId || '',
      gatewayReference: '',
      customerMarkedSentAt: null,
      verifiedBy: null,
      verifiedAt: null,
      refundStatus: 'NONE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'order_events', `${orderId}_created`), {
      orderId,
      actorId: user.uid,
      actorRole: 'CUSTOMER',
      customerId: user.uid,
      storeId: store.id,
      storeOwnerId: store.ownerId,
      eventType: 'ORDER_CREATED',
      toStatus: 'PENDING_STORE_REVIEW',
      note: `Order ${orderNumber} submitted for store review.`,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'notifications', `${orderId}_new_order`), {
      recipientId: store.ownerId,
      senderId: user.uid,
      orderId,
      storeId: store.id,
      title: `New order ${orderNumber}`,
      body: `${user.displayName} requested ${verifiedItems.length} item(s). Review & send receipt.`,
      type: 'NEW_ORDER',
      read: false,
      createdAt: nowIso,
    });
    try {
      await batch.commit();
    } catch (error) {
      // Two quick taps can race past the first existence check. If the other request
      // won with this same idempotency key, return its saved order instead of duplicating it.
      const racedOrder = await getDoc(doc(db, 'orders', orderId));
      if (racedOrder.exists()) {
        const prior = racedOrder.data();
        if (prior.customerId === user.uid && prior.storeId === store.id) {
          return { id: orderId, ...prior } as LiveOrder;
        }
      }
      throw error;
    }

    return { id: orderId, ...orderDoc };
  }

  const res = await localApi<{ order: Record<string, unknown> }>('/api/v2/orders', {
    method: 'POST',
    body: JSON.stringify({
      shopId: store.id,
      items: params.items.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
      fulfillmentType: params.fulfillmentType,
      paymentMethod: params.paymentMethod,
      deliveryAddress: params.deliveryAddress,
      customerNote: params.customerNote,
      idempotencyKey: params.idempotencyKey,
    }),
  });
  return mapLocalV2Order(res.order);
}

export async function shopkeeperSendProposal(
  user: ProductUser,
  store: LiveStore,
  order: LiveOrder,
  params: {
    mode: 'ACCEPT_AS_REQUESTED' | 'REVISE';
    items: LiveOrderItem[];
    deliveryChargePaise: number;
    note: string;
  }
): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    const cleanItems = params.items.map((it) => ({
      ...it,
      unitPricePaiseSnapshot: Math.round(it.unitPricePaiseSnapshot),
      lineTotalPaise: Math.round(it.quantity * it.unitPricePaiseSnapshot),
    }));
    const subtotalPaise = cleanItems.reduce((sum, i) => sum + i.lineTotalPaise, 0);
    const deliveryChargePaise = Math.max(0, Math.round(params.deliveryChargePaise));
    const finalAmountPaise = Math.round(subtotalPaise + deliveryChargePaise);
    const nextStatus: LiveOrderStatus =
      params.mode === 'REVISE' ? 'PROPOSAL_SENT' : 'AWAITING_CUSTOMER_CONFIRMATION';
    const nextRev = (order.revisionCount || 0) + 1;

    await updateDoc(doc(db, 'orders', order.id), {
      status: nextStatus,
      items: cleanItems,
      subtotalPaise,
      deliveryChargePaise,
      totalPaise: finalAmountPaise,
      proposalNote: params.note.trim().slice(0, 300),
      revisionCount: nextRev,
      updatedAt: nowIso,
    });

    if (order.paymentStatus === 'UNPAID') {
      await updateDoc(doc(db, 'payments', order.id), {
        expectedAmountPaise: finalAmountPaise,
        updatedAt: nowIso,
      });
    }

    await addDoc(collection(db, 'receipts'), {
      orderId: order.id,
      orderNumber: order.orderNumber,
      revision: nextRev,
      customerId: order.customerId,
      storeId: store.id,
      storeOwnerId: user.uid,
      shopName: store.name,
      shopAddress: store.address,
      shopPhone: store.phone,
      customerName: order.customerName,
      items: cleanItems,
      subtotalPaise,
      deliveryChargePaise,
      finalAmountPaise,
      paymentMethod: order.paymentMethod,
      status: nextStatus,
      note: params.note.trim().slice(0, 300),
      createdAt: nowIso,
    });

    await addDoc(collection(db, 'order_events'), {
      orderId: order.id,
      actorId: user.uid,
      actorRole: 'SHOPKEEPER',
      customerId: order.customerId,
      storeOwnerId: user.uid,
      eventType: params.mode === 'REVISE' ? 'ITEMS_CHANGED' : 'SHOPKEEPER_ACCEPTED',
      fromStatus: order.status,
      toStatus: nextStatus,
      note: params.note.trim() || (params.mode === 'REVISE' ? 'Shopkeeper sent a revised proposal & receipt.' : 'Shopkeeper accepted order & generated receipt.'),
      createdAt: nowIso,
    });

    await addDoc(collection(db, 'notifications'), {
      recipientId: order.customerId,
      senderId: user.uid,
      orderId: order.id,
      storeId: store.id,
      title: params.mode === 'REVISE' ? `Revised proposal for ${order.orderNumber}` : `Receipt ready for ${order.orderNumber}`,
      body: params.note.trim() || `${store.name} sent a receipt for your confirmation.`,
      type: 'RECEIPT_PROPOSAL',
      read: false,
      createdAt: nowIso,
    });
    return;
  }

  await localApi(`/api/v2/orders/${order.id}/propose`, {
    method: 'POST',
    body: JSON.stringify({
      mode: params.mode,
      items: params.items.map((it) => ({
        productId: it.productId,
        quantity: it.quantity,
        unitPricePaise: it.unitPricePaiseSnapshot,
      })),
      deliveryChargePaise: params.deliveryChargePaise,
      note: params.note,
    }),
  });
}

export async function shopkeeperRejectOrder(user: ProductUser, order: LiveOrder, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Rejection reason is required.');
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'orders', order.id), {
      status: 'REJECTED',
      rejectionReason: reason.trim().slice(0, 300),
      updatedAt: nowIso,
    });
    await addDoc(collection(db, 'order_events'), {
      orderId: order.id,
      actorId: user.uid,
      actorRole: 'SHOPKEEPER',
      customerId: order.customerId,
      storeOwnerId: user.uid,
      eventType: 'SHOPKEEPER_REJECTED',
      fromStatus: order.status,
      toStatus: 'REJECTED',
      note: reason.trim(),
      createdAt: nowIso,
    });
    await addDoc(collection(db, 'notifications'), {
      recipientId: order.customerId,
      senderId: user.uid,
      orderId: order.id,
      storeId: order.storeId,
      title: `Order ${order.orderNumber} rejected`,
      body: reason.trim(),
      type: 'ORDER_REJECTED',
      read: false,
      createdAt: nowIso,
    });
    return;
  }
  await localApi(`/api/v2/orders/${order.id}/reject`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function customerReplyToReceipt(
  user: ProductUser,
  order: LiveOrder,
  responseType: CustomerReplyType,
  note = ''
): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    let nextStatus: LiveOrderStatus = order.status;
    let eventType = 'CUSTOMER_CONFIRMED';

    if (responseType === 'CONFIRM_ORDER' || responseType === 'ACCEPT_PROPOSED_CHANGES') {
      nextStatus = 'CONFIRMED';
      eventType = responseType === 'ACCEPT_PROPOSED_CHANGES' ? 'CUSTOMER_ACCEPTED_CHANGES' : 'CUSTOMER_CONFIRMED';
    } else if (responseType === 'REQUEST_CHANGES') {
      nextStatus = 'PENDING_STORE_REVIEW';
      eventType = 'CUSTOMER_REQUESTED_CHANGES';
    } else {
      nextStatus = 'CANCELLED';
      eventType = 'ORDER_CANCELLED';
    }

    await updateDoc(doc(db, 'orders', order.id), {
      status: nextStatus,
      ...(note.trim() ? { customerNote: note.trim().slice(0, 300) } : {}),
      updatedAt: nowIso,
    });

    await addDoc(collection(db, 'customer_responses'), {
      orderId: order.id,
      receiptId: order.latestReceipt?.id || '',
      customerId: user.uid,
      storeOwnerId: order.storeOwnerId,
      responseType,
      note: note.trim().slice(0, 300),
      createdAt: nowIso,
    });

    await addDoc(collection(db, 'order_events'), {
      orderId: order.id,
      actorId: user.uid,
      actorRole: 'CUSTOMER',
      customerId: user.uid,
      storeOwnerId: order.storeOwnerId,
      eventType,
      fromStatus: order.status,
      toStatus: nextStatus,
      note: note.trim() || `Customer selected: ${responseType.replace(/_/g, ' ')}`,
      createdAt: nowIso,
    });

    await addDoc(collection(db, 'notifications'), {
      recipientId: order.storeOwnerId,
      senderId: user.uid,
      orderId: order.id,
      storeId: order.storeId,
      title: `Customer replied on ${order.orderNumber}`,
      body: `${user.displayName}: ${responseType.replace(/_/g, ' ')}${note.trim() ? ` — ${note.trim()}` : ''}`,
      type: 'CUSTOMER_RESPONSE',
      read: false,
      createdAt: nowIso,
    });
    return;
  }

  await localApi(`/api/v2/orders/${order.id}/respond`, {
    method: 'POST',
    body: JSON.stringify({ responseType, note }),
  });
}

export async function shopkeeperAdvanceFulfillment(
  user: ProductUser,
  order: LiveOrder,
  nextStatus: LiveOrderStatus
): Promise<void> {
  if (isFirebaseConfigured) {
    if (nextStatus === 'COMPLETED') {
      if (user.role !== 'SHOPKEEPER' || user.storeId !== order.storeId) {
        throw new Error('You are not authorized to complete this store order.');
      }
      const functions = getFirebaseFunctions();
      if (!functions) throw new Error('Firebase Functions is not initialized.');
      await httpsCallable(functions, 'completeShopkeeperOrder')({ orderId: order.id });
      return;
    }
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'orders', order.id), {
      status: nextStatus,
      updatedAt: nowIso,
    });

    await addDoc(collection(db, 'order_events'), {
      orderId: order.id,
      actorId: user.uid,
      actorRole: 'SHOPKEEPER',
      customerId: order.customerId,
      storeOwnerId: user.uid,
      eventType: 'STATUS_UPDATED',
      fromStatus: order.status,
      toStatus: nextStatus,
      note: `Order moved to ${nextStatus.replace(/_/g, ' ')}`,
      createdAt: nowIso,
    });

    await addDoc(collection(db, 'notifications'), {
      recipientId: order.customerId,
      senderId: user.uid,
      orderId: order.id,
      storeId: order.storeId,
      title: `Order ${order.orderNumber}: ${nextStatus.replace(/_/g, ' ')}`,
      body: `${order.shopName} updated your order status.`,
      type: 'ORDER_STATUS',
      read: false,
      createdAt: nowIso,
    });
    return;
  }

  await localApi(`/api/v2/orders/${order.id}/fulfillment`, {
    method: 'PATCH',
    body: JSON.stringify({ status: nextStatus }),
  });
}

export async function customerMarkUpiSent(user: ProductUser, order: LiveOrder, reference: string): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'payments', order.id), {
      paymentStatus: 'PENDING_VERIFICATION',
      gatewayReference: reference.trim().slice(0, 80),
      customerMarkedSentAt: nowIso,
      updatedAt: nowIso,
    });
    await updateDoc(doc(db, 'orders', order.id), {
      paymentStatus: 'PENDING_VERIFICATION',
      updatedAt: nowIso,
    });
    await addDoc(collection(db, 'order_events'), {
      orderId: order.id,
      actorId: user.uid,
      actorRole: 'CUSTOMER',
      customerId: user.uid,
      storeOwnerId: order.storeOwnerId,
      eventType: 'PAYMENT_STATUS_CHANGED',
      note: `Customer reported UPI sent (pending shopkeeper verification).${reference.trim() ? ` Ref: ${reference.trim()}` : ''}`,
      createdAt: nowIso,
    });
    await addDoc(collection(db, 'notifications'), {
      recipientId: order.storeOwnerId,
      senderId: user.uid,
      orderId: order.id,
      storeId: order.storeId,
      title: `Verify UPI for ${order.orderNumber}`,
      body: `${user.displayName} marked UPI sent. Verify in your UPI app before confirming.`,
      type: 'PAYMENT',
      read: false,
      createdAt: nowIso,
    });
    return;
  }
  await localApi(`/api/v2/orders/${order.id}/payment/mark-sent`, {
    method: 'POST',
    body: JSON.stringify({ gatewayReference: reference }),
  });
}

export async function shopkeeperVerifyPayment(user: ProductUser, order: LiveOrder, reference = ''): Promise<void> {
  if (isFirebaseConfigured) {
    if (user.role !== 'SHOPKEEPER' || user.storeId !== order.storeId) {
      throw new Error('You are not authorized to verify this store payment.');
    }
    const functions = getFirebaseFunctions();
    if (!functions) throw new Error('Firebase Functions is not initialized.');
    await httpsCallable(functions, 'verifyShopkeeperPayment')({ orderId: order.id, reference });
    return;
  }
  await localApi(`/api/v2/orders/${order.id}/payment/verify`, {
    method: 'POST',
    body: JSON.stringify({ gatewayReference: reference }),
  });
}

// ==================== REAL-TIME SUBSCRIPTIONS ====================
export function subscribeUserOrders(user: ProductUser, cb: (orders: LiveOrder[]) => void): Unsubscribe {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const q =
      user.role === 'SHOPKEEPER'
        ? query(collection(db, 'orders'), where('storeOwnerId', '==', user.uid), orderBy('createdAt', 'desc'))
        : query(collection(db, 'orders'), where('customerId', '==', user.uid), orderBy('createdAt', 'desc'));
    return onSnapshot(q, (snap) => {
      cb(snap.docs.map((d) => mapFirestoreOrder(d.id, d.data())));
    });
  }

  let cancelled = false;
  const load = async () => {
    try {
      const res = await localApi<{ orders: Array<Record<string, unknown>> }>('/api/v2/orders');
      if (!cancelled) cb(res.orders.map(mapLocalV2Order));
    } catch {
      // ignore
    }
  };
  void load();
  const es = new EventSource('/api/v2/events');
  es.addEventListener('order_updated', () => void load());
  es.addEventListener('payment_updated', () => void load());
  return () => {
    cancelled = true;
    es.close();
  };
}

export function subscribeOrderAuditBundle(
  orderId: string,
  cb: (bundle: {
    receipts: LiveReceipt[];
    payment: LivePayment | null;
    events: LiveOrderEvent[];
    responses: LiveCustomerResponse[];
  }) => void
): Unsubscribe {
  if (!orderId) return () => {};
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    let receipts: LiveReceipt[] = [];
    let payment: LivePayment | null = null;
    let events: LiveOrderEvent[] = [];
    let responses: LiveCustomerResponse[] = [];
    const emit = () => cb({ receipts, payment, events, responses });

    const onErr = () => {
      // Gracefully ignore transient listener permission errors during sign-out transitions
    };
    const u1 = onSnapshot(
      query(collection(db, 'receipts'), where('orderId', '==', orderId), orderBy('createdAt', 'desc')),
      (s) => {
        receipts = s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LiveReceipt, 'id'>) }));
        emit();
      },
      onErr
    );
    const u2 = onSnapshot(
      doc(db, 'payments', orderId),
      (s) => {
        payment = s.exists() ? ({ id: s.id, ...(s.data() as Omit<LivePayment, 'id'>) }) : null;
        emit();
      },
      onErr
    );
    const u3 = onSnapshot(
      query(collection(db, 'order_events'), where('orderId', '==', orderId), orderBy('createdAt', 'asc')),
      (s) => {
        events = s.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LiveOrderEvent, 'id'>) }));
        emit();
      },
      onErr
    );
    const u4 = onSnapshot(
      query(collection(db, 'customer_responses'), where('orderId', '==', orderId)),
      (s) => {
        responses = s.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<LiveCustomerResponse, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        emit();
      },
      onErr
    );
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }

  let cancelled = false;
  const load = async () => {
    try {
      const res = await localApi<{ order: Record<string, unknown> }>(`/api/v2/orders/${orderId}`);
      if (cancelled) return;
      const mapped = mapLocalV2Order(res.order);
      cb({
        receipts: mapped.receipts || [],
        payment: mapped.payment || null,
        events: mapped.events || [],
        responses: mapped.responses || [],
      });
    } catch {
      // ignore
    }
  };
  void load();
  return () => {
    cancelled = true;
  };
}

export function subscribeNotifications(user: ProductUser, cb: (notifs: LiveNotification[]) => void): Unsubscribe {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const q = query(collection(db, 'notifications'), where('recipientId', '==', user.uid), orderBy('createdAt', 'desc'));
    return onSnapshot(q, (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LiveNotification, 'id'>) })));
    });
  }
  let cancelled = false;
  const load = async () => {
    try {
      const res = await localApi<{ notifications: Array<Record<string, unknown>> }>('/api/v2/notifications');
      if (!cancelled) {
        cb(
          res.notifications.map((n) => ({
            id: String(n.id),
            recipientId: String(n.recipient_user_id || ''),
            orderId: String(n.order_id || ''),
            title: String(n.title || ''),
            body: String(n.body || ''),
            type: String(n.type || 'ORDER'),
            read: Boolean(n.is_read),
            createdAt: String(n.created_at || ''),
          }))
        );
      }
    } catch {
      // ignore
    }
  };
  void load();
  const es = new EventSource('/api/v2/events');
  es.addEventListener('order_updated', () => void load());
  es.addEventListener('payment_updated', () => void load());
  return () => {
    cancelled = true;
    es.close();
  };
}

export async function markNotificationRead(notifId: string): Promise<void> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    await updateDoc(doc(db, 'notifications', notifId), {
      read: true,
      readAt: new Date().toISOString(),
    });
    return;
  }
  await localApi(`/api/v2/notifications/${notifId}/read`, { method: 'PATCH' });
}

export async function listUdhaarEntries(user: ProductUser): Promise<LiveUdhaarEntry[]> {
  if (isFirebaseConfigured) {
    const db = getFirebaseDb()!;
    const q =
      user.role === 'SHOPKEEPER'
        ? query(collection(db, 'udhaar_ledger'), where('storeOwnerId', '==', user.uid))
        : query(collection(db, 'udhaar_ledger'), where('customerId', '==', user.uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<LiveUdhaarEntry, 'id'>) }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  return [];
}

// ==================== MAPPERS ====================
function mapLocalUser(u: Record<string, unknown>): ProductUser {
  return {
    uid: String(u.id || u.uid || ''),
    email: String(u.email || ''),
    displayName: String(u.displayName || u.display_name || ''),
    photoURL: String(u.photoURL || ''),
    phone: String(u.phone || ''),
    role: String(u.role) === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER',
    storeId: String(u.storeId || u.store_id || ''),
    deliveryAddress: String(u.deliveryAddress || u.delivery_address || ''),
    preferredLanguage: String(u.preferredLanguage || u.preferred_language || 'HINGLISH'),
  };
}

function mapLocalStore(s: Record<string, unknown>): LiveStore {
  return {
    id: String(s.id),
    ownerId: String(s.owner_id || ''),
    name: String(s.name || ''),
    ownerName: String(s.owner_name || ''),
    description: String(s.description || ''),
    address: String(s.address || ''),
    phone: String(s.phone || ''),
    upiId: String(s.upi_id || ''),
    distanceText: String(s.distance_text || '200 m'),
    prepTimeMinutes: Number(s.prep_time_minutes || 15),
    pickupEnabled: Boolean(s.pickup_enabled ?? true),
    deliveryEnabled: Boolean(s.delivery_enabled ?? true),
    active: Boolean(s.active ?? true),
  };
}

function mapFirestoreStore(id: string, d: Record<string, unknown>): LiveStore {
  return {
    id,
    ownerId: String(d.ownerId || ''),
    name: String(d.name || 'Kirana Store'),
    ownerName: String(d.ownerName || 'Proprietor'),
    description: String(d.description || ''),
    address: String(d.address || ''),
    phone: String(d.phone || ''),
    upiId: String(d.upiId || ''),
    distanceText: String(d.distanceText || '200 m'),
    prepTimeMinutes: Number(d.prepTimeMinutes || 15),
    pickupEnabled: d.pickupEnabled !== false,
    deliveryEnabled: d.deliveryEnabled !== false,
    active: d.active !== false,
  };
}

function mapLocalProduct(p: Record<string, unknown>): LiveProduct {
  return {
    id: String(p.id),
    storeId: String(p.shop_id || ''),
    ownerId: '',
    name: String(p.name || ''),
    localName: String(p.local_name || ''),
    aliases: String(p.aliases || ''),
    category: String(p.category || 'Staples'),
    unit: String(p.unit || 'kg'),
    pricePaise: Number(p.price_paise || 0),
    stockQuantity: Number(p.stock_quantity || 0),
    reservedQuantity: Number(p.reserved_quantity || 0),
    lowStockThreshold: Number(p.low_stock_threshold || 5),
    isAvailable: Boolean(p.is_available ?? true),
  };
}

function mapFirestoreProduct(id: string, d: Record<string, unknown>): LiveProduct {
  return {
    id,
    storeId: String(d.storeId || ''),
    ownerId: String(d.ownerId || ''),
    name: String(d.name || ''),
    localName: String(d.localName || ''),
    aliases: String(d.description || ''),
    category: String(d.category || 'Staples'),
    unit: String(d.unit || 'kg'),
    pricePaise: Number(d.pricePaise || 0),
    stockQuantity: Number(d.stockQuantity || 0),
    reservedQuantity: Number(d.reservedQuantity || 0),
    lowStockThreshold: Number(d.lowStockThreshold || 5),
    isAvailable: d.isAvailable !== false,
  };
}

function mapFirestoreOrder(id: string, d: Record<string, unknown>): LiveOrder {
  return {
    id,
    orderNumber: String(d.orderNumber || id),
    customerId: String(d.customerId || ''),
    storeId: String(d.storeId || ''),
    storeOwnerId: String(d.storeOwnerId || ''),
    shopName: String(d.shopName || ''),
    customerName: String(d.customerName || ''),
    customerPhone: String(d.customerPhone || ''),
    deliveryAddress: String(d.deliveryAddress || ''),
    fulfillmentType: d.fulfillmentType === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
    status: String(d.status || 'PENDING_STORE_REVIEW') as LiveOrderStatus,
    paymentMethod: String(d.paymentMethod || 'CASH_ON_DELIVERY') as PaymentMethodCode,
    paymentStatus: String(d.paymentStatus || 'UNPAID') as PaymentStatusCode,
    items: Array.isArray(d.items) ? (d.items as LiveOrderItem[]) : [],
    subtotalPaise: Number(d.subtotalPaise || 0),
    deliveryChargePaise: Number(d.deliveryChargePaise || 0),
    totalPaise: Number(d.totalPaise || 0),
    customerNote: String(d.customerNote || ''),
    proposalNote: String(d.proposalNote || ''),
    rejectionReason: String(d.rejectionReason || ''),
    revisionCount: Number(d.revisionCount || 0),
    createdAt: String(d.createdAt || ''),
    updatedAt: String(d.updatedAt || ''),
  };
}

function mapLocalV2Order(o: Record<string, unknown>): LiveOrder {
  const rawItems = Array.isArray(o.items) ? (o.items as Array<Record<string, unknown>>) : [];
  const rawReceipts = Array.isArray(o.receipts) ? (o.receipts as Array<Record<string, unknown>>) : [];
  const rawEvents = Array.isArray(o.events) ? (o.events as Array<Record<string, unknown>>) : [];
  const rawResponses = Array.isArray(o.responses) ? (o.responses as Array<Record<string, unknown>>) : [];
  const rawPay = (o.payment as Record<string, unknown> | null) || null;

  const mapItem = (i: Record<string, unknown>): LiveOrderItem => ({
    productId: String(i.product_id || i.productId || ''),
    productNameSnapshot: String(i.product_name_snapshot || i.productNameSnapshot || ''),
    unitSnapshot: String(i.unit_snapshot || i.unitSnapshot || ''),
    quantity: Number(i.quantity || 0),
    unitPricePaiseSnapshot: Number(i.unit_price_paise_snapshot || i.unitPricePaiseSnapshot || 0),
    lineTotalPaise: Number(i.line_total_paise || i.lineTotalPaise || 0),
  });

  const receipts: LiveReceipt[] = rawReceipts.map((r) => ({
    id: String(r.id || ''),
    orderId: String(r.order_id || ''),
    orderNumber: String(r.order_number || ''),
    revision: Number(r.revision || 1),
    shopName: String(r.shop_name || ''),
    shopAddress: String(r.shop_address || ''),
    shopPhone: String(r.shop_phone || ''),
    customerName: String(r.customer_name || ''),
    items: Array.isArray(r.items) ? (r.items as Array<Record<string, unknown>>).map(mapItem) : [],
    subtotalPaise: Number(r.subtotal_paise || 0),
    deliveryChargePaise: Number(r.delivery_charge_paise || 0),
    finalAmountPaise: Number(r.final_amount_paise || 0),
    paymentMethod: String(r.payment_method || 'CASH_ON_DELIVERY') as PaymentMethodCode,
    status: String(r.status || 'PROPOSAL_SENT') as LiveOrderStatus,
    note: String(r.note || ''),
    createdAt: String(r.created_at || ''),
  }));

  return {
    id: String(o.id),
    orderNumber: String(o.order_number || ''),
    customerId: String(o.customer_id || ''),
    storeId: String(o.shop_id || ''),
    storeOwnerId: '',
    shopName: String(o.shop_name || ''),
    customerName: String(o.customer_name || ''),
    customerPhone: String(o.customer_phone || ''),
    deliveryAddress: String(o.delivery_address || ''),
    fulfillmentType: String(o.fulfillment_type) === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
    status: String(o.status || 'PENDING_STORE_REVIEW') as LiveOrderStatus,
    paymentMethod: String(o.payment_method || 'CASH_ON_DELIVERY') as PaymentMethodCode,
    paymentStatus: String(o.payment_status || 'UNPAID') as PaymentStatusCode,
    items: rawItems.map(mapItem),
    subtotalPaise: Number(o.subtotal_paise || 0),
    deliveryChargePaise: Number(o.delivery_charge_paise || 0),
    totalPaise: Number(o.total_paise || 0),
    customerNote: String(o.customer_note || ''),
    proposalNote: String(o.proposal_note || ''),
    rejectionReason: String(o.rejection_reason || ''),
    revisionCount: Number(o.revision_count || 0),
    createdAt: String(o.created_at || ''),
    updatedAt: String(o.updated_at || ''),
    receipts,
    latestReceipt: receipts[0] ?? null,
    payment: rawPay
      ? {
          id: String(rawPay.id || ''),
          orderId: String(rawPay.order_id || ''),
          customerId: String(rawPay.customer_id || ''),
          storeId: String(rawPay.shop_id || ''),
          storeOwnerId: '',
          paymentMethod: String(rawPay.payment_method || 'CASH_ON_DELIVERY') as PaymentMethodCode,
          expectedAmountPaise: Number(rawPay.expected_amount_paise || 0),
          paymentStatus: String(rawPay.payment_status || 'UNPAID') as PaymentStatusCode,
          upiId: String(rawPay.upi_id || ''),
          gatewayReference: String(rawPay.gateway_reference || ''),
          customerMarkedSentAt: rawPay.customer_marked_sent_at ? String(rawPay.customer_marked_sent_at) : null,
          verifiedBy: rawPay.verified_by ? String(rawPay.verified_by) : null,
          verifiedAt: rawPay.verified_at ? String(rawPay.verified_at) : null,
          refundStatus: String(rawPay.refund_status || 'NONE'),
          updatedAt: String(rawPay.updated_at || ''),
        }
      : null,
    events: rawEvents.map((e) => ({
      id: String(e.id || ''),
      orderId: String(e.order_id || ''),
      eventType: String(e.event_type || ''),
      actorId: String(e.actor_id || ''),
      actorRole: String(e.actor_role || ''),
      note: String(e.note || ''),
      createdAt: String(e.created_at || ''),
    })),
    responses: rawResponses.map((r) => ({
      id: String(r.id || ''),
      orderId: String(r.order_id || ''),
      receiptId: String(r.receipt_id || ''),
      customerId: String(r.customer_id || ''),
      responseType: String(r.response_type || 'CONFIRM_ORDER') as CustomerReplyType,
      note: String(r.note || ''),
      createdAt: String(r.created_at || ''),
    })),
  };
}
