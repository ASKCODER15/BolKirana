import { useState, useRef } from 'react';
import {
  Mic,
  MicOff,
  Plus,
  Minus,
  ShoppingBag,
  Store,
  Truck,
  ReceiptText,
  RefreshCw,
  Check,
  Pause,
  Play,
  Volume2,
  Search,
  MapPin,
  CalendarDays,
  Wallet,
  ClipboardList,
  RotateCcw,
} from 'lucide-react';
import {
  apiRequest,
  formatPaise,
  formatLocalTime,
  isSpeechRecognitionSupported,
  startBrowserSpeech,
  speakText,
} from '../api';
import {
  JharokhaArchCrown,
  VoiceWaveform,
  getCategoryVisual,
  TremorBarList,
  ConfirmDialog,
} from './IndianPrimitives';
import type {
  Shop,
  Product,
  CartItem,
  Order,
  CustomerProfile,
  RationPreview,
  SpendingSummary,
  CustomerUdhaarData,
  FulfillmentType,
} from '../types';

const QUICK_PHRASES = [
  'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध ठेवा',
  '1 kilo tur dal, 1 litre tel ani 5 maggi ghari pathva',
  'Bhaiya, 2 kilo chawal, 1 kilo chini aur 2 packet doodh rakh dena',
  'दो किलो बासमती चावल, पाँच मैगी और एक पैकेट नमक',
  '5 kg atta, 1 packet tea and 2 parle g biscuits',
];

const PAYMENT_OPTIONS = [
  'Pay at Pickup (Demo)',
  'Cash on Delivery (Demo)',
  'UPI Marked Paid (Demo)',
  'Cash Paid (Demo)',
  'Udhaar / Khata (Demo)',
];

function statusLabel(status: string): string {
  switch (status) {
    case 'PENDING': return 'Pending';
    case 'ACCEPTED': return 'Accepted';
    case 'PREPARING': return 'Packing';
    case 'READY_FOR_PICKUP': return 'Ready for pickup';
    case 'OUT_FOR_DELIVERY': return 'Out for delivery';
    case 'COMPLETED': return 'Completed';
    case 'REJECTED': return 'Rejected';
    case 'CANCELLED': return 'Cancelled';
    default: return status;
  }
}

function statusClass(status: string): string {
  if (status === 'PENDING') return 'status-tag status-pending';
  if (status === 'ACCEPTED' || status === 'PREPARING') return 'status-tag status-active';
  if (status === 'READY_FOR_PICKUP' || status === 'OUT_FOR_DELIVERY' || status === 'COMPLETED') {
    return 'status-tag status-ready';
  }
  return 'status-tag status-cancelled';
}

function progressIndex(status: string): number {
  switch (status) {
    case 'PENDING': return 0;
    case 'ACCEPTED': return 1;
    case 'PREPARING': return 2;
    case 'READY_FOR_PICKUP':
    case 'OUT_FOR_DELIVERY': return 3;
    case 'COMPLETED': return 4;
    default: return -1;
  }
}

/* ==================== CUSTOMER HOME ==================== */
interface CustomerHomeProps {
  customer: CustomerProfile;
  shops: Shop[];
  selectedShop: Shop | null;
  products: Product[];
  cart: CartItem[];
  orders: Order[];
  ration: RationPreview | null;
  spending: SpendingSummary | null;
  onSelectShop: (shopId: string) => void;
  onUpdateCart: (product: Product, delta: number) => void;
  onNavigate: (tab: 'home' | 'voice' | 'orders' | 'ration' | 'budget' | 'profile') => void;
}

