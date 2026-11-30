import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Store,
  User,
  Mic,
  MicOff,
  ShoppingBag,
  Bell,
  CheckCircle2,
  Clock,
  ReceiptText,
  CreditCard,
  Package,
  LogOut,
  Plus,
  Minus,
  Download,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { formatPaise, formatLocalTime } from '../api';
import { isFirebaseConfigured } from '../services/firebaseClient';
import { summarizeCompletedRevenue } from '../../server/revenue.js';
import { ParchiSerratedEdge } from './IndianPrimitives';
import {
  getBackendModeLabel,
  completeGoogleProfile,
  registerUserAccount,
  signInUserAccount,
  signInWithGoogleAccount,
  signOutUserAccount,
  subscribeAuthSession,
  subscribeStores,
  subscribeStoreProducts,
  subscribeUserOrders,
  subscribeOrderAuditBundle,
  subscribeNotifications,
  markNotificationRead,
  addStoreProduct,
  updateStoreProduct,
  updateStoreUpiSettings,
  submitCustomerOrder,
  shopkeeperSendProposal,
  shopkeeperRejectOrder,
  customerReplyToReceipt,
  shopkeeperAdvanceFulfillment,
  customerMarkUpiSent,
  shopkeeperVerifyPayment,
  matchVoiceTranscriptToStoreProducts,
  type AccountRole,
  type GoogleProfileDraft,
  type FulfillmentMode,
  type PaymentMethodCode,
  type ProductUser,
  type LiveStore,
  type LiveProduct,
  type LiveOrder,
  type LiveOrderItem,
  type LiveReceipt,
  type LivePayment,
  type LiveOrderEvent,
  type LiveCustomerResponse,
  type LiveNotification,
} from '../services/productService';

const CUSTOMER_APK_URL =
  'https://github.com/ASKCODER15/BolKirana/releases/download/v1.1.4/BolKirana-Customer-v1.1.4.apk';
const DUKAAN_APK_URL =
  'https://github.com/ASKCODER15/BolKirana/releases/download/v1.1.4/BolKirana-Dukaan-v1.1.4.apk';
const REPO_URL = 'https://github.com/ASKCODER15/BolKirana';
const RELEASE_URL = 'https://github.com/ASKCODER15/BolKirana/releases/tag/v1.1.4';

const VOICE_LANGS = [
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'en-IN', label: 'Hinglish / English' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'മലയാളം' },
];

function statusLabel(status: string): string {
  return status.replace(/_/g, ' ');
}

function canCustomerReportUpi(order: Pick<LiveOrder, 'status' | 'paymentMethod'>): boolean {
  return order.paymentMethod === 'UPI' &&
    ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'COMPLETED'].includes(order.status);
}

function canShopkeeperVerifyPayment(order: Pick<LiveOrder, 'status' | 'paymentMethod'>): boolean {
  if (order.paymentMethod === 'UPI') return canCustomerReportUpi(order);
  if (order.paymentMethod === 'PAY_AT_PICKUP') return ['READY_FOR_PICKUP', 'COMPLETED'].includes(order.status);
  return order.paymentMethod === 'CASH_ON_DELIVERY' && order.status === 'COMPLETED';
}

function paymentActionHint(order: Pick<LiveOrder, 'status' | 'paymentMethod'>): string {
  if (order.paymentMethod === 'UDHAAR') return 'Udhaar is store credit; do not mark it as collected here.';
  if (['PENDING_STORE_REVIEW', 'PROPOSAL_SENT', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(order.status)) {
    return 'Payment can be reported or verified after the customer accepts the final receipt.';
  }
  if (order.paymentMethod === 'CASH_ON_DELIVERY') return 'Mark cash collected after delivery is complete.';
  if (order.paymentMethod === 'PAY_AT_PICKUP') return 'Mark cash collected when the customer picks up the order.';
  return '';
}

function statusBadgeClass(status: string): string {
  if (status === 'COMPLETED' || status === 'CONFIRMED' || status === 'VERIFIED_PAID') return 'status-tag status-ready';
  if (status === 'REJECTED' || status === 'CANCELLED') return 'status-tag status-cancelled';
  if (status === 'PROPOSAL_SENT' || status === 'AWAITING_CUSTOMER_CONFIRMATION' || status === 'PENDING_VERIFICATION') {
    return 'status-tag status-preparing';
  }
  return 'status-tag status-pending';
}

export function ProductExperience({ onEnterOfflineDemo }: { onEnterOfflineDemo?: () => void }) {
  const [authReady, setAuthReady] = useState(false);
  const [authRecoveryError, setAuthRecoveryError] = useState('');
  const [retryAuthProfile, setRetryAuthProfile] = useState<() => void>(() => () => {});
  const [user, setUser] = useState<ProductUser | null>(null);
  const [myStore, setMyStore] = useState<LiveStore | null>(null);

  // Auth / Landing modal state
  const [authMode, setAuthMode] = useState<'LANDING' | 'SIGNIN' | 'SIGNUP' | 'GOOGLE_SETUP'>('LANDING');
  const [signupRole, setSignupRole] = useState<AccountRole>('CUSTOMER');
  const [googleDraft, setGoogleDraft] = useState<GoogleProfileDraft | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [storeName, setStoreName] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [upiIdInput, setUpiIdInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  // Shared live data
  const [stores, setStores] = useState<LiveStore[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [products, setProducts] = useState<LiveProduct[]>([]);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [dashboardDataError, setDashboardDataError] = useState('');
  const [notifications, setNotifications] = useState<LiveNotification[]>([]);
  const [showNotifs, setShowNotifs] = useState(false);
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Customer UI state
  const [custTab, setCustTab] = useState<'shop' | 'voice' | 'orders'>('shop');
  const [cart, setCart] = useState<Array<{ product: LiveProduct; quantity: number }>>([]);
  const [fulfillment, setFulfillment] = useState<FulfillmentMode>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodCode>('CASH_ON_DELIVERY');
  const [orderAddress, setOrderAddress] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [voiceLang, setVoiceLang] = useState('hi-IN');
  const [transcript, setTranscript] = useState('');
  const [listening, setListening] = useState(false);
  const [unmatchedVoice, setUnmatchedVoice] = useState<string[]>([]);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const checkoutAttemptRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Shopkeeper UI state
  const [shopTab, setShopTab] = useState<'dashboard' | 'orders' | 'inventory' | 'payments'>('dashboard');
  const [orderFilter, setOrderFilter] = useState<'REVIEW' | 'AWAITING' | 'ACTIVE' | 'CLOSED'>('REVIEW');
  const [newProdName, setNewProdName] = useState('');
  const [newProdLocal, setNewProdLocal] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('Staples');
  const [newProdUnit, setNewProdUnit] = useState('kg');
  const [newProdPrice, setNewProdPrice] = useState('50');
  const [newProdStock, setNewProdStock] = useState('20');
  const [storeUpiDraft, setStoreUpiDraft] = useState('');

  // Active order detail / receipt / proposal drawer
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [auditBundle, setAuditBundle] = useState<{
    receipts: LiveReceipt[];
    payment: LivePayment | null;
    events: LiveOrderEvent[];
    responses: LiveCustomerResponse[];
  }>({ receipts: [], payment: null, events: [], responses: [] });
  const [proposalDraftItems, setProposalDraftItems] = useState<LiveOrderItem[]>([]);
  const [proposalNote, setProposalNote] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [customerReplyNote, setCustomerReplyNote] = useState('');
  const [upiRefInput, setUpiRefInput] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 4200);
  }

  // Subscribe auth session
  useEffect(() => {
    return subscribeAuthSession(({ user: u, store: s, ready, recoveryError, retryProfile }) => {
      setUser(u);
      setMyStore(s);
      setAuthReady(ready);
      setAuthRecoveryError(recoveryError || '');
      setRetryAuthProfile(() => retryProfile || (() => {}));
      if (u?.deliveryAddress) setOrderAddress(u.deliveryAddress);
      if (s?.upiId) setStoreUpiDraft(s.upiId);
    });
  }, []);

  // Subscribe stores
  useEffect(() => {
    return subscribeStores((list) => {
      setStores(list);
      if (!selectedStoreId && list.length > 0) {
        setSelectedStoreId(list[0].id);
      }
      if (user?.role === 'SHOPKEEPER' && user.storeId) {
        const mine = list.find((st) => st.id === user.storeId);
        if (mine) {
          setMyStore(mine);
          setStoreUpiDraft(mine.upiId || '');
        }
      }
    });
  }, [selectedStoreId, user?.role, user?.storeId]);

  const effectiveStoreId = user?.role === 'SHOPKEEPER' ? user.storeId : selectedStoreId;

  // Subscribe products for active store
  useEffect(() => {
    if (!effectiveStoreId) return;
    setProductsLoaded(false);
    return subscribeStoreProducts(effectiveStoreId, (list) => { setProducts(list); setProductsLoaded(true); setDashboardDataError(''); }, (error) => {
      setDashboardDataError(error.message || 'Store products could not be loaded.');
      setProductsLoaded(false);
    });
  }, [effectiveStoreId]);

  // Subscribe real-time orders & notifications for signed-in user
  useEffect(() => {
    if (!user) {
      setOrders([]);
      setNotifications([]);
      setOrdersLoaded(false);
      return;
    }
    setOrdersLoaded(false);
    const u1 = subscribeUserOrders(user, (list) => { setOrders(list); setOrdersLoaded(true); setDashboardDataError(''); }, (error) => {
      setDashboardDataError(error.message || 'Orders could not be loaded.');
      setOrdersLoaded(false);
    });
    const u2 = subscribeNotifications(user, setNotifications);
    return () => {
      u1();
      u2();
    };
  }, [user]);

  const activeOrder = useMemo(
    () => orders.find((o) => o.id === activeOrderId) ?? null,
    [orders, activeOrderId]
  );

  // Subscribe order audit bundle (receipts, payment, events, responses) when opening an order
  useEffect(() => {
    if (!activeOrderId) return;
    return subscribeOrderAuditBundle(activeOrderId, setAuditBundle);
  }, [activeOrderId]);

  useEffect(() => {
    if (activeOrder) {
      setProposalDraftItems(activeOrder.items.map((it) => ({ ...it })));
      setProposalNote(activeOrder.proposalNote || '');
      setRejectReason('');
      setCustomerReplyNote('');
    }
  }, [activeOrder?.id, activeOrder?.revisionCount]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      if (authMode === 'SIGNUP') {
        const res = await registerUserAccount({
          email,
          password,
          displayName,
          phone,
          role: signupRole,
          deliveryAddress,
          storeName,
          storeAddress,
          upiId: upiIdInput,
        });
        setUser(res.user);
        setMyStore(res.store);
        notify(`Welcome ${res.user.displayName}! Account created.`);
      } else {
        const res = await signInUserAccount(email, password);
        setUser(res.user);
        setMyStore(res.store);
        notify(`Signed in as ${res.user.displayName}`);
      }
      setAuthMode('LANDING');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    setAuthError('');
    setGoogleBusy(true);
    try {
      const res = await signInWithGoogleAccount(signupRole);
      if (res.kind === 'profile') {
        setUser(res.user);
        setMyStore(res.store);
        notify(`Signed in as ${res.user.displayName}`);
        setAuthMode('LANDING');
        return;
      }
      setGoogleDraft(res.draft);
      setDisplayName(res.draft.displayName);
      setEmail(res.draft.email);
      setPassword('');
      setAuthMode('GOOGLE_SETUP');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setGoogleBusy(false);
    }
  }

  async function handleGoogleProfileSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!googleDraft) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await completeGoogleProfile(googleDraft, {
        displayName,
        phone,
        deliveryAddress,
        storeName,
        storeAddress,
        upiId: upiIdInput,
      });
      setUser(res.user);
      setMyStore(res.store);
      notify(`Welcome ${res.user.displayName}! Google profile created.`);
      setGoogleDraft(null);
      setAuthMode('LANDING');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google profile setup failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function cancelGoogleSetup() {
    try {
      await signOutUserAccount();
    } catch {
      // ignore cancellation cleanup errors
    }
    setGoogleDraft(null);
    setPassword('');
    setAuthError('');
    setAuthMode('LANDING');
  }

  function updateCart(prod: LiveProduct, delta: number) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === prod.id);
      if (idx === -1) {
        return delta > 0 ? [...prev, { product: prod, quantity: Math.min(delta, prod.stockQuantity) }] : prev;
      }
      const next = Number((prev[idx].quantity + delta).toFixed(2));
      if (next <= 0) return prev.filter((_, i) => i !== idx);
      const copy = [...prev];
      copy[idx] = { product: prod, quantity: Math.min(next, prod.stockQuantity) };
      return copy;
    });
  }

  function startBrowserVoice() {
    const SR =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg('Browser speech recognition is unavailable here. Type your grocery list below and tap Match Store Products.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = voiceLang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListening(true);
      setErrorMsg('');
      rec.onresult = (ev: any) => {
        const spoken = String(ev?.results?.[0]?.[0]?.transcript || '');
        if (spoken) setTranscript(spoken);
        setListening(false);
      };
      rec.onerror = () => {
        setListening(false);
        setErrorMsg('Could not capture microphone audio. You can type your grocery list below.');
      };
      rec.onend = () => setListening(false);
      rec.start();
    } catch {
      setListening(false);
    }
  }

  function handleMatchVoice() {
    if (!transcript.trim()) return;
    const { matched, unmatchedSegments } = matchVoiceTranscriptToStoreProducts(transcript, products);
    setUnmatchedVoice(unmatchedSegments);
    if (matched.length === 0) {
      setErrorMsg('No store products matched. Try e.g. "2 kg basmati rice, 1 kg chini, 2 packet doodh".');
      return;
    }
    setErrorMsg('');
    setCart((prev) => {
      const map = new Map(prev.map((c) => [c.product.id, { ...c }]));
      for (const m of matched) {
        const ex = map.get(m.product.id);
        if (ex) ex.quantity = Math.min(m.product.stockQuantity, Number((ex.quantity + m.quantity).toFixed(2)));
        else map.set(m.product.id, { product: m.product, quantity: m.quantity });
      }
      return Array.from(map.values());
    });
    notify(`Matched ${matched.length} store item(s) into your basket.`);
  }

  async function handleSubmitOrder() {
    if (!user) return;
    const store = stores.find((s) => s.id === selectedStoreId);
    if (!store) {
      setErrorMsg('Please select a neighbourhood store first.');
      return;
    }
    if (fulfillment === 'DELIVERY' && !orderAddress.trim()) {
      setErrorMsg('Please enter your delivery address.');
      return;
    }
    setSubmittingOrder(true);
    setErrorMsg('');
    try {
      const fingerprint = JSON.stringify({
        uid: user.uid,
        storeId: store.id,
        fulfillment,
        paymentMethod,
        address: orderAddress.trim(),
        items: cart.map(({ product, quantity }) => [product.id, quantity]).sort(([a], [b]) => String(a).localeCompare(String(b))),
      });
      let attempt = checkoutAttemptRef.current?.fingerprint === fingerprint ? checkoutAttemptRef.current : null;
      if (!attempt && typeof window !== 'undefined') {
        try {
          const saved = JSON.parse(window.localStorage.getItem('bolkirana-checkout-attempt') || 'null') as { fingerprint?: string; key?: string } | null;
          if (saved?.fingerprint === fingerprint && saved.key) attempt = { fingerprint, key: saved.key };
        } catch { /* Start a fresh attempt when local attempt data is unreadable. */ }
      }
      if (!attempt) attempt = { fingerprint, key: `web_${crypto.randomUUID()}` };
      checkoutAttemptRef.current = attempt;
      try { window.localStorage.setItem('bolkirana-checkout-attempt', JSON.stringify(attempt)); } catch { /* In-memory idempotency remains active. */ }
      const created = await submitCustomerOrder(user, store, {
        items: cart,
        fulfillmentType: fulfillment,
        paymentMethod,
        deliveryAddress: orderAddress.trim(),
        customerNote: orderNote.trim(),
        idempotencyKey: attempt.key,
      });
      checkoutAttemptRef.current = null;
      try { window.localStorage.removeItem('bolkirana-checkout-attempt'); } catch { /* no-op */ }
      setCart([]);
      setOrderNote('');
      setCustTab('orders');
      setActiveOrderId(created.id);
      notify(`Order ${created.orderNumber} sent to ${store.name} for review.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Order submission failed.');
    } finally {
      setSubmittingOrder(false);
    }
  }

  const unreadCount = notifications.filter((n) => !n.read).length;

  if (!authReady) {
    return (
      <div className="prod-shell">
        <div className="prod-card" style={{ maxWidth: 460, margin: '4rem auto', textAlign: 'center' }}>
          {authRecoveryError ? (
            <>
              <p role="alert" className="prod-error">{authRecoveryError}</p>
              <button type="button" className="btn-primary" onClick={retryAuthProfile}>Retry profile loading</button>
            </>
          ) : (
            <>
              <RefreshCw size={22} className="spin-icon" />
              <p style={{ marginTop: 8 }}>Loading BolKirana workspace…</p>
            </>
          )}
        </div>
      </div>
    );
  }

  // ==================== SCREEN 01: LANDING PAGE & AUTH ====================
  if (!user) {
    return (
      <div className="prod-shell">
        <header className="prod-topbar">
          <div className="prod-brand">
            <img src="/assets/bolkirana-customer-256.png" alt="BolKirana" className="prod-mark" />
            <div>
              <strong style={{ fontSize: '1.1rem' }}>BolKirana</strong>
              <div className="prod-sub">{getBackendModeLabel()}</div>
            </div>
          </div>
          <div className="prod-top-actions">
            <a href={CUSTOMER_APK_URL} className="btn-secondary btn-compact" target="_blank" rel="noreferrer">
              <Download size={14} /> Customer APK
            </a>
            <a href={DUKAAN_APK_URL} className="btn-secondary btn-compact" target="_blank" rel="noreferrer">
              <Download size={14} /> Dukaan APK
            </a>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => {
                setAuthMode('SIGNIN');
                setAuthError('');
              }}
            >
              Sign In
            </button>
            <button
              type="button"
              className="btn-primary btn-compact"
              onClick={() => {
                setAuthMode('SIGNUP');
                setAuthError('');
              }}
            >
              Create Account
            </button>
          </div>
        </header>

        <main className="prod-main">
          {authMode === 'LANDING' ? (
            <>
              <section className="prod-hero">
                <div className="prod-hero-copy">
                  <span className="prod-pill">
                    <Sparkles size={13} /> India-First Voice Kirana Marketplace
                  </span>
                  <h1>Speak your grocery list. Your neighbourhood kirana packs it fresh.</h1>
                  <p>
                    Real Customer and Shopkeeper accounts connected to one live database. Send voice or basket orders,
                    review shopkeeper item proposals and Kirana Parchi receipts, reply before packing, and track verified
                    Cash on Delivery or UPI payments.
                  </p>
                  <div className="prod-role-grid">
                    <div className="prod-role-card customer-accent">
                      <div className="prod-role-head">
                        <User size={20} color="#C84312" />
                        <h2>Customer App (Browser)</h2>
                      </div>
                      <p>Order in Hindi, Marathi, Hinglish, Tamil, Telugu, Kannada, Malayalam or English, review store receipts, and track delivery live — no APK download needed.</p>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => {
                          setSignupRole('CUSTOMER');
                          setAuthMode('SIGNUP');
                          setAuthError('');
                        }}
                      >
                        Use Customer App in Browser
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        onClick={() => {
                          setSignupRole('CUSTOMER');
                          setAuthMode('SIGNIN');
                          setAuthError('');
                        }}
                      >
                        Already registered? Customer Sign In
                      </button>
                    </div>

                    <div className="prod-role-card shop-accent">
                      <div className="prod-role-head">
                        <Store size={20} color="#0F5438" />
                        <h2>Shopkeeper Dashboard (Browser)</h2>
                      </div>
                      <p>Receive live customer orders, edit quantities or substitute out-of-stock items, send Kirana Parchi receipts, and verify COD/UPI payments directly in your browser.</p>
                      <button
                        type="button"
                        className="btn-shop"
                        onClick={() => {
                          setSignupRole('SHOPKEEPER');
                          setAuthMode('SIGNUP');
                          setAuthError('');
                        }}
                      >
                        Use Shopkeeper Dashboard in Browser
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        onClick={() => {
                          setSignupRole('SHOPKEEPER');
                          setAuthMode('SIGNIN');
                          setAuthError('');
                        }}
                      >
                        Already have a store? Shopkeeper Sign In
                      </button>
                    </div>
                  </div>
                </div>
                <div className="prod-hero-art">
                  <img src="/assets/kirana-hero.jpg" alt="Indian neighbourhood kirana store" />
                </div>
              </section>

              <section className="prod-download-strip" aria-labelledby="prototype-title">
                <div className="prototype-head">
                  <div>
                    <strong id="prototype-title">BolKirana Prototype</strong>
                    <p className="prod-sub">
                      Native Android builds for the live Firebase backend — no laptop server required.
                    </p>
                  </div>
                  <div className="prod-top-actions">
                    <a href={REPO_URL} className="btn-secondary btn-compact" target="_blank" rel="noreferrer">
                      GitHub Repository
                    </a>
                    <a href={RELEASE_URL} className="btn-secondary btn-compact" target="_blank" rel="noreferrer">
                      GitHub Release
                    </a>
                    {onEnterOfflineDemo && (
                      <button type="button" className="btn-secondary btn-compact" onClick={onEnterOfflineDemo}>
                        Try Offline Hackathon Demo
                      </button>
                    )}
                  </div>
                </div>
                <div className="prototype-app-grid">
                  <article className="prototype-app-card customer-accent">
                    <img src="/assets/bolkirana-customer-256.png" alt="BolKirana Customer logo" />
                    <div>
                      <h3>BolKirana Customer app</h3>
                      <p>
                        Speak or type a grocery order in Indian languages, review store proposals and Kirana Parchi receipts, and track delivery.
                      </p>
                      <a href={CUSTOMER_APK_URL} className="btn-primary btn-compact" target="_blank" rel="noreferrer">
                        <Download size={14} /> Customer APK (v1.1.4)
                      </a>
                    </div>
                  </article>
                  <article className="prototype-app-card shop-accent">
                    <img src="/assets/bolkirana-dukaan-256.png" alt="BolKirana Dukaan logo" />
                    <div>
                      <h3>BolKirana Dukaan app</h3>
                      <p>
                        Receive live orders, adjust quantities, send receipts, verify COD/UPI payments, and manage stock and udhaar.
                      </p>
                      <a href={DUKAAN_APK_URL} className="btn-shop btn-compact" target="_blank" rel="noreferrer">
                        <Download size={14} /> Dukaan APK (v1.1.4)
                      </a>
                    </div>
                  </article>
                </div>
              </section>
            </>
          ) : (
            <section className="prod-auth-card">
              <div className="order-head">
                <h2>
                  {authMode === 'GOOGLE_SETUP'
                    ? 'Complete Your Google Profile'
                    : authMode === 'SIGNIN'
                      ? 'Sign In to BolKirana'
                      : 'Create Your BolKirana Account'}
                </h2>
                <button
                  type="button"
                  className="btn-secondary btn-compact"
                  onClick={() => (authMode === 'GOOGLE_SETUP' ? void cancelGoogleSetup() : setAuthMode('LANDING'))}
                >
                  Back
                </button>
              </div>
              {authError && <div className="prod-error">{authError}</div>}

              {authMode === 'GOOGLE_SETUP' && googleDraft && (
                <p className="prod-sub" style={{ marginBottom: 12 }}>
                  Google account: <strong>{googleDraft.email}</strong>
                </p>
              )}

              {isFirebaseConfigured && authMode !== 'GOOGLE_SETUP' && (
                <div style={{ marginBottom: 14, paddingBottom: 14, borderBottom: '1px solid var(--color-border)' }}>
                  <p className="prod-sub" style={{ marginBottom: 8 }}>
                    Continue as
                  </p>
                  <div className="prod-seg" style={{ marginBottom: 10 }}>
                    <button
                      type="button"
                      className={signupRole === 'CUSTOMER' ? 'seg-active-cust' : 'seg-idle'}
                      onClick={() => setSignupRole('CUSTOMER')}
                    >
                      <User size={15} /> Customer
                    </button>
                    <button
                      type="button"
                      className={signupRole === 'SHOPKEEPER' ? 'seg-active-shop' : 'seg-idle'}
                      onClick={() => setSignupRole('SHOPKEEPER')}
                    >
                      <Store size={15} /> Shopkeeper
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void handleGoogleSignIn()}
                    disabled={authBusy || googleBusy}
                  >
                    {googleBusy
                      ? 'Opening Google…'
                      : `Continue with Google as ${signupRole === 'SHOPKEEPER' ? 'Shopkeeper' : 'Customer'}`}
                  </button>
                </div>
              )}

              <form
                onSubmit={authMode === 'GOOGLE_SETUP' ? handleGoogleProfileSubmit : handleAuthSubmit}
                className="prod-form"
              >
                {(authMode === 'SIGNUP' || authMode === 'GOOGLE_SETUP') && (
                  <>
                    {authMode === 'GOOGLE_SETUP' ? (
                      <p className="prod-sub" style={{ marginBottom: 10 }}>
                        Account type:{' '}
                        <strong>{googleDraft?.role === 'SHOPKEEPER' ? 'Shopkeeper' : 'Customer'}</strong> — fixed at first sign-in
                      </p>
                    ) : (
                      <div className="prod-seg">
                        <button
                          type="button"
                          className={signupRole === 'CUSTOMER' ? 'seg-active-cust' : 'seg-idle'}
                          onClick={() => setSignupRole('CUSTOMER')}
                        >
                          <User size={15} /> Customer
                        </button>
                        <button
                          type="button"
                          className={signupRole === 'SHOPKEEPER' ? 'seg-active-shop' : 'seg-idle'}
                          onClick={() => setSignupRole('SHOPKEEPER')}
                        >
                          <Store size={15} /> Shopkeeper
                        </button>
                      </div>
                    )}
                    <label>
                      Full Name
                      <input
                        className="field-input"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={signupRole === 'SHOPKEEPER' ? 'e.g. Rajesh Sharma' : 'e.g. Ananya Verma'}
                      />
                    </label>
                    <label>
                      Phone Number
                      <input
                        className="field-input"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98200 12345"
                      />
                    </label>
                    {signupRole === 'CUSTOMER' ? (
                      <label>
                        Delivery Address
                        <input
                          className="field-input"
                          value={deliveryAddress}
                          onChange={(e) => setDeliveryAddress(e.target.value)}
                          placeholder="Flat 302, Green Park Residency, Pune"
                        />
                      </label>
                    ) : (
                      <>
                        <label>
                          Kirana Store Name
                          <input
                            className="field-input"
                            required
                            value={storeName}
                            onChange={(e) => setStoreName(e.target.value)}
                            placeholder="e.g. Sharma Kirana & General Store"
                          />
                        </label>
                        <label>
                          Store Address
                          <input
                            className="field-input"
                            required
                            value={storeAddress}
                            onChange={(e) => setStoreAddress(e.target.value)}
                            placeholder="Shop 12, Main Market, Kothrud"
                          />
                        </label>
                        <label>
                          Store UPI ID (Optional — for manual UPI verification)
                          <input
                            className="field-input"
                            value={upiIdInput}
                            onChange={(e) => setUpiIdInput(e.target.value)}
                            placeholder="e.g. sharmakirana@upi"
                          />
                        </label>
                      </>
                    )}
                  </>
                )}

                {authMode !== 'GOOGLE_SETUP' && (
                  <>
                    <label>
                      Email Address
                      <input
                        className="field-input"
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                      />
                    </label>
                    <label>
                      Password (min 6 characters)
                      <input
                        className="field-input"
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••"
                      />
                    </label>
                  </>
                )}

                <button
                  type="submit"
                  className={
                    (authMode === 'SIGNUP' || authMode === 'GOOGLE_SETUP') &&
                    (authMode === 'GOOGLE_SETUP' ? googleDraft?.role : signupRole) === 'SHOPKEEPER'
                      ? 'btn-shop'
                      : 'btn-primary'
                  }
                  disabled={authBusy}
                >
                  {authBusy
                    ? 'Please wait…'
                    : authMode === 'GOOGLE_SETUP'
                      ? 'Complete profile & continue'
                      : authMode === 'SIGNIN'
                        ? 'Sign In'
                        : `Create ${signupRole === 'SHOPKEEPER' ? 'Shopkeeper' : 'Customer'} Account`}
                </button>
                {authMode === 'GOOGLE_SETUP' && (
                  <button type="button" className="link-btn" onClick={() => void cancelGoogleSetup()}>
                    Cancel Google sign-in
                  </button>
                )}
              </form>

              {authMode !== 'GOOGLE_SETUP' && (
              <p className="prod-sub" style={{ textAlign: 'center', marginTop: 12 }}>
                {authMode === 'SIGNIN' ? (
                  <>
                    New to BolKirana?{' '}
                    <button type="button" className="link-btn" onClick={() => setAuthMode('SIGNUP')}>
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button type="button" className="link-btn" onClick={() => setAuthMode('SIGNIN')}>
                      Sign in
                    </button>
                  </>
                )}
              </p>
              )}
            </section>
          )}
        </main>
      </div>
    );
  }

  // ==================== SHARED SIGNED-IN HEADER ====================
  const cartSubtotalPaise = cart.reduce((s, c) => s + Math.round(c.quantity * c.product.pricePaise), 0);
  const cartDeliveryPaise = fulfillment === 'DELIVERY' ? 2000 : 0;
  const cartTotalPaise = cartSubtotalPaise + cartDeliveryPaise;

  const filteredShopOrders = orders.filter((o) => {
    if (orderFilter === 'REVIEW') return o.status === 'PENDING_STORE_REVIEW';
    if (orderFilter === 'AWAITING') return o.status === 'AWAITING_CUSTOMER_CONFIRMATION' || o.status === 'PROPOSAL_SENT';
    if (orderFilter === 'ACTIVE') return ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(o.status);
    return ['COMPLETED', 'REJECTED', 'CANCELLED'].includes(o.status);
  });

  const shopRevenue = summarizeCompletedRevenue(orders, new Date().toISOString().slice(0, 7));
  const shopVerifiedSalesPaise = shopRevenue.verifiedPaid;
  const shopReviewOrders = orders.filter((order) => order.status === 'PENDING_STORE_REVIEW');
  const shopActiveOrders = orders.filter((order) => ['CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(order.status));
  const shopCompletedOrders = orders.filter((order) => order.status === 'COMPLETED');
  const pendingPaymentVerification = orders.filter((order) => order.paymentStatus === 'PENDING_VERIFICATION');
  const lowStockProducts = products.filter((product) => Math.max(0, product.stockQuantity - product.reservedQuantity) <= product.lowStockThreshold);
  const recentOrders = orders.slice(0, 5);
  const dashboardLoading = !ordersLoaded || !productsLoaded;

  return (
    <div className="prod-shell">
      <header className="prod-topbar">
        <div className="prod-brand">
          <img src="/assets/bolkirana-customer-256.png" alt="BolKirana" className="prod-mark" />
          <div>
            <strong>{user.role === 'SHOPKEEPER' ? myStore?.name || 'BolKirana Dukaan' : 'BolKirana'}</strong>
            <div className="prod-sub">
              {user.displayName} · {user.role} · {getBackendModeLabel()}
            </div>
          </div>
        </div>
        <div className="prod-top-actions">
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => setShowNotifs((v) => !v)}
            aria-label="Notifications"
          >
            <Bell size={15} /> {unreadCount > 0 ? `${unreadCount} new` : 'Alerts'}
          </button>
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => {
              setActiveOrderId(null);
              setUser(null);
              setMyStore(null);
              setEmail('');
              setPassword('');
              setDisplayName('');
              setPhone('');
              setDeliveryAddress('');
              setStoreName('');
              setStoreAddress('');
              setUpiIdInput('');
              void signOutUserAccount();
            }}
          >
            <LogOut size={15} /> Sign Out
          </button>
        </div>
      </header>

      {toast && <div className="prod-toast">{toast}</div>}
      {errorMsg && <div className="prod-error" style={{ maxWidth: 1120, margin: '10px auto 0' }}>{errorMsg}</div>}

      {showNotifs && (
        <div className="prod-notif-panel">
          <div className="order-head">
            <strong>Live Notifications ({unreadCount} unread)</strong>
            <button type="button" className="btn-secondary btn-compact" onClick={() => setShowNotifs(false)}>
              Close
            </button>
          </div>
          {notifications.length === 0 ? (
            <p className="prod-sub">No notifications yet.</p>
          ) : (
            notifications.slice(0, 12).map((n) => (
              <div key={n.id} className={`prod-notif-row ${n.read ? 'read' : 'unread'}`}>
                <div>
                  <strong>{n.title}</strong>
                  <div className="prod-sub">{n.body}</div>
                </div>
                <div className="prod-top-actions">
                  {n.orderId && (
                    <button
                      type="button"
                      className="btn-secondary btn-compact"
                      onClick={() => {
                        setActiveOrderId(n.orderId);
                        setShowNotifs(false);
                        if (user.role === 'CUSTOMER') setCustTab('orders');
                        else setShopTab('orders');
                      }}
                    >
                      Open
                    </button>
                  )}
                  {!n.read && (
                    <button type="button" className="link-btn" onClick={() => void markNotificationRead(n.id)}>
                      Mark read
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <main className="prod-main">
        {/* ==================== CUSTOMER WORKSPACE ==================== */}
        {user.role === 'CUSTOMER' && (
          <>
            <nav className="prod-tabs">
              <button type="button" className={custTab === 'shop' ? 'tab-on-cust' : 'tab-off'} onClick={() => setCustTab('shop')}>
                <Store size={15} /> Stores &amp; Shelf ({cart.length})
              </button>
              <button type="button" className={custTab === 'voice' ? 'tab-on-cust' : 'tab-off'} onClick={() => setCustTab('voice')}>
                <Mic size={15} /> Voice Order
              </button>
              <button type="button" className={custTab === 'orders' ? 'tab-on-cust' : 'tab-off'} onClick={() => setCustTab('orders')}>
                <ReceiptText size={15} /> My Orders &amp; Receipts ({orders.length})
              </button>
            </nav>

            {custTab === 'shop' && (
              <div className="prod-two-col">
                <div className="prod-col-main">
                  <div className="prod-card">
                    <h3>1. Select a Neighbourhood Kirana Store ({stores.length})</h3>
                    {stores.length === 0 ? (
                      <p className="prod-sub">
                        No stores registered yet. Register a Shopkeeper account in another tab or browser to list your kirana store!
                      </p>
                    ) : (
                      <div className="prod-store-grid">
                        {stores.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className={`prod-store-btn ${selectedStoreId === s.id ? 'selected' : ''}`}
                            onClick={() => {
                              setSelectedStoreId(s.id);
                              setCart([]);
                            }}
                          >
                            <strong>{s.name}</strong>
                            <span className="prod-sub">{s.address} · {s.distanceText}</span>
                            {s.upiId && <span className="prod-sub">UPI: {s.upiId}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="prod-card">
                    <div className="order-head">
                      <h3>2. Live Store Shelf ({products.length})</h3>
                      <button type="button" className="btn-secondary btn-compact" onClick={() => setCustTab('voice')}>
                        <Mic size={14} /> Speak Grocery List
                      </button>
                    </div>
                    {products.length === 0 ? (
                      <p className="prod-sub">Select a store above to browse live items and prices.</p>
                    ) : (
                      <div className="prod-shelf-grid">
                        {products.map((p) => {
                          const inCart = cart.find((c) => c.product.id === p.id);
                          const avail = Math.max(0, p.stockQuantity - p.reservedQuantity);
                          return (
                            <div key={p.id} className="prod-item-card">
                              <div>
                                <strong>{p.name}</strong>
                                {p.localName && <div className="prod-sub">{p.localName}</div>}
                                <div className="prod-sub">
                                  {formatPaise(p.pricePaise)} / {p.unit} · Stock: {avail} {p.unit}
                                </div>
                              </div>
                              {avail <= 0 || !p.isAvailable ? (
                                <span className="status-tag status-cancelled">Out of stock</span>
                              ) : inCart ? (
                                <div className="prod-stepper">
                                  <button type="button" onClick={() => updateCart(p, -1)}><Minus size={14} /></button>
                                  <span>{inCart.quantity} {p.unit}</span>
                                  <button type="button" onClick={() => updateCart(p, 1)}><Plus size={14} /></button>
                                </div>
                              ) : (
                                <button type="button" className="btn-secondary btn-compact" onClick={() => updateCart(p, 1)}>
                                  + Add
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Order Confirmation Sidebar (Screen 05) */}
                <aside className="prod-card prod-checkout-box">
                  <h3><ShoppingBag size={17} /> Order Confirmation</h3>
                  {cart.length === 0 ? (
                    <p className="prod-sub">Add items from the shelf or speak your grocery list.</p>
                  ) : (
                    <>
                      <ul className="prod-cart-list">
                        {cart.map((c) => (
                          <li key={c.product.id}>
                            <span>{c.product.name} ({c.quantity} {c.product.unit})</span>
                            <strong>{formatPaise(Math.round(c.quantity * c.product.pricePaise))}</strong>
                          </li>
                        ))}
                      </ul>
                      <div className="prod-seg">
                        <button
                          type="button"
                          className={fulfillment === 'PICKUP' ? 'seg-active-cust' : 'seg-idle'}
                          onClick={() => setFulfillment('PICKUP')}
                        >
                          Self Pickup (₹0)
                        </button>
                        <button
                          type="button"
                          className={fulfillment === 'DELIVERY' ? 'seg-active-cust' : 'seg-idle'}
                          onClick={() => setFulfillment('DELIVERY')}
                        >
                          Delivery (₹20)
                        </button>
                      </div>
                      {fulfillment === 'DELIVERY' && (
                        <input
                          className="field-input"
                          value={orderAddress}
                          onChange={(e) => setOrderAddress(e.target.value)}
                          placeholder="Enter delivery address"
                        />
                      )}
                      <label className="prod-sub">
                        Payment Method
                        <select
                          className="field-input"
                          value={paymentMethod}
                          onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodCode)}
                        >
                          <option value="CASH_ON_DELIVERY">Cash on Delivery (Unpaid until collected)</option>
                          <option value="PAY_AT_PICKUP">Pay at Pickup (Cash at counter)</option>
                          <option value="UPI">UPI (Verify with shopkeeper)</option>
                          <option value="UDHAAR">Udhaar / Khata</option>
                        </select>
                      </label>
                      <input
                        className="field-input"
                        value={orderNote}
                        onChange={(e) => setOrderNote(e.target.value)}
                        placeholder="Optional note (e.g. fresh milk packet)"
                      />
                      <div className="prod-totals">
                        <div><span>Subtotal</span><span>{formatPaise(cartSubtotalPaise)}</span></div>
                        <div><span>Delivery</span><span>{formatPaise(cartDeliveryPaise)}</span></div>
                        <div className="grand"><span>Estimated Total</span><strong>{formatPaise(cartTotalPaise)}</strong></div>
                      </div>
                      <p className="prod-notice">
                        Order starts as <strong>PENDING_STORE_REVIEW</strong>. The shopkeeper will review stock &amp; send a Kirana Parchi receipt for your explicit confirmation.
                      </p>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={submittingOrder}
                        onClick={() => void handleSubmitOrder()}
                      >
                        {submittingOrder ? 'Sending order…' : 'Send Order for Store Review'}
                      </button>
                    </>
                  )}
                </aside>
              </div>
            )}

            {custTab === 'voice' && (
              <div className="prod-card" style={{ maxWidth: 720, margin: '0 auto' }}>
                <h3>Voice Grocery Ordering (7 Indian Languages + Hinglish)</h3>
                <div className="prod-chip-row">
                  {VOICE_LANGS.map((l) => (
                    <button
                      key={l.code}
                      type="button"
                      className={`prod-chip ${voiceLang === l.code ? 'active' : ''}`}
                      onClick={() => setVoiceLang(l.code)}
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', margin: '12px 0' }}>
                  <button type="button" className="btn-primary" onClick={startBrowserVoice}>
                    {listening ? <MicOff size={16} /> : <Mic size={16} />}
                    {listening ? 'Listening…' : 'Tap to Speak'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setTranscript('Bhaiya 2 kilo basmati chawal, 1 kilo chini aur 2 packet doodh bhej dena')}
                  >
                    Try Hinglish Sample
                  </button>
                </div>
                <textarea
                  className="field-input"
                  rows={3}
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder='Speak or type e.g. "2 kg basmati rice, 1 kg chini, 2 packet doodh"'
                />
                <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                  <button type="button" className="btn-primary" onClick={handleMatchVoice}>
                    Match Store Products
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setCustTab('shop')}>
                    Review Basket ({cart.length})
                  </button>
                </div>
                {unmatchedVoice.length > 0 && (
                  <p className="prod-notice" style={{ marginTop: 10 }}>
                    Could not match: {unmatchedVoice.join(', ')}
                  </p>
                )}
              </div>
            )}

            {custTab === 'orders' && (
              <div className="prod-two-col">
                <div className="prod-col-main">
                  <div className="prod-card">
                    <h3>Your Orders ({orders.length})</h3>
                    {orders.length === 0 ? (
                      <p className="prod-sub">You haven't placed any orders yet.</p>
                    ) : (
                      <div className="prod-order-list">
                        {orders.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            className={`prod-order-row ${activeOrderId === o.id ? 'active' : ''}`}
                            onClick={() => setActiveOrderId(o.id)}
                          >
                            <div className="order-head">
                              <strong>{o.orderNumber} · {o.shopName}</strong>
                              <span className={statusBadgeClass(o.status)}>{statusLabel(o.status)}</span>
                            </div>
                            <div className="order-head prod-sub">
                              <span>{o.items.length} item(s) · {formatPaise(o.totalPaise)}</span>
                              <span className={statusBadgeClass(o.paymentStatus)}>
                                {o.paymentMethod.replace(/_/g, ' ')}: {statusLabel(o.paymentStatus)}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Screens 06 & 07: Customer Receipt, Reply Actions & Live Order Tracking */}
                <aside className="prod-col-side">
                  {!activeOrder ? (
                    <div className="prod-card">
                      <p className="prod-sub">Select an order to view its Kirana Parchi receipt, respond to store proposals, or track status.</p>
                    </div>
                  ) : (
                    <div className="prod-card">
                      <ParchiSerratedEdge />
                      <div className="order-head" style={{ marginTop: 8 }}>
                        <div>
                          <h3>Kirana Parchi · {activeOrder.orderNumber}</h3>
                          <div className="prod-sub">{activeOrder.shopName} · {formatLocalTime(activeOrder.createdAt)}</div>
                        </div>
                        <span className={statusBadgeClass(activeOrder.status)}>{statusLabel(activeOrder.status)}</span>
                      </div>

                      {activeOrder.proposalNote && (
                        <div className="prod-proposal-banner">
                          <AlertTriangle size={15} />
                          <div>
                            <strong>Store Proposal Note (Rev #{activeOrder.revisionCount}):</strong> {activeOrder.proposalNote}
                          </div>
                        </div>
                      )}
                      {activeOrder.rejectionReason && (
                        <div className="prod-error">Rejected by store: {activeOrder.rejectionReason}</div>
                      )}

                      <ul className="prod-cart-list">
                        {(auditBundle.receipts[0]?.items || activeOrder.items).map((it, idx) => (
                          <li key={`${it.productId}_${idx}`}>
                            <span>
                              {it.productNameSnapshot} ({it.quantity} {it.unitSnapshot} × {formatPaise(it.unitPricePaiseSnapshot)})
                            </span>
                            <strong>{formatPaise(it.lineTotalPaise)}</strong>
                          </li>
                        ))}
                      </ul>

                      <div className="prod-totals">
                        <div><span>Subtotal</span><span>{formatPaise(activeOrder.subtotalPaise)}</span></div>
                        <div><span>Delivery</span><span>{formatPaise(activeOrder.deliveryChargePaise)}</span></div>
                        <div className="grand"><span>Final Amount</span><strong>{formatPaise(activeOrder.totalPaise)}</strong></div>
                      </div>

                      {/* Explicit Customer Response Box (Screen 06) */}
                      {(activeOrder.status === 'AWAITING_CUSTOMER_CONFIRMATION' || activeOrder.status === 'PROPOSAL_SENT') && (
                        <div className="prod-reply-box">
                          <strong>Your Response Required</strong>
                          <p className="prod-sub">
                            Opening this receipt does NOT approve the order. Choose an explicit response below:
                          </p>
                          <input
                            className="field-input"
                            value={customerReplyNote}
                            onChange={(e) => setCustomerReplyNote(e.target.value)}
                            placeholder="Optional note or requested changes..."
                          />
                          <div className="prod-btn-stack">
                            <button
                              type="button"
                              className="btn-shop"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await customerReplyToReceipt(
                                    user,
                                    activeOrder,
                                    activeOrder.status === 'PROPOSAL_SENT' ? 'ACCEPT_PROPOSED_CHANGES' : 'CONFIRM_ORDER',
                                    customerReplyNote
                                  );
                                  notify('Order confirmed! Sent to store for packing.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              <CheckCircle2 size={15} />
                              {activeOrder.status === 'PROPOSAL_SENT' ? 'Accept Proposed Changes & Confirm' : 'Confirm Order'}
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await customerReplyToReceipt(
                                    user,
                                    activeOrder,
                                    'REQUEST_CHANGES',
                                    customerReplyNote || 'Please adjust items'
                                  );
                                  notify('Change request sent back to the shopkeeper.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Request Changes
                            </button>
                            <button
                              type="button"
                              className="btn-danger"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await customerReplyToReceipt(user, activeOrder, 'CANCEL_ORDER', customerReplyNote);
                                  notify('Order cancelled.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Cancel Order
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Payment Card */}
                      <div className="prod-payment-box">
                        <div className="order-head">
                          <strong><CreditCard size={15} /> Payment ({activeOrder.paymentMethod.replace(/_/g, ' ')})</strong>
                          <span className={statusBadgeClass(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus)}>
                            {statusLabel(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus)}
                          </span>
                        </div>
                        {activeOrder.paymentMethod === 'UPI' && (auditBundle.payment?.paymentStatus || activeOrder.paymentStatus) === 'UNPAID' && canCustomerReportUpi(activeOrder) && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                            <div className="prod-sub">
                              Pay <strong>{formatPaise(activeOrder.totalPaise)}</strong> to store UPI ID:{' '}
                              <strong>{auditBundle.payment?.upiId || 'Ask shopkeeper'}</strong>
                            </div>
                            <input
                              className="field-input"
                              value={upiRefInput}
                              onChange={(e) => setUpiRefInput(e.target.value)}
                              placeholder="Optional UPI UTR / reference number"
                            />
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await customerMarkUpiSent(user, activeOrder, upiRefInput);
                                  notify('Marked pending verification — shopkeeper must verify receipt.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              I Have Sent UPI (Request Shopkeeper Verification)
                            </button>
                          </div>
                        )}
                        {activeOrder.paymentMethod === 'UPI' && (auditBundle.payment?.paymentStatus || activeOrder.paymentStatus) === 'UNPAID' && !canCustomerReportUpi(activeOrder) && (
                          <p className="prod-sub" style={{ marginTop: 6 }}>Wait for the store receipt, then accept the final total before sending UPI.</p>
                        )}
                        {(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus) === 'PENDING_VERIFICATION' && (
                          <p className="prod-sub" style={{ marginTop: 6 }}>
                            Waiting for shopkeeper to confirm receipt in their UPI app. Not marked paid until verified.
                          </p>
                        )}
                        {auditBundle.payment?.verifiedAt && (
                          <p className="prod-sub" style={{ marginTop: 6 }}>
                            <ShieldCheck size={14} /> Verified at {formatLocalTime(auditBundle.payment.verifiedAt)}
                          </p>
                        )}
                      </div>

                      {/* Order Tracking Timeline (Screen 07) */}
                      <div style={{ marginTop: 14 }}>
                        <strong><Clock size={14} /> Live Order Timeline</strong>
                        <ul className="prod-timeline">
                          {auditBundle.events.map((ev) => (
                            <li key={ev.id}>
                              <strong>{ev.eventType.replace(/_/g, ' ')}</strong> ({ev.actorRole}) — {ev.note}
                              <div className="prod-sub">{formatLocalTime(ev.createdAt)}</div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            )}
          </>
        )}

        {/* ==================== SHOPKEEPER DUKAAN WORKSPACE ==================== */}
        {user.role === 'SHOPKEEPER' && (
          <>
            <nav className="prod-tabs">
              <button type="button" className={shopTab === 'dashboard' ? 'tab-on-shop' : 'tab-off'} onClick={() => setShopTab('dashboard')}>
                <Store size={15} /> Dashboard
              </button>
              <button type="button" className={shopTab === 'orders' ? 'tab-on-shop' : 'tab-off'} onClick={() => setShopTab('orders')}>
                <ReceiptText size={15} /> Incoming Orders ({orders.filter((o) => o.status === 'PENDING_STORE_REVIEW').length})
              </button>
              <button type="button" className={shopTab === 'inventory' ? 'tab-on-shop' : 'tab-off'} onClick={() => setShopTab('inventory')}>
                <Package size={15} /> Inventory ({products.length})
              </button>
              <button type="button" className={shopTab === 'payments' ? 'tab-on-shop' : 'tab-off'} onClick={() => setShopTab('payments')}>
                <CreditCard size={15} /> Payments &amp; UPI
              </button>
            </nav>

            {shopTab === 'dashboard' && (
              <section className="prod-dashboard" aria-label="Shopkeeper business overview">
                <div className="prod-dashboard-heading">
                  <div>
                    <span className="prod-eyebrow">STORE OVERVIEW</span>
                    <h2>{myStore?.name || 'Your store'} at a glance</h2>
                    <p className="prod-sub">Live orders, stock and payment activity from this store.</p>
                  </div>
                  <div className="prod-dashboard-actions">
                    <button type="button" className="btn-shop btn-compact" onClick={() => setShopTab('orders')}>Review orders</button>
                    <button type="button" className="btn-secondary btn-compact" onClick={() => setShopTab('inventory')}>Manage stock</button>
                  </div>
                </div>
                {dashboardDataError && (
                  <div className="prod-error" role="alert">
                    <span>{dashboardDataError}</span>
                    <button type="button" className="btn-secondary btn-compact" onClick={() => window.location.reload()}>Retry</button>
                  </div>
                )}
                <div className="prod-kpi-grid prod-kpi-grid-wide" aria-busy={dashboardLoading}>
                  {[
                    { label: 'Needs store review', value: String(shopReviewOrders.length), hint: 'Orders waiting for a receipt', tab: 'orders' as const },
                    { label: 'In preparation', value: String(shopActiveOrders.length), hint: 'Confirmed or being fulfilled', tab: 'orders' as const },
                    { label: 'Completed orders', value: String(shopCompletedOrders.length), hint: 'All completed orders', tab: 'orders' as const },
                    { label: 'Verified paid · this month', value: formatPaise(shopVerifiedSalesPaise), hint: 'Only shopkeeper verified payments', tab: 'payments' as const },
                    { label: 'Payment checks pending', value: String(pendingPaymentVerification.length), hint: 'UPI reports to review', tab: 'payments' as const },
                    { label: 'Low available stock', value: String(lowStockProducts.length), hint: 'After subtracting reserved stock', tab: 'inventory' as const },
                  ].map((metric) => (
                    <button key={metric.label} type="button" className="prod-card prod-dashboard-metric" onClick={() => setShopTab(metric.tab)} disabled={dashboardLoading}>
                      <span className="prod-sub">{metric.label}</span>
                      <strong className="prod-kpi-val">{dashboardLoading ? '—' : metric.value}</strong>
                      <span className="prod-sub prod-metric-hint">{dashboardLoading ? 'Loading store data…' : metric.hint}</span>
                    </button>
                  ))}
                </div>
                {dashboardLoading ? (
                  <div className="prod-dashboard-skeleton" aria-label="Loading store activity"><span /><span /><span /></div>
                ) : dashboardDataError ? null : (
                  <div className="prod-dashboard-columns">
                    <section className="prod-card prod-dashboard-panel">
                      <div className="prod-dashboard-panel-head">
                        <div><h3>Incoming orders</h3><p className="prod-sub">Recent requests that may need your attention.</p></div>
                        <button type="button" className="link-btn" onClick={() => setShopTab('orders')}>Open orders</button>
                      </div>
                      {recentOrders.length === 0 ? (
                        <div className="prod-dashboard-empty"><ShoppingBag size={22} /><strong>No incoming orders yet</strong><span>Customer orders will appear here as soon as they are submitted.</span></div>
                      ) : (
                        <div className="prod-dashboard-order-list">
                          {recentOrders.map((order) => (
                            <button key={order.id} type="button" className="prod-dashboard-order" onClick={() => { setShopTab('orders'); setActiveOrderId(order.id); }}>
                              <span><strong>{order.orderNumber} · {order.customerName || 'Customer'}</strong><small>{order.items.length} item(s) · {order.fulfillmentType.replace(/_/g, ' ')}</small></span>
                              <span className="prod-dashboard-order-side"><b>{formatPaise(order.totalPaise)}</b><small className={statusBadgeClass(order.status)}>{statusLabel(order.status)}</small></span>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>
                    <div className="prod-dashboard-side-stack">
                      <section className="prod-card prod-dashboard-panel">
                        <div className="prod-dashboard-panel-head">
                          <div><h3>Stock to check</h3><p className="prod-sub">Available stock excludes customer reservations.</p></div>
                          <button type="button" className="link-btn" onClick={() => setShopTab('inventory')}>Inventory</button>
                        </div>
                        {lowStockProducts.length === 0 ? (
                          <div className="prod-dashboard-empty compact"><CheckCircle2 size={19} /><span>All listed products are above their low-stock thresholds.</span></div>
                        ) : lowStockProducts.slice(0, 5).map((product) => (
                          <button key={product.id} type="button" className="prod-stock-alert" onClick={() => setShopTab('inventory')}>
                            <span><strong>{product.name}</strong><small>{product.category} · {product.unit}</small></span>
                            <b>{Math.max(0, product.stockQuantity - product.reservedQuantity)} {product.unit}</b>
                          </button>
                        ))}
                      </section>
                      <section className="prod-card prod-dashboard-panel">
                        <div className="prod-dashboard-panel-head"><div><h3>Payment activity</h3><p className="prod-sub">Revenue is counted only after shopkeeper verification.</p></div></div>
                        {pendingPaymentVerification.length === 0 ? <div className="prod-dashboard-empty compact"><CreditCard size={19} /><span>No UPI payment checks are waiting.</span></div> : pendingPaymentVerification.slice(0, 3).map((order) => (
                          <button key={order.id} type="button" className="prod-stock-alert" onClick={() => { setShopTab('payments'); setActiveOrderId(order.id); }}>
                            <span><strong>{order.orderNumber}</strong><small>{order.paymentMethod.replace(/_/g, ' ')}</small></span><b>{formatPaise(order.totalPaise)}</b>
                          </button>
                        ))}
                      </section>
                    </div>
                  </div>
                )}
              </section>
            )}

            {shopTab === 'orders' && (
              <div className="prod-two-col">
                <div className="prod-col-main">
                  <div className="prod-card">
                    <div className="prod-chip-row" style={{ marginBottom: 10 }}>
                      {(['REVIEW', 'AWAITING', 'ACTIVE', 'CLOSED'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={`prod-chip ${orderFilter === f ? 'active-shop' : ''}`}
                          onClick={() => setOrderFilter(f)}
                        >
                          {f === 'REVIEW'
                            ? 'Needs Review'
                            : f === 'AWAITING'
                              ? 'Awaiting Customer'
                              : f === 'ACTIVE'
                                ? 'Confirmed & Packing'
                                : 'Completed / Closed'}
                        </button>
                      ))}
                    </div>
                    {filteredShopOrders.length === 0 ? (
                      <p className="prod-sub">No orders in this bucket right now.</p>
                    ) : (
                      <div className="prod-order-list">
                        {filteredShopOrders.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            className={`prod-order-row ${activeOrderId === o.id ? 'active' : ''}`}
                            onClick={() => setActiveOrderId(o.id)}
                          >
                            <div className="order-head">
                              <strong>{o.orderNumber} · {o.customerName}</strong>
                              <span className={statusBadgeClass(o.status)}>{statusLabel(o.status)}</span>
                            </div>
                            <div className="order-head prod-sub">
                              <span>{o.fulfillmentType} · {o.items.length} item(s) · {formatPaise(o.totalPaise)}</span>
                              <span className={statusBadgeClass(o.paymentStatus)}>{statusLabel(o.paymentStatus)}</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Screen 10: Shopkeeper Order Review, Item Revision & Proposal Receipt */}
                <aside className="prod-col-side">
                  {!activeOrder ? (
                    <div className="prod-card">
                      <p className="prod-sub">Select an incoming order to review stock, propose revisions, generate a receipt, or verify payment.</p>
                    </div>
                  ) : (
                    <div className="prod-card">
                      <div className="order-head">
                        <div>
                          <h3>{activeOrder.orderNumber} · {activeOrder.customerName}</h3>
                          <div className="prod-sub">
                            {activeOrder.fulfillmentType} {activeOrder.deliveryAddress ? `· ${activeOrder.deliveryAddress}` : ''}
                            {activeOrder.customerPhone ? ` · ${activeOrder.customerPhone}` : ''}
                          </div>
                        </div>
                        <span className={statusBadgeClass(activeOrder.status)}>{statusLabel(activeOrder.status)}</span>
                      </div>

                      {activeOrder.customerNote && (
                        <div className="prod-notice" style={{ marginTop: 8 }}>
                          Customer note: {activeOrder.customerNote}
                        </div>
                      )}

                      {/* Editable Proposal Lines while in PENDING_STORE_REVIEW */}
                      {activeOrder.status === 'PENDING_STORE_REVIEW' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
                          <strong>Review &amp; Edit Items Before Sending Receipt</strong>
                          {proposalDraftItems.map((it, idx) => {
                            const liveProd = products.find((p) => p.id === it.productId);
                            return (
                              <div key={`${it.productId}_${idx}`} className="prod-rev-row">
                                <div className="order-head">
                                  <select
                                    className="field-input"
                                    style={{ flex: 1 }}
                                    value={it.productId}
                                    onChange={(e) => {
                                      const sub = products.find((p) => p.id === e.target.value);
                                      if (!sub) return;
                                      setProposalDraftItems((prev) =>
                                        prev.map((row, i) =>
                                          i === idx
                                            ? {
                                                productId: sub.id,
                                                productNameSnapshot: sub.name,
                                                unitSnapshot: sub.unit,
                                                quantity: row.quantity,
                                                unitPricePaiseSnapshot: sub.pricePaise,
                                                lineTotalPaise: Math.round(row.quantity * sub.pricePaise),
                                              }
                                            : row
                                        )
                                      );
                                    }}
                                  >
                                    {products.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name} (Stock: {p.stockQuantity} {p.unit} · {formatPaise(p.pricePaise)})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                  <label className="prod-sub">
                                    Qty ({it.unitSnapshot}):
                                    <input
                                      type="number"
                                      step="0.5"
                                      min="0.5"
                                      className="field-input"
                                      style={{ width: 80 }}
                                      value={it.quantity}
                                      onChange={(e) => {
                                        const q = Math.max(0.5, Number(e.target.value) || 0.5);
                                        setProposalDraftItems((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? { ...row, quantity: q, lineTotalPaise: Math.round(q * row.unitPricePaiseSnapshot) }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                  </label>
                                  <label className="prod-sub">
                                    Price (₹):
                                    <input
                                      type="number"
                                      step="1"
                                      min="1"
                                      className="field-input"
                                      style={{ width: 80 }}
                                      value={it.unitPricePaiseSnapshot / 100}
                                      onChange={(e) => {
                                        const paise = Math.max(100, Math.round((Number(e.target.value) || 1) * 100));
                                        setProposalDraftItems((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? { ...row, unitPricePaiseSnapshot: paise, lineTotalPaise: Math.round(row.quantity * paise) }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                  </label>
                                  <span className="prod-sub">
                                    Stock: {liveProd ? `${liveProd.stockQuantity} ${liveProd.unit}` : '—'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          {activeOrder.fulfillmentType === 'DELIVERY' && (
                            <p className="prod-sub">The delivery fee comes from this store’s settings and is calculated when you send the receipt.</p>
                          )}
                          <input
                            className="field-input"
                            value={proposalNote}
                            onChange={(e) => setProposalNote(e.target.value)}
                            placeholder="Note for customer (e.g. Only 1.5 kg rice left, adjusted total)"
                          />
                          <div className="prod-btn-stack">
                            <button
                              type="button"
                              className="btn-shop"
                              disabled={actionBusy || !myStore}
                              onClick={async () => {
                                if (!myStore) return;
                                setActionBusy(true);
                                try {
                                  await shopkeeperSendProposal(user, myStore, activeOrder, {
                                    mode: 'ACCEPT_AS_REQUESTED',
                                    items: activeOrder.items,
                                    deliveryChargePaise: activeOrder.deliveryChargePaise,
                                    note: proposalNote || 'All items available as requested.',
                                  });
                                  notify('Receipt sent to customer for confirmation.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Accept As Requested &amp; Send Receipt
                            </button>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={actionBusy || !myStore}
                              onClick={async () => {
                                if (!myStore) return;
                                setActionBusy(true);
                                try {
                                  await shopkeeperSendProposal(user, myStore, activeOrder, {
                                    mode: 'REVISE',
                                    items: proposalDraftItems,
                                    deliveryChargePaise: activeOrder.deliveryChargePaise,
                                    note: proposalNote || 'Updated quantities/prices based on live stock.',
                                  });
                                  notify('Revised proposal & receipt sent to customer.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Send Revised Proposal &amp; Receipt
                            </button>
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                            <input
                              className="field-input"
                              style={{ flex: 1 }}
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                              placeholder="Rejection reason..."
                            />
                            <button
                              type="button"
                              className="btn-danger btn-compact"
                              disabled={actionBusy || !rejectReason.trim()}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await shopkeeperRejectOrder(user, activeOrder, rejectReason);
                                  notify('Order rejected with reason.');
                                } catch (e) {
                                  setErrorMsg(e instanceof Error ? e.message : 'Failed');
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <ul className="prod-cart-list" style={{ marginTop: 10 }}>
                            {activeOrder.items.map((it, idx) => (
                              <li key={`${it.productId}_${idx}`}>
                                <span>{it.productNameSnapshot} ({it.quantity} {it.unitSnapshot})</span>
                                <strong>{formatPaise(it.lineTotalPaise)}</strong>
                              </li>
                            ))}
                          </ul>
                          <div className="prod-totals">
                            <div className="grand"><span>Confirmed Total</span><strong>{formatPaise(activeOrder.totalPaise)}</strong></div>
                          </div>

                          {/* Fulfillment Stepper after Customer Confirmed */}
                          {activeOrder.status === 'CONFIRMED' && (
                            <button
                              type="button"
                              className="btn-shop"
                              disabled={actionBusy}
                              onClick={() => void shopkeeperAdvanceFulfillment(user, activeOrder, 'PREPARING').then(() => notify('Packing started.'))}
                            >
                              Start Packing
                            </button>
                          )}
                          {activeOrder.status === 'PREPARING' && (
                            <button
                              type="button"
                              className="btn-shop"
                              disabled={actionBusy}
                              onClick={() => void shopkeeperAdvanceFulfillment(user, activeOrder, 'READY_FOR_PICKUP').then(() => notify('Order marked ready.'))}
                            >
                              Mark Ready for Pickup / Dispatch
                            </button>
                          )}
                          {activeOrder.status === 'READY_FOR_PICKUP' && activeOrder.fulfillmentType === 'DELIVERY' && (
                            <button
                              type="button"
                              className="btn-shop"
                              disabled={actionBusy}
                              onClick={() => void shopkeeperAdvanceFulfillment(user, activeOrder, 'OUT_FOR_DELIVERY').then(() => notify('Out for delivery.'))}
                            >
                              Mark Out for Delivery
                            </button>
                          )}
                          {(activeOrder.status === 'READY_FOR_PICKUP' || activeOrder.status === 'OUT_FOR_DELIVERY') && (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ marginTop: 6 }}
                              disabled={actionBusy}
                              onClick={() => void shopkeeperAdvanceFulfillment(user, activeOrder, 'COMPLETED').then(() => notify('Order completed & stock deducted.'))}
                            >
                              Complete Order
                            </button>
                          )}
                        </>
                      )}

                      {/* Shopkeeper Payment Verification Box */}
                      <div className="prod-payment-box" style={{ marginTop: 12 }}>
                        <div className="order-head">
                          <strong>Payment: {activeOrder.paymentMethod.replace(/_/g, ' ')}</strong>
                          <span className={statusBadgeClass(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus)}>
                            {statusLabel(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus)}
                          </span>
                        </div>
                        {(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus) !== 'VERIFIED_PAID' && canShopkeeperVerifyPayment(activeOrder) && (
                          <button
                            type="button"
                            className="btn-shop"
                            style={{ marginTop: 8, width: '100%' }}
                            disabled={actionBusy}
                            onClick={async () => {
                              setActionBusy(true);
                              try {
                                await shopkeeperVerifyPayment(user, activeOrder, auditBundle.payment?.gatewayReference || '');
                                notify('Payment verified & timestamped.');
                              } catch (e) {
                                setErrorMsg(e instanceof Error ? e.message : 'Failed');
                              } finally {
                                setActionBusy(false);
                              }
                            }}
                          >
                            <ShieldCheck size={15} />
                            {activeOrder.paymentMethod === 'UPI' ? 'Verify UPI Payment Received' : 'Mark Cash Collected'}
                          </button>
                        )}
                        {(auditBundle.payment?.paymentStatus || activeOrder.paymentStatus) !== 'VERIFIED_PAID' && !canShopkeeperVerifyPayment(activeOrder) && (
                          <p className="prod-sub" style={{ marginTop: 8 }}>{paymentActionHint(activeOrder)}</p>
                        )}
                      </div>
                    </div>
                  )}
                </aside>
              </div>
            )}

            {/* Screen 11: Inventory Management */}
            {shopTab === 'inventory' && (
              <div className="prod-two-col">
                <div className="prod-col-main prod-card">
                  <h3>Store Stock Ledger ({products.length})</h3>
                  <p className="prod-sub" style={{ marginBottom: 10 }}>
                    Updating a product price applies to future orders only. Historical Kirana Parchi receipts stay locked.
                  </p>
                  <div className="prod-shelf-grid">
                    {products.map((p) => (
                      <div key={p.id} className="prod-item-card">
                        <div>
                          <strong>{p.name}</strong> {p.localName ? <span className="prod-sub">({p.localName})</span> : null}
                          <div className="prod-sub">
                            Price: <strong>{formatPaise(p.pricePaise)} / {p.unit}</strong>
                          </div>
                          <div className="prod-sub">
                            On hand: <strong>{p.stockQuantity} {p.unit}</strong>
                            {p.reservedQuantity > 0 && <> · Reserved: <strong>{p.reservedQuantity} {p.unit}</strong></>}
                            {' '}· Available: <strong>{Math.max(0, p.stockQuantity - p.reservedQuantity)} {p.unit}</strong>
                            {Math.max(0, p.stockQuantity - p.reservedQuantity) <= p.lowStockThreshold && <span className="prod-low-stock-tag">Low stock</span>}
                          </div>
                        </div>
                        <div className="prod-inventory-adjustments">
                          <div className="prod-inventory-adjustment-group">
                            <span className="prod-inventory-adjustment-label">Stock</span>
                            <div className="prod-inventory-adjustment-buttons">
                          <button
                            type="button"
                            className="btn-secondary btn-compact"
                            aria-label={`Decrease ${p.name} stock by 1 ${p.unit}`}
                            title={`Decrease stock by 1 ${p.unit}`}
                            onClick={() => void updateStoreProduct(p, { stockQuantity: Math.max(p.reservedQuantity, p.stockQuantity - 1) })}
                          >
                            -1
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-compact"
                            aria-label={`Increase ${p.name} stock by 5 ${p.unit}`}
                            title={`Increase stock by 5 ${p.unit}`}
                            onClick={() => void updateStoreProduct(p, { stockQuantity: p.stockQuantity + 5 })}
                          >
                            +5
                          </button>
                            </div>
                          </div>
                          <div className="prod-inventory-adjustment-group">
                            <span className="prod-inventory-adjustment-label">Price</span>
                            <div className="prod-inventory-adjustment-buttons">
                          <button
                            type="button"
                            className="btn-secondary btn-compact"
                            aria-label={`Increase ${p.name} price by ₹2 per ${p.unit}`}
                            title="Increase price by ₹2 per unit"
                            onClick={() => void updateStoreProduct(p, { pricePaise: p.pricePaise + 200 })}
                          >
                            +₹2
                          </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <aside className="prod-card">
                  <h3>Add New Product</h3>
                  <form
                    className="prod-form"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await addStoreProduct(user, {
                          name: newProdName,
                          localName: newProdLocal,
                          category: newProdCategory,
                          unit: newProdUnit,
                          priceInr: Number(newProdPrice) || 50,
                          stockQuantity: Number(newProdStock) || 10,
                        });
                        setNewProdName('');
                        setNewProdLocal('');
                        notify('Product added to live store shelf.');
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Failed to add product.');
                      }
                    }}
                  >
                    <input className="field-input" required placeholder="Product name" value={newProdName} onChange={(e) => setNewProdName(e.target.value)} />
                    <input className="field-input" placeholder="Local name (Hindi/Marathi)" value={newProdLocal} onChange={(e) => setNewProdLocal(e.target.value)} />
                    <input className="field-input" placeholder="Category (Staples, Dairy, Spices)" value={newProdCategory} onChange={(e) => setNewProdCategory(e.target.value)} />
                    <input className="field-input" placeholder="Unit (kg, packet, litre)" value={newProdUnit} onChange={(e) => setNewProdUnit(e.target.value)} />
                    <input className="field-input" type="number" min="1" required placeholder="Price (₹)" value={newProdPrice} onChange={(e) => setNewProdPrice(e.target.value)} />
                    <input className="field-input" type="number" min="0" required placeholder="Stock qty" value={newProdStock} onChange={(e) => setNewProdStock(e.target.value)} />
                    <button type="submit" className="btn-shop">Add Product</button>
                  </form>
                </aside>
              </div>
            )}

            {/* Screen 12: Payments & UPI Settings */}
            {shopTab === 'payments' && (
              <div className="prod-two-col">
                <div className="prod-col-main prod-card">
                  <h3>Pending Payment Verifications &amp; COD Collections</h3>
                  {orders.filter((o) => o.paymentStatus !== 'VERIFIED_PAID' && o.status !== 'CANCELLED' && o.status !== 'REJECTED').length === 0 ? (
                    <p className="prod-sub">All active orders are verified paid.</p>
                  ) : (
                    <div className="prod-order-list">
                      {orders
                        .filter((o) => o.paymentStatus !== 'VERIFIED_PAID' && o.status !== 'CANCELLED' && o.status !== 'REJECTED')
                        .map((o) => (
                          <div key={o.id} className="prod-item-card">
                            <div>
                              <strong>{o.orderNumber} · {o.customerName}</strong>
                              <div className="prod-sub">
                                {formatPaise(o.totalPaise)} · {o.paymentMethod.replace(/_/g, ' ')} · {statusLabel(o.paymentStatus)}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn-shop btn-compact"
                              disabled={!canShopkeeperVerifyPayment(o)}
                              onClick={async () => {
                                try {
                                  await shopkeeperVerifyPayment(user, o);
                                  notify(`Payment verified for ${o.orderNumber}.`);
                                } catch (error) {
                                  setErrorMsg(error instanceof Error ? error.message : 'Payment could not be verified. Refresh and try again.');
                                }
                              }}
                            >
                              {o.paymentMethod === 'UDHAAR'
                                ? 'Store credit'
                                : canShopkeeperVerifyPayment(o)
                                  ? o.paymentMethod === 'UPI' ? 'Verify UPI' : 'Mark Cash Collected'
                                  : 'Not ready to collect'}
                            </button>
                            {!canShopkeeperVerifyPayment(o) && <p className="prod-sub">{paymentActionHint(o)}</p>}
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                <aside className="prod-card">
                  <h3>Store UPI Payment Setup</h3>
                  <p className="prod-sub">
                    Shown to customers who select UPI. Customers cannot mark payments verified — you verify receipt in your UPI app.
                  </p>
                  <div className="prod-form" style={{ marginTop: 8 }}>
                    <input
                      className="field-input"
                      value={storeUpiDraft}
                      onChange={(e) => setStoreUpiDraft(e.target.value)}
                      placeholder="e.g. sharmakirana@upi"
                    />
                    <button
                      type="button"
                      className="btn-shop"
                      onClick={() => void updateStoreUpiSettings(user, storeUpiDraft).then(() => notify('Store UPI ID saved.'))}
                    >
                      Save Store UPI ID
                    </button>
                  </div>
                </aside>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