export function CustomerHomeView({
  customer,
  shops,
  selectedShop,
  products,
  cart,
  orders,
  ration,
  spending,
  onSelectShop,
  onUpdateCart,
  onNavigate,
}: CustomerHomeProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');

  const categories = ['All', ...Array.from(new Set(products.map((p) => p.category)))];
  const filtered = products.filter((p) => {
    if (category !== 'All' && p.category !== category) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.local_name.toLowerCase().includes(q) ||
      p.aliases.toLowerCase().includes(q)
    );
  });

  // Derive recently ordered products from real order history
  const recentProductIds = Array.from(
    new Set(orders.flatMap((o) => o.items.map((it) => it.product_id)))
  ).slice(0, 6);
  const recentProducts = recentProductIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is Product => Boolean(p && p.is_available && p.available_quantity > 0));

  const cartQtyMap = new Map(cart.map((c) => [c.product.id, c.quantity]));
  const cartCount = cart.reduce((sum, c) => sum + c.quantity, 0);
  const cartTotalPaise = cart.reduce((sum, c) => sum + Math.round(c.quantity * c.product.price_paise), 0);
  const activeOrdersCount = orders.filter((o) =>
    ['PENDING', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(o.status)
  ).length;

  return (
    <>
      {/* Jharokha-framed Local Store & Voice Hero */}
      <section className="jharokha-hero">
        <JharokhaArchCrown />
        <div className="hero-dukaan-grid">
          <div className="hero-copy">
            <h1>
              Namaste {customer.display_name.split(' ')[0]}, bolkar ration mangwayein
            </h1>
            <p className="hero-lede">
              Speak your grocery list in Hindi, Hinglish, or English. Your neighbourhood kirana packs it fresh for quick pickup or home delivery.
            </p>
            <div className="hero-actions">
              <button type="button" className="btn-primary" onClick={() => onNavigate('voice')}>
                <Mic size={18} aria-hidden="true" />
                Speak order now
              </button>
              {cart.length > 0 ? (
                <button type="button" className="btn-secondary" onClick={() => onNavigate('voice')}>
                  <ShoppingBag size={17} aria-hidden="true" />
                  Basket ({formatPaise(cartTotalPaise)})
                </button>
              ) : (
                <button type="button" className="btn-secondary" onClick={() => onNavigate('ration')}>
                  <CalendarDays size={17} aria-hidden="true" />
                  Monthly ration
                </button>
              )}
            </div>
          </div>

          <div className="hero-media">
            <img
              src="/assets/kirana-hero.jpg"
              alt="Neighbourhood Indian kirana store counter with fresh staples"
              fetchPriority="high"
            />
            {selectedShop && (
              <div className="hero-store-caption">
                <div>
                  <strong>{selectedShop.name}</strong>
                  <div className="section-sub">
                    {selectedShop.distance_text} — ready in ~{selectedShop.prep_time_minutes} min
                  </div>
                </div>
                <span className="status-tag status-ready">Open</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Household Quick Actions & Live Summary */}
      <section className="quick-actions-grid" aria-label="Quick household shortcuts">
        <button type="button" className="quick-tile" onClick={() => onNavigate('voice')}>
          <Mic size={20} color="var(--color-customer)" aria-hidden="true" />
          <span className="quick-tile-title">Bolkar Order</span>
          <span className="quick-tile-meta">Hindi, Hinglish &amp; English</span>
        </button>

        <button type="button" className="quick-tile" onClick={() => onNavigate('ration')}>
          <CalendarDays size={20} color="var(--color-shop)" aria-hidden="true" />
          <span className="quick-tile-title">Monthly Ration</span>
          <span className="quick-tile-meta tabular">
            {ration ? `${ration.plan.next_run_label} (${formatPaise(ration.estimatedTotalPaise)})` : 'View staples'}
          </span>
        </button>

        <button type="button" className="quick-tile" onClick={() => onNavigate('budget')}>
          <Wallet size={20} color="var(--color-customer)" aria-hidden="true" />
          <span className="quick-tile-title">Grocery Budget</span>
          <span className="quick-tile-meta tabular">
            {spending ? `${formatPaise(Math.max(0, spending.remainingPaise))} left this month` : 'Check spending'}
          </span>
        </button>

        <button type="button" className="quick-tile" onClick={() => onNavigate('orders')}>
          <ClipboardList size={20} color="var(--color-shop)" aria-hidden="true" />
          <span className="quick-tile-title">Track Orders</span>
          <span className="quick-tile-meta">
            {activeOrdersCount > 0 ? `${activeOrdersCount} active right now` : `${orders.length} past orders`}
          </span>
        </button>
      </section>

      {/* Recently Ordered Staples (1-tap reorder from real DB history) */}
      {recentProducts.length > 0 && (
        <section className="section-block">
          <div className="section-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <RotateCcw size={18} color="var(--color-customer)" aria-hidden="true" />
              <h2>Buy again from your usuals</h2>
            </div>
            <span className="section-sub">From your previous orders at {selectedShop?.name}</span>
          </div>
          <div className="chip-row">
            {recentProducts.map((prod) => {
              const qty = cartQtyMap.get(prod.id) ?? 0;
              return (
                <button
                  key={prod.id}
                  type="button"
                  className="chip-btn"
                  aria-pressed={qty > 0}
                  onClick={() => onUpdateCart(prod, 1)}
                >
                  <Plus size={13} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
                  {prod.name} ({formatPaise(prod.price_paise)}/{prod.unit}){qty > 0 ? ` × ${qty}` : ''}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Nearby Kirana Store Discovery */}
      <section className="section-block">
        <div className="section-header">
          <h2>Nearby kirana stores</h2>
          <span className="section-sub">Choose your neighbourhood dukaan</span>
        </div>
        <div className="store-strip">
          {shops.map((shop) => {
            const active = selectedShop?.id === shop.id;
            return (
              <button
                key={shop.id}
                type="button"
                className="store-option"
                aria-pressed={active}
                onClick={() => onSelectShop(shop.id)}
              >
                <div className="order-head">
                  <span className="store-name">{shop.name}</span>
                  <span className="section-sub">{shop.distance_text}</span>
                </div>
                <p className="section-sub">{shop.address}</p>
                <div className="store-meta">
                  <span>Prep ~{shop.prep_time_minutes} min</span>
                  <span>{shop.delivery_enabled ? 'Pickup & Delivery' : 'Self Pickup only'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Kirana Shelf — Indian Packaging Cards */}
      <section className="section-block">
        <div className="section-header">
          <h2>{selectedShop ? `${selectedShop.name} shelf` : 'Store catalogue'}</h2>
          <span className="section-sub">{filtered.length} staples available</span>
        </div>

        <div className="form-grid" style={{ alignItems: 'center' }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              aria-hidden="true"
              style={{ position: 'absolute', left: '12px', top: '14px', color: 'var(--color-ink-muted)' }}
            />
            <input
              type="search"
              className="field-input"
              style={{ paddingLeft: '36px' }}
              placeholder="Search rice, atta, chini, मैगी..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search store products"
            />
          </div>
          <div className="chip-row">
            {categories.slice(0, 7).map((cat) => (
              <button
                key={cat}
                type="button"
                className="chip-btn"
                aria-pressed={category === cat}
                onClick={() => setCategory(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="catalogue-grid">
          {filtered.map((prod) => {
            const qty = cartQtyMap.get(prod.id) ?? 0;
            const unavailable = !prod.is_available || prod.available_quantity <= 0;
            const { bg, icon: CatIcon } = getCategoryVisual(prod.category);

            return (
              <article key={prod.id} className="shelf-card">
                <div className="shelf-card-band" style={{ backgroundColor: bg }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 600 }}>
                    <CatIcon size={15} aria-hidden="true" />
                    {prod.category}
                  </span>
                  {unavailable ? (
                    <span className="status-tag status-cancelled">Out of stock</span>
                  ) : prod.is_low_stock ? (
                    <span className="status-tag status-pending">Few left</span>
                  ) : (
                    <span className="section-sub tabular" style={{ fontSize: '0.74rem' }}>
                      {prod.available_quantity} {prod.unit}
                    </span>
                  )}
                </div>

                <div className="shelf-card-body">
                  <div>
                    <div className="product-title">{prod.name}</div>
                    <div className="product-hi">{prod.local_name}</div>
                  </div>

                  <div className="product-footer">
                    <div>
                      <span className="price-stamp tabular">{formatPaise(prod.price_paise)}</span>
                      <span className="price-unit"> / {prod.unit}</span>
                    </div>

                    {qty === 0 ? (
                      <button
                        type="button"
                        className="btn-secondary btn-compact"
                        disabled={unavailable}
                        onClick={() => onUpdateCart(prod, 1)}
                      >
                        <Plus size={14} aria-hidden="true" />
                        Add
                      </button>
                    ) : (
                      <div className="qty-stepper" aria-label={`Quantity for ${prod.name}`}>
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Decrease ${prod.name}`}
                          onClick={() => onUpdateCart(prod, -1)}
                        >
                          <Minus size={14} aria-hidden="true" />
                        </button>
                        <span className="tabular" style={{ minWidth: '24px', textAlign: 'center', fontWeight: 700 }}>
                          {qty}
                        </span>
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Increase ${prod.name}`}
                          disabled={qty >= prod.available_quantity}
                          onClick={() => onUpdateCart(prod, 1)}
                        >
                          <Plus size={14} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {cart.length > 0 && (
        <div className="floating-cart-bar">
          <div>
            <strong>
              {cartCount} item{cartCount === 1 ? '' : 's'} ready for {selectedShop?.name}
            </strong>
            <div className="tabular" style={{ fontSize: '0.9rem', opacity: 0.9 }}>
              Estimated bill {formatPaise(cartTotalPaise)}
            </div>
          </div>
          <button type="button" className="btn-primary" onClick={() => onNavigate('voice')}>
            Review &amp; place order
          </button>
        </div>
      )}
    </>
  );
}

/* ==================== VOICE ORDER STUDIO ==================== */
interface VoiceOrderViewProps {
  customer: CustomerProfile;
  selectedShop: Shop | null;
  products: Product[];
  cart: CartItem[];
  onSetCart: (items: CartItem[]) => void;
  onUpdateCart: (product: Product, delta: number) => void;
  onOrderPlaced: (order: Order) => void;
}

export function CustomerVoiceOrderView({
  customer,
  selectedShop,
  products,
  cart,
  onSetCart,
  onUpdateCart,
  onOrderPlaced,
}: VoiceOrderViewProps) {
  const [lang, setLang] = useState<'mr-IN' | 'hi-IN' | 'en-IN'>(
    customer.preferred_language === 'MARATHI'
      ? 'mr-IN'
      : customer.preferred_language === 'HINDI'
        ? 'hi-IN'
        : 'en-IN'
  );
  const [transcript, setTranscript] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [assistantReply, setAssistantReply] = useState(
    'नमस्कार! मराठी, हिंदी, Hinglish किंवा English मध्ये बोला — जसे "दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध ठेवा".'
  );
  const [clarification, setClarification] = useState('');
  const [providerNotice, setProviderNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<string>(PAYMENT_OPTIONS[0]);
  const [orderNote, setOrderNote] = useState('');
  const [orderSource, setOrderSource] = useState<'VOICE' | 'TEXT' | 'MANUAL'>('MANUAL');
  const [ttsEnabled, setTtsEnabled] = useState(false);

  const stopSpeechRef = useRef<(() => void) | null>(null);
  const idempotencyRef = useRef<string>(`ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const speechAvailable = isSpeechRecognitionSupported();

  async function interpretText(text: string, source: 'VOICE' | 'TEXT') {
    if (!text.trim() || !selectedShop) return;
    setIsParsing(true);
    setErrorMsg('');
    setClarification('');
    try {
      const res = await apiRequest<{
        matchedItems: Array<{ productId: string; quantity: number }>;
        unmatchedItems: string[];
        clarificationNeeded: boolean;
        clarificationQuestion: string;
        fulfillmentPreference: FulfillmentType | null;
        detectedLanguage: string;
        assistantReply: string;
        providerNotice: string;
      }>('/api/voice/interpret-order', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ transcript: text, language: lang, shopId: selectedShop.id }),
      });

      setAssistantReply(res.assistantReply);
      setProviderNotice(res.providerNotice);
      setOrderSource(source);
      if (res.clarificationNeeded && res.clarificationQuestion) {
        setClarification(res.clarificationQuestion);
      }
      if (ttsEnabled) speakText(res.assistantReply, res.detectedLanguage);

      if (res.fulfillmentPreference === 'DELIVERY' && selectedShop.delivery_enabled) {
        setFulfillment('DELIVERY');
      } else if (res.fulfillmentPreference === 'PICKUP') {
        setFulfillment('PICKUP');
      }

      if (res.matchedItems.length > 0) {
        const byId = new Map(products.map((p) => [p.id, p]));
        const nextMap = new Map(cart.map((c) => [c.product.id, c]));
        for (const m of res.matchedItems) {
          const prod = byId.get(m.productId);
          if (!prod) continue;
          const prev = nextMap.get(prod.id)?.quantity ?? 0;
          const capped = Math.min(prod.available_quantity, Number((prev + m.quantity).toFixed(2)));
          if (capped > 0) nextMap.set(prod.id, { product: prod, quantity: capped });
        }
        onSetCart(Array.from(nextMap.values()));
      }
      if (res.unmatchedItems.length > 0) {
        setErrorMsg(`Not available in ${selectedShop.name}: ${res.unmatchedItems.join(', ')}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not interpret order');
    } finally {
      setIsParsing(false);
    }
  }

  function handleMicToggle() {
    if (isListening) {
      stopSpeechRef.current?.();
      setIsListening(false);
      return;
    }
    setErrorMsg('');
    setIsListening(true);
    stopSpeechRef.current = startBrowserSpeech(
      lang,
      (text, isFinal) => {
        setTranscript(text);
        if (isFinal && text) {
          setIsListening(false);
          void interpretText(text, 'VOICE');
        }
      },
      () => setIsListening(false),
      (msg) => setErrorMsg(msg)
    );
  }

  async function handleConfirmOrder() {
    if (!selectedShop || cart.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<{ order: Order }>('/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: selectedShop.id,
          items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod,
          customerNote: orderNote,
          source: orderSource,
          deliveryAddress: customer.delivery_address,
          idempotencyKey: idempotencyRef.current,
        }),
      });
      idempotencyRef.current = `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      onSetCart([]);
      setTranscript('');
      setOrderNote('');
      onOrderPlaced(res.order);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Order placement failed');
    } finally {
      setIsSubmitting(false);
    }
  }

  const cartTotalPaise = cart.reduce((sum, c) => sum + Math.round(c.quantity * c.product.price_paise), 0);

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Bolkar Order — Voice Counter</h2>
          <p className="section-sub">
            Speaking to {selectedShop?.name ?? 'your neighbourhood kirana'} — items are verified against live prices before sending.
          </p>
        </div>
        <div className="chip-row">
          <button
            type="button"
            className="chip-btn hindi"
            aria-pressed={lang === 'mr-IN'}
            onClick={() => setLang('mr-IN')}
          >
            मराठी (Marathi)
          </button>
          <button
            type="button"
            className="chip-btn"
            aria-pressed={lang === 'hi-IN'}
            onClick={() => setLang('hi-IN')}
          >
            Hindi / Hinglish
          </button>
          <button
            type="button"
            className="chip-btn"
            aria-pressed={lang === 'en-IN'}
            onClick={() => setLang('en-IN')}
          >
            English (India)
          </button>
          <button
            type="button"
            className="chip-btn"
            aria-pressed={ttsEnabled}
            onClick={() => setTtsEnabled((v) => !v)}
          >
            <Volume2 size={14} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            Reply {ttsEnabled ? 'on' : 'off'}
          </button>
        </div>
      </div>

      <div className="two-col-split">
        {/* Left: Jaali-patterned Voice Counter */}
        <section className="voice-counter jaali-surface">
          <div className="mic-stage">
            <div className="mic-orb-wrap" data-listening={isListening}>
              <span className="mic-ring" aria-hidden="true" />
              <button
                type="button"
                className="mic-orb"
                data-listening={isListening}
                onClick={handleMicToggle}
                aria-label={isListening ? 'Stop listening' : 'Tap to speak grocery order'}
              >
                {isListening ? <MicOff size={32} aria-hidden="true" /> : <Mic size={32} aria-hidden="true" />}
              </button>
            </div>

            <VoiceWaveform listening={isListening} />

            <div>
              <strong>{isListening ? 'Listening — bolkar saman batayein...' : 'Tap mic to speak your list'}</strong>
              <p className="section-sub">
                {speechAvailable
                  ? 'Speak naturally in Hindi, Hinglish, or English, or tap a sample phrase below.'
                  : 'Browser mic is unavailable here; type your list or tap a sample phrase below.'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <input
              type="text"
              className="field-input"
              style={{ flex: '1 1 220px' }}
              placeholder="Live transcript or type: 2 kilo chawal, 1 packet doodh..."
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void interpretText(transcript, 'TEXT');
              }}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={isParsing || !transcript.trim()}
              onClick={() => void interpretText(transcript, 'TEXT')}
            >
              {isParsing ? 'Matching...' : 'Add to basket'}
            </button>
          </div>

          <div className="assistant-reply hindi" role="status">
            {assistantReply}
            {providerNotice && (
              <div className="section-sub" style={{ marginTop: '4px' }}>
                {providerNotice}
              </div>
            )}
          </div>

          {clarification && (
            <div className="notice-banner" role="alert">
              <strong>Need a quick clarification:</strong> {clarification}
            </div>
          )}

          {errorMsg && <div className="notice-banner notice-error">{errorMsg}</div>}

          <div>
            <span className="field-label">Try a natural Indian order</span>
            <div className="chip-row">
              {QUICK_PHRASES.map((phrase) => (
                <button
                  key={phrase}
                  type="button"
                  className="chip-btn hindi"
                  onClick={() => {
                    setTranscript(phrase);
                    void interpretText(phrase, 'VOICE');
                  }}
                >
                  “{phrase}”
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Editable Basket & Checkout */}
        <section className="paper-panel section-block">
          <div className="section-header">
            <h3>Your Kirana Basket</h3>
            <strong className="tabular" style={{ fontSize: '1.25rem', fontFamily: 'var(--font-display)' }}>
              {formatPaise(cartTotalPaise)}
            </strong>
          </div>

          {cart.length === 0 ? (
            <div className="well-panel">
              <p className="section-sub">
                Your basket is empty. Speak a phrase on the left or tap staples from the store shelf to begin.
              </p>
            </div>
          ) : (
            <>
              <ul className="order-items-list">
                {cart.map(({ product, quantity }) => (
                  <li key={product.id} style={{ alignItems: 'center' }}>
                    <div>
                      <strong>{product.name}</strong>{' '}
                      <span className="section-sub hindi">({product.local_name})</span>
                      <div className="section-sub tabular">
                        {formatPaise(product.price_paise)} / {product.unit}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                      <div className="qty-stepper">
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Remove one ${product.name}`}
                          onClick={() => onUpdateCart(product, -1)}
                        >
                          <Minus size={14} aria-hidden="true" />
                        </button>
                        <span className="tabular" style={{ minWidth: '22px', textAlign: 'center', fontWeight: 700 }}>
                          {quantity}
                        </span>
                        <button
                          type="button"
                          className="qty-btn"
                          aria-label={`Add one ${product.name}`}
                          disabled={quantity >= product.available_quantity}
                          onClick={() => onUpdateCart(product, 1)}
                        >
                          <Plus size={14} aria-hidden="true" />
                        </button>
                      </div>
                      <strong className="tabular" style={{ minWidth: '58px', textAlign: 'right' }}>
                        {formatPaise(Math.round(quantity * product.price_paise))}
                      </strong>
                    </div>
                  </li>
                ))}
              </ul>

              <div>
                <span className="field-label">How would you like to receive it?</span>
                <div className="chip-row">
                  <button
                    type="button"
                    className="chip-btn"
                    aria-pressed={fulfillment === 'PICKUP'}
                    onClick={() => setFulfillment('PICKUP')}
                  >
                    <Store size={14} aria-hidden="true" style={{ marginRight: '6px', verticalAlign: 'middle' }} />
                    Self Pickup
                  </button>
                  <button
                    type="button"
                    className="chip-btn"
                    disabled={!selectedShop?.delivery_enabled}
                    aria-pressed={fulfillment === 'DELIVERY'}
                    onClick={() => setFulfillment('DELIVERY')}
                  >
                    <Truck size={14} aria-hidden="true" style={{ marginRight: '6px', verticalAlign: 'middle' }} />
                    Home Delivery
                  </button>
                </div>
                {!selectedShop?.delivery_enabled && (
                  <p className="section-sub" style={{ marginTop: '4px' }}>
                    {selectedShop?.name} offers Self Pickup only.
                  </p>
                )}
              </div>

              <div>
                <label className="field-label" htmlFor="pay-method-select">
                  Payment choice (demo marker)
                </label>
                <select
                  id="pay-method-select"
                  className="field-select"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                >
                  {PAYMENT_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="order-note-input">
                  Note for shopkeeper (optional)
                </label>
                <input
                  id="order-note-input"
                  type="text"
                  className="field-input"
                  placeholder="e.g. Doodh fresh packet dena, gate par call karna"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value)}
                />
              </div>

              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%' }}
                disabled={isSubmitting}
                onClick={handleConfirmOrder}
              >
                <Check size={16} aria-hidden="true" />
                {isSubmitting ? 'Sending to dukaan...' : `Confirm & send order (${formatPaise(cartTotalPaise)})`}
              </button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/* ==================== CUSTOMER ORDERS ==================== */
export function CustomerOrdersView({
  orders,
  onRefresh,
  onOpenReceipt,
  onCancelOrder,
}: {
  orders: Order[];
  onRefresh: () => void;
  onOpenReceipt: (order: Order) => void;
  onCancelOrder: (orderId: string) => Promise<void>;
}) {
  const [confirmCancel, setConfirmCancel] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>My Orders</h2>
          <p className="section-sub">Live status synced with your neighbourhood shopkeeper</p>
        </div>
        <button type="button" className="btn-secondary btn-compact" onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="well-panel">No orders yet. Speak or pick staples from Home to place your first order.</div>
      ) : (
        <div className="ledger-list">
          {orders.map((ord) => {
            const step = progressIndex(ord.status);
            const steps = [
              'Pending',
              'Accepted',
              'Packing',
              ord.fulfillment_type === 'DELIVERY' ? 'Out for delivery' : 'Ready',
              'Completed',
            ];
            return (
              <article key={ord.id} className="order-card">
                <div className="order-head">
                  <div>
                    <strong>{ord.order_number}</strong>{' '}
                    <span className="section-sub">{ord.shop_name}</span>
                    <div className="section-sub">
                      {formatLocalTime(ord.created_at)} ({ord.source})
                    </div>
                  </div>
                  <span className={statusClass(ord.status)}>{statusLabel(ord.status)}</span>
                </div>

                {step >= 0 && (
                  <div className="progress-track" aria-label="Order progress">
                    {steps.map((label, idx) => (
                      <div key={label} className="progress-step" data-done={idx <= step}>
                        <div className="progress-bar" />
                        <span>{label}</span>
                      </div>
                    ))}
                  </div>
                )}

                <ul className="order-items-list">
                  {ord.items.map((it) => (
                    <li key={it.id}>
                      <span>
                        {it.product_name_snapshot} ({it.quantity} {it.unit_snapshot})
                      </span>
                      <span className="tabular">{formatPaise(it.line_total_paise)}</span>
                    </li>
                  ))}
                </ul>

                <div className="order-head">
                  <div>
                    <strong className="tabular">{formatPaise(ord.total_paise)}</strong>
                    <div className="section-sub">
                      {ord.fulfillment_type === 'DELIVERY' ? 'Home Delivery' : 'Self Pickup'} — {ord.payment_status}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    {ord.status === 'PENDING' && (
                      <button
                        type="button"
                        className="btn-danger-outline btn-compact"
                        onClick={() => setConfirmCancel(ord)}
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-compact"
                      onClick={() => onOpenReceipt(ord)}
                    >
                      <ReceiptText size={14} aria-hidden="true" />
                      Kirana Parchi
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {confirmCancel && (
        <ConfirmDialog
          title={`Cancel order ${confirmCancel.order_number}?`}
          description={`This cancels your pending order of ${formatPaise(confirmCancel.total_paise)} at ${confirmCancel.shop_name}.`}
          confirmLabel="Cancel order"
          danger
          busy={busy}
          onCancel={() => setConfirmCancel(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await onCancelOrder(confirmCancel.id);
              setConfirmCancel(null);
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </div>
  );
}

/* ==================== MONTHLY RATION ==================== */
export function CustomerRationView({
  ration,
  onReload,
  onOrderApproved,
}: {
  ration: RationPreview | null;
  onReload: () => Promise<void>;
  onOrderApproved: (order: Order) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [askApprove, setAskApprove] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  if (!ration) return <div className="well-panel">Loading monthly ration plan...</div>;

  async function togglePause() {
    if (!ration) return;
    setBusy(true);
    setErr('');
    try {
      await apiRequest(`/api/customers/${ration.plan.customer_id}/ration-plan/pause`, {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ paused: !ration.plan.is_paused }),
      });
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update schedule');
    } finally {
      setBusy(false);
    }
  }

  async function approveRation() {
    if (!ration || busy) return;
    setBusy(true);
    setErr('');
    setMsg('');
    try {
      const res = await apiRequest<{ order: Order }>(
        `/api/customers/${ration.plan.customer_id}/ration-plan/approve`,
        {
          method: 'POST',
          role: 'CUSTOMER',
          body: JSON.stringify({
            fulfillmentType: ration.plan.fulfillment_type,
            idempotencyKey: `ration_${ration.plan.id}_${Date.now()}`,
          }),
        }
      );
      setAskApprove(false);
      setMsg(`Ration order ${res.order.order_number} sent to shopkeeper!`);
      onOrderApproved(res.order);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not approve ration');
    } finally {
      setBusy(false);
    }
  }

  async function updateScheduleDay(day: number) {
    if (!ration) return;
    await apiRequest(`/api/customers/${ration.plan.customer_id}/ration-plan`, {
      method: 'PUT',
      role: 'CUSTOMER',
      body: JSON.stringify({
        schedule_day: day,
        fulfillment_type: ration.plan.fulfillment_type,
        requires_approval: Boolean(ration.plan.requires_approval),
        is_paused: Boolean(ration.plan.is_paused),
      }),
    });
    await onReload();
  }

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Monthly Ration Organiser</h2>
          <p className="section-sub">
            Preview draft only — BolKirana never submits a ration order without your explicit approval.
          </p>
        </div>
        <span className={ration.plan.is_paused ? 'status-tag status-cancelled' : 'status-tag status-ready'}>
          {ration.plan.is_paused ? 'Paused' : `Scheduled day ${ration.plan.schedule_day}`}
        </span>
      </div>

      {msg && <div className="notice-banner notice-success">{msg}</div>}
      {err && <div className="notice-banner notice-error">{err}</div>}

      <section className="paper-panel section-block">
        <div className="order-head">
          <div>
            <h3>Household monthly staples</h3>
            <p className="section-sub">
              Next date: {ration.plan.next_run_label} — live prices from shop catalogue
            </p>
          </div>
          <strong className="tabular" style={{ fontSize: '1.35rem', fontFamily: 'var(--font-display)' }}>
            {formatPaise(ration.estimatedTotalPaise)}
          </strong>
        </div>

        <ul className="order-items-list">
          {ration.items.map((item) => (
            <li key={item.id}>
              <span>
                <strong>{item.productName}</strong>{' '}
                <span className="section-sub hindi">({item.localName})</span> — {item.quantity} {item.unit}
              </span>
              <strong className="tabular">{formatPaise(item.lineTotalPaise)}</strong>
            </li>
          ))}
        </ul>

        <div className="order-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <label htmlFor="ration-day" className="section-sub">
              Monthly schedule:
            </label>
            <select
              id="ration-day"
              className="field-select"
              style={{ width: 'auto', minHeight: '38px' }}
              value={ration.plan.schedule_day}
              onChange={(e) => void updateScheduleDay(Number(e.target.value))}
            >
              {[1, 5, 10, 15, 20, 25].map((d) => (
                <option key={d} value={d}>
                  {d}th of every month
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn-secondary" disabled={busy} onClick={togglePause}>
              {ration.plan.is_paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
              {ration.plan.is_paused ? 'Resume plan' : 'Pause plan'}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy || Boolean(ration.plan.is_paused)}
              onClick={() => setAskApprove(true)}
            >
              <Check size={16} aria-hidden="true" />
              Approve &amp; order now
            </button>
          </div>
        </div>
      </section>

      {askApprove && (
        <ConfirmDialog
          title="Approve & send monthly ration?"
          description={`This will place a live order of ${ration.items.length} staples totalling ${formatPaise(ration.estimatedTotalPaise)} with your shopkeeper.`}
          confirmLabel="Confirm & send ration"
          busy={busy}
          onCancel={() => setAskApprove(false)}
          onConfirm={() => void approveRation()}
        />
      )}
    </div>
  );
}

/* ==================== GROCERY BUDGET ==================== */
export function CustomerBudgetView({
  customerId,
  spending,
  udhaar,
  onReload,
}: {
  customerId: string;
  spending: SpendingSummary | null;
  udhaar: CustomerUdhaarData | null;
  onReload: () => Promise<void>;
}) {
  const [limitInput, setLimitInput] = useState('');
  const [saving, setSaving] = useState(false);

  if (!spending) return <div className="well-panel">Loading household budget...</div>;

  const pct = spending.budgetLimitPaise > 0
    ? Math.min(100, Math.round((spending.orderSpendingPaise / spending.budgetLimitPaise) * 100))
    : 0;
  const isOver = spending.remainingPaise < 0;

  async function saveBudget() {
    const val = Number(limitInput);
    if (!Number.isFinite(val) || val <= 0) return;
    setSaving(true);
    try {
      await apiRequest(`/api/customers/${customerId}/budget`, {
        method: 'PUT',
        role: 'CUSTOMER',
        body: JSON.stringify({ budget_limit_inr: val }),
      });
      setLimitInput('');
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Household Grocery Budget</h2>
          <p className="section-sub">
            Tracks completed orders in {spending.month} — cancelled, rejected, and unapproved ration drafts are excluded.
          </p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-tile">
          <span className="kpi-label">Monthly limit</span>
          <span className="kpi-value tabular">{formatPaise(spending.budgetLimitPaise)}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Completed order spending</span>
          <span className="kpi-value tabular">{formatPaise(spending.orderSpendingPaise)}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">{isOver ? 'Over limit' : 'Remaining budget'}</span>
          <span className="kpi-value tabular">{formatPaise(Math.abs(spending.remainingPaise))}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Last month spent</span>
          <span className="kpi-value tabular">{formatPaise(spending.previousMonthSpentPaise)}</span>
        </div>
      </div>

      <section className="paper-panel section-block">
        <h3>Month-over-month grocery comparison</h3>
        <TremorBarList
          tone={isOver ? 'danger' : 'customer'}
          items={[
            {
              label: `This month (${spending.month})`,
              sublabel: `${pct}% of budget`,
              value: spending.orderSpendingPaise,
              valueText: formatPaise(spending.orderSpendingPaise),
            },
            {
              label: 'Previous month',
              sublabel: 'Baseline',
              value: spending.previousMonthSpentPaise,
              valueText: formatPaise(spending.previousMonthSpentPaise),
            },
            {
              label: 'Monthly target limit',
              value: spending.budgetLimitPaise,
              valueText: formatPaise(spending.budgetLimitPaise),
            },
          ]}
        />

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', paddingTop: '0.5rem' }}>
          <input
            type="number"
            min={500}
            step={500}
            className="field-input"
            style={{ maxWidth: '230px' }}
            placeholder="New limit in ₹ (e.g. 7000)"
            value={limitInput}
            onChange={(e) => setLimitInput(e.target.value)}
          />
          <button type="button" className="btn-primary" disabled={saving || !limitInput} onClick={saveBudget}>
            {saving ? 'Updating...' : 'Update monthly limit'}
          </button>
        </div>
      </section>

      <section className="paper-panel section-block">
        <h3>Completed grocery bills this month</h3>
        {spending.completedOrders.length === 0 ? (
          <p className="section-sub">No completed orders in {spending.month} yet.</p>
        ) : (
          <ul className="order-items-list">
            {spending.completedOrders.map((o) => (
              <li key={o.id}>
                <span>
                  <strong>{o.order_number}</strong> ({o.shop_name}) — {formatLocalTime(o.created_at)}
                </span>
                <strong className="tabular">{formatPaise(o.total_paise)}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      {udhaar && (
        <section className="paper-panel section-block">
          <div className="order-head">
            <div>
              <h3>My Udhaar Khata (Kirana Credit Ledger)</h3>
              <p className="section-sub">Synced live with your neighbourhood shopkeeper&apos;s khata</p>
            </div>
            <strong className="tabular" style={{ fontSize: '1.25rem', fontFamily: 'var(--font-display)' }}>
              {formatPaise(udhaar.totalBalancePaise)} due
            </strong>
          </div>
          {udhaar.entries.length === 0 ? (
            <p className="section-sub">No Udhaar khata entries recorded.</p>
          ) : (
            <ul className="order-items-list">
              {udhaar.entries.map((entry) => (
                <li key={entry.id}>
                  <span>
                    <span
                      className={entry.entry_type === 'PAYMENT' ? 'status-tag status-ready' : 'status-tag status-pending'}
                      style={{ marginRight: '8px' }}
                    >
                      {entry.entry_type === 'PAYMENT' ? 'Paid' : 'Udhaar'}
                    </span>
                    {entry.note} <span className="section-sub">({formatLocalTime(entry.created_at)})</span>
                  </span>
                  <strong className="tabular">
                    {entry.entry_type === 'PAYMENT' ? '−' : '+'}
                    {formatPaise(entry.amount_paise)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/* ==================== CUSTOMER PROFILE ==================== */
export function CustomerProfileView({
  customer,
  shops,
  onSaved,
}: {
  customer: CustomerProfile;
  shops: Shop[];
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(customer.display_name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(customer.delivery_address);
  const [language, setLanguage] = useState(customer.preferred_language);
  const [shopId, setShopId] = useState(customer.preferred_shop_id);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState('');

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSavedBanner('');
    try {
      await apiRequest('/api/demo/profile', {
        method: 'PATCH',
        role: 'CUSTOMER',
        body: JSON.stringify({
          display_name: name,
          phone,
          delivery_address: address,
          preferred_language: language,
          preferred_shop_id: shopId,
        }),
      });
      await onSaved();
      setSavedBanner('Household profile saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="paper-panel section-block" onSubmit={handleSave}>
      <div className="section-header">
        <div>
          <h2>Household Profile</h2>
          <p className="section-sub">Used for voice language preference and doorstep deliveries</p>
        </div>
        <MapPin size={20} aria-hidden="true" color="var(--color-customer)" />
      </div>

      {savedBanner && <div className="notice-banner notice-success">{savedBanner}</div>}

      <div className="form-grid">
        <div>
          <label className="field-label" htmlFor="prof-name">Household / customer name</label>
          <input id="prof-name" className="field-input" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <label className="field-label" htmlFor="prof-phone">Phone (demo contact)</label>
          <input id="prof-phone" className="field-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <label className="field-label" htmlFor="prof-lang">Preferred voice language</label>
          <select id="prof-lang" className="field-select" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="MARATHI">Marathi (मराठी)</option>
            <option value="HINGLISH">Hinglish</option>
            <option value="HINDI">Hindi (हिन्दी)</option>
            <option value="ENGLISH">English (India)</option>
          </select>
        </div>
        <div>
          <label className="field-label" htmlFor="prof-shop">Preferred kirana store</label>
          <select id="prof-shop" className="field-select" value={shopId} onChange={(e) => setShopId(e.target.value)}>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="field-label" htmlFor="prof-addr">Delivery address</label>
        <input id="prof-addr" className="field-input" value={address} onChange={(e) => setAddress(e.target.value)} />
      </div>

      <div>
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? 'Saving...' : 'Save household profile'}
        </button>
      </div>
    </form>
  );
}
