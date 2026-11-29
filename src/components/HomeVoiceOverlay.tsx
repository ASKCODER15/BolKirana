import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic,
  MicOff,
  X,
  Volume2,
  Check,
  RefreshCw,
  ShoppingBag,
  AlertCircle,
  Sparkles,
  Store,
  Truck,
} from 'lucide-react';
import {
  apiRequest,
  formatPaise,
  isSpeechRecognitionSupported,
  startBrowserSpeech,
  speakText,
} from '../api';
import type {
  Shop,
  Product,
  CartItem,
  Order,
  CustomerProfile,
  FulfillmentType,
} from '../types';

type VoicePhase =
  | 'IDLE'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'UNDERSTANDING'
  | 'CLARIFICATION'
  | 'CONFIRMATION'
  | 'SUCCESS';

const DEMO_SAMPLE_PHRASES = [
  'Raju bhaiya, do kilo atta, ek kilo chini, aadha kilo tur dal aur do packet doodh bhej dena',
  '1 kilo sugar and 1 kilo chini, 2 kg rice (tests smart synonym merge)',
  'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध ठेवा',
  '2 kilo arisi, 1 kilo sarkkarai, 2 packet paal',
  '2 kilo biyyam, 1 kilo chakkera, 2 packet paalu',
  '2 kilo akki, 1 kilo sakkare, 2 packet haalu',
  '2 kilo ari, 1 kilo panchasara, 2 packet paal',
];

const VOICE_LANGUAGES = [
  { code: 'mr-IN', label: 'मराठी (Marathi)' },
  { code: 'hi-IN', label: 'हिन्दी / Hinglish' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)' },
  { code: 'te-IN', label: 'తెలుగు (Telugu)' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ (Kannada)' },
  { code: 'ml-IN', label: 'മലയാളം (Malayalam)' },
  { code: 'en-IN', label: 'English (India)' },
] as const;

type VoiceLangCode = (typeof VOICE_LANGUAGES)[number]['code'];

const PAYMENT_OPTIONS = [
  'Pay at Pickup (Demo)',
  'Cash on Delivery (Demo)',
  'UPI Marked Paid (Demo)',
  'Cash Paid (Demo)',
  'Udhaar / Khata (Demo)',
];

export function HomeVoiceOverlay({
  open,
  customer,
  selectedShop,
  products,
  cart,
  onClose,
  onSetCart,
  onOrderPlaced,
  onOpenBasketDrawer,
}: {
  open: boolean;
  customer: CustomerProfile;
  selectedShop: Shop | null;
  products: Product[];
  cart: CartItem[];
  onClose: () => void;
  onSetCart: (items: CartItem[]) => void;
  onOrderPlaced: (order: Order) => void;
  onOpenBasketDrawer: () => void;
}) {
  const [phase, setPhase] = useState<VoicePhase>('IDLE');
  const [lang, setLang] = useState<VoiceLangCode>(() => {
    switch (customer.preferred_language) {
      case 'MARATHI': return 'mr-IN';
      case 'HINDI': return 'hi-IN';
      case 'TAMIL': return 'ta-IN';
      case 'TELUGU': return 'te-IN';
      case 'KANNADA': return 'kn-IN';
      case 'MALAYALAM': return 'ml-IN';
      default: return 'en-IN';
    }
  });
  const [transcript, setTranscript] = useState('');
  const [matchedItems, setMatchedItems] = useState<
    Array<{ product: Product; quantity: number; lineTotalPaise: number }>
  >([]);
  const [unmatchedItems, setUnmatchedItems] = useState<string[]>([]);
  const [semanticNotes, setSemanticNotes] = useState<string[]>([]);
  const [clarificationQuestion, setClarificationQuestion] = useState('');
  const [providerNotice, setProviderNotice] = useState('');
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<string>(PAYMENT_OPTIONS[0]);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [hasRealAudioMeter, setHasRealAudioMeter] = useState(false);

  const stopSpeechRef = useRef<(() => void) | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const idempotencyRef = useRef<string>(`voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const speechSupported = isSpeechRecognitionSupported();

  function stopAudioMeter() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
    setHasRealAudioMeter(false);
  }

  useEffect(() => {
    if (!open) {
      stopSpeechRef.current?.();
      stopAudioMeter();
      return;
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stopSpeechRef.current?.();
      stopAudioMeter();
    };
  }, [open, onClose]);

  async function startRealAudioMeter() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      setHasRealAudioMeter(true);

      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length / 255;
        setAudioLevel(Math.min(1, avg * 2.4));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // Do not fake audio meter if mic permission is not granted
      setHasRealAudioMeter(false);
    }
  }

  function startListening() {
    setErrorMsg('');
    setPhase('LISTENING');
    void startRealAudioMeter();
    stopSpeechRef.current = startBrowserSpeech(
      lang,
      (text, isFinal) => {
        setTranscript(text);
        if (isFinal && text) {
          stopAudioMeter();
          setPhase('TRANSCRIBING');
          void handleInterpret(text);
        }
      },
      () => {
        stopAudioMeter();
        setPhase((prev) => (prev === 'LISTENING' ? (transcript ? 'TRANSCRIBING' : 'IDLE') : prev));
      },
      (msg) => {
        stopAudioMeter();
        setErrorMsg(msg);
        setPhase('IDLE');
      }
    );
  }

  function stopListening() {
    stopSpeechRef.current?.();
    stopAudioMeter();
    setPhase(transcript.trim() ? 'TRANSCRIBING' : 'IDLE');
  }

  function buildConfirmationReadback(
    items: Array<{ product: Product; quantity: number; lineTotalPaise: number }>
  ): string {
    const shopLabel = selectedShop?.name || 'your kirana store';
    const listStr = items.map((i) => `${i.quantity} ${i.product.unit} ${i.product.name}`).join(', ');
    const total = items.reduce((s, i) => s + i.lineTotalPaise, 0);
    return `${shopLabel} se aapka order: ${listStr}. Total ${formatPaise(total)}. Kya main ye order shopkeeper ko bhej doon?`;
  }

  async function handleInterpret(text: string) {
    if (!text.trim() || !selectedShop) return;
    setErrorMsg('');
    setPhase('UNDERSTANDING');
    try {
      const res = await apiRequest<{
        matchedItems: Array<{ productId: string; quantity: number }>;
        unmatchedItems: string[];
        semanticNotes?: string[];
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

      setProviderNotice(res.providerNotice);
      setUnmatchedItems(res.unmatchedItems || []);
      setSemanticNotes(res.semanticNotes || []);

      if (res.fulfillmentPreference === 'DELIVERY' && selectedShop.delivery_enabled) {
        setFulfillment('DELIVERY');
      } else if (res.fulfillmentPreference === 'PICKUP') {
        setFulfillment('PICKUP');
      }

      const byId = new Map(products.map((p) => [p.id, p]));
      const resolved: Array<{ product: Product; quantity: number; lineTotalPaise: number }> = [];
      for (const m of res.matchedItems) {
        const prod = byId.get(m.productId);
        if (!prod || !prod.is_available || prod.available_quantity <= 0) continue;
        const safeQty = Math.min(prod.available_quantity, m.quantity);
        resolved.push({
          product: prod,
          quantity: safeQty,
          lineTotalPaise: Math.round(safeQty * prod.price_paise),
        });
      }

      setMatchedItems(resolved);

      if (resolved.length === 0 || res.clarificationNeeded) {
        setClarificationQuestion(
          res.clarificationQuestion ||
            `We couldn't match those items in ${selectedShop.name}. Please speak or edit your list below.`
        );
        setPhase('CLARIFICATION');
        return;
      }

      // Sync matched items into the live basket (without auto-placing!)
      const merged = new Map(cart.map((c) => [c.product.id, c]));
      for (const item of resolved) {
        merged.set(item.product.id, { product: item.product, quantity: item.quantity });
      }
      onSetCart(Array.from(merged.values()));

      const readback = buildConfirmationReadback(resolved);
      speakText(readback, lang);
      setPhase('CONFIRMATION');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not interpret order');
      setPhase('TRANSCRIBING');
    }
  }

  async function handleExplicitConfirmOrder() {
    if (!selectedShop || matchedItems.length === 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiRequest<{ order: Order }>('/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: selectedShop.id,
          items: matchedItems.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod,
          source: 'VOICE',
          deliveryAddress: customer.delivery_address,
          idempotencyKey: idempotencyRef.current,
        }),
      });
      idempotencyRef.current = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setConfirmedOrder(res.order);
      onSetCart([]);
      setPhase('SUCCESS');
      speakText(`Order ${res.order.order_number} confirmed and sent to ${res.order.shop_name}.`, lang);
      onOrderPlaced(res.order);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Order submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  function updateMatchedQty(productId: string, delta: number) {
    setMatchedItems((prev) =>
      prev
        .map((item) => {
          if (item.product.id !== productId) return item;
          const next = Math.min(item.product.available_quantity, Number((item.quantity + delta).toFixed(2)));
          return next <= 0
            ? null
            : { ...item, quantity: next, lineTotalPaise: Math.round(next * item.product.price_paise) };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    );
  }

  const totalPaise = matchedItems.reduce((s, i) => s + i.lineTotalPaise, 0);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="voice-overlay-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.section
            className="voice-overlay-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="BolKirana Voice Order Counter"
            initial={{ y: 36, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 36, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
          >
            <div className="order-head">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="status-tag status-active">{phase}</span>
                  <strong style={{ fontSize: '1.12rem' }}>Bolkar Order</strong>
                </div>
                <p className="section-sub">
                  Ordering from <strong>{selectedShop?.name ?? 'your kirana'}</strong> · Explicit confirmation required before sending
                </p>
              </div>
              <button type="button" className="btn-secondary btn-compact" onClick={onClose}>
                <X size={15} aria-hidden="true" />
                Close
              </button>
            </div>

            {/* 7-Language Selector */}
            <div className="chip-row">
              {VOICE_LANGUAGES.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className="chip-btn"
                  aria-pressed={lang === item.code}
                  onClick={() => setLang(item.code)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {errorMsg && (
              <div className="notice-banner notice-error" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <AlertCircle size={16} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* IDLE / LISTENING / TRANSCRIBING / UNDERSTANDING */}
            {(phase === 'IDLE' || phase === 'LISTENING' || phase === 'TRANSCRIBING' || phase === 'UNDERSTANDING') && (
              <div className="voice-overlay-stage">
                <button
                  type="button"
                  className={`mic-orb-btn ${phase === 'LISTENING' ? 'listening' : ''}`}
                  disabled={!speechSupported && phase !== 'LISTENING'}
                  onClick={phase === 'LISTENING' ? stopListening : startListening}
                  aria-label={phase === 'LISTENING' ? 'Stop listening' : 'Tap microphone to speak grocery list'}
                >
                  {phase === 'LISTENING' ? <MicOff size={32} /> : <Mic size={32} />}
                </button>

                {phase === 'LISTENING' ? (
                  <div className="audio-meter-box">
                    <strong>Listening in {lang === 'mr-IN' ? 'Marathi' : lang === 'hi-IN' ? 'Hindi/Hinglish' : 'English'}…</strong>
                    {hasRealAudioMeter ? (
                      <div className="real-audio-meter" aria-label="Live microphone input level">
                        <div className="real-audio-fill" style={{ transform: `scaleX(${Math.max(0.06, audioLevel)})` }} />
                      </div>
                    ) : (
                      <span className="section-sub">Speech recognition active (browser audio meter unavailable)</span>
                    )}
                  </div>
                ) : phase === 'UNDERSTANDING' ? (
                  <div className="audio-meter-box">
                    <strong>Matching against {selectedShop?.name} shelf &amp; live prices…</strong>
                  </div>
                ) : (
                  <div className="audio-meter-box">
                    <strong>{speechSupported ? 'Tap mic and speak naturally' : 'Browser mic unavailable — type or tap a phrase'}</strong>
                    <span className="section-sub">
                      Example: “Raju bhaiya, do kilo atta, ek kilo chini, aadha kilo tur dal aur do packet doodh bhej dena”
                    </span>
                  </div>
                )}

                <div className="voice-input-row">
                  <input
                    type="text"
                    className="field-input"
                    placeholder="Edit recognized speech or type your grocery list..."
                    value={transcript}
                    onChange={(e) => {
                      setTranscript(e.target.value);
                      if (phase === 'IDLE') setPhase('TRANSCRIBING');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && transcript.trim()) void handleInterpret(transcript);
                    }}
                  />
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!transcript.trim() || phase === 'UNDERSTANDING'}
                    onClick={() => void handleInterpret(transcript)}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    Match shelf
                  </button>
                </div>

                <div className="chip-row">
                  {DEMO_SAMPLE_PHRASES.map((phrase) => (
                    <button
                      key={phrase}
                      type="button"
                      className="chip-btn hindi"
                      style={{ textAlign: 'left', fontSize: '0.8rem' }}
                      onClick={() => {
                        setTranscript(phrase);
                        void handleInterpret(phrase);
                      }}
                    >
                      “{phrase}”
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* CLARIFICATION */}
            {phase === 'CLARIFICATION' && (
              <div className="well-panel section-block">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <AlertCircle size={18} color="var(--color-warning)" aria-hidden="true" />
                  <strong>Clarification needed</strong>
                </div>
                <p className="hindi">{clarificationQuestion}</p>
                {semanticNotes.length > 0 && (
                  <div className="notice-banner notice-success" style={{ fontSize: '0.82rem' }}>
                    <strong>Semantic AI Intelligence:</strong> {semanticNotes.join(' ')}
                  </div>
                )}

                {unmatchedItems.length > 0 && (
                  <p className="section-sub">Not found in {selectedShop?.name}: {unmatchedItems.join(', ')}</p>
                )}
                <div className="voice-input-row">
                  <input
                    type="text"
                    className="field-input"
                    value={transcript}
                    onChange={(e) => setTranscript(e.target.value)}
                  />
                  <button type="button" className="btn-primary" onClick={() => void handleInterpret(transcript)}>
                    Try again
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => setPhase('IDLE')}>
                    Speak again
                  </button>
                </div>
              </div>
            )}

            {/* CONFIRMATION (EXPLICIT APPROVAL REQUIRED) */}
            {phase === 'CONFIRMATION' && (
              <div className="section-block">
                <div className="voice-readback-card">
                  <div className="order-head">
                    <strong>Order Read-back Confirmation</strong>
                    <button
                      type="button"
                      className="btn-secondary btn-compact"
                      onClick={() => speakText(buildConfirmationReadback(matchedItems), lang)}
                    >
                      <Volume2 size={14} aria-hidden="true" />
                      Repeat summary
                    </button>
                  </div>
                  <p className="hindi" style={{ marginTop: '6px', fontSize: '0.94rem', lineHeight: 1.5 }}>
                    “{buildConfirmationReadback(matchedItems)}”
                  </p>
                </div>

                {semanticNotes.length > 0 && (
                  <div className="notice-banner notice-success" style={{ fontSize: '0.82rem' }}>
                    <strong>Semantic AI Intelligence:</strong> {semanticNotes.join(' ')}
                  </div>
                )}

                {unmatchedItems.length > 0 && (
                  <div className="notice-banner">
                    Unavailable / unmatched at {selectedShop?.name}: <strong>{unmatchedItems.join(', ')}</strong>
                  </div>
                )}

                <ul className="order-items-list">
                  {matchedItems.map(({ product, quantity, lineTotalPaise }) => (
                    <li key={product.id} style={{ alignItems: 'center', padding: '6px 0' }}>
                      <div>
                        <strong>{product.name}</strong>{' '}
                        <span className="section-sub hindi">({product.local_name})</span>
                        <div className="section-sub tabular">
                          {formatPaise(product.price_paise)} / {product.unit} · Stock: {product.available_quantity} {product.unit}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <div className="qty-stepper">
                          <button
                            type="button"
                            className="qty-btn"
                            aria-label={`Decrease ${product.name}`}
                            onClick={() => updateMatchedQty(product.id, -1)}
                          >
                            −
                          </button>
                          <span className="tabular" style={{ minWidth: '48px', textAlign: 'center', fontWeight: 700, fontSize: '0.84rem' }}>
                            {quantity} {product.unit}
                          </span>
                          <button
                            type="button"
                            className="qty-btn"
                            aria-label={`Increase ${product.name}`}
                            disabled={quantity >= product.available_quantity}
                            onClick={() => updateMatchedQty(product.id, 1)}
                          >
                            +
                          </button>
                        </div>
                        <strong className="tabular" style={{ minWidth: '64px', textAlign: 'right' }}>
                          {formatPaise(lineTotalPaise)}
                        </strong>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="form-grid">
                  <div>
                    <label className="field-label">Fulfillment</label>
                    <div className="chip-row">
                      <button
                        type="button"
                        className="chip-btn"
                        aria-pressed={fulfillment === 'PICKUP'}
                        onClick={() => setFulfillment('PICKUP')}
                      >
                        <Store size={14} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
                        Self Pickup
                      </button>
                      <button
                        type="button"
                        className="chip-btn"
                        aria-pressed={fulfillment === 'DELIVERY'}
                        disabled={!selectedShop?.delivery_enabled}
                        onClick={() => setFulfillment('DELIVERY')}
                      >
                        <Truck size={14} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
                        Home Delivery
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="voice-pay-select">Payment (Demo)</label>
                    <select
                      id="voice-pay-select"
                      className="field-input"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                    >
                      {PAYMENT_OPTIONS.map((pm) => (
                        <option key={pm} value={pm}>{pm}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="order-head" style={{ borderTop: '1px solid var(--color-border)', paddingTop: '0.75rem' }}>
                  <span>Verified Backend Total</span>
                  <strong className="tabular" style={{ fontSize: '1.35rem', fontFamily: 'var(--font-display)' }}>
                    {formatPaise(totalPaise)}
                  </strong>
                </div>

                <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: '1 1 200px' }}
                    disabled={submitting || matchedItems.length === 0}
                    onClick={() => void handleExplicitConfirmOrder()}
                  >
                    <Check size={16} aria-hidden="true" />
                    {submitting ? 'Sending order…' : 'Yes, send order to shopkeeper'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      onClose();
                      onOpenBasketDrawer();
                    }}
                  >
                    <ShoppingBag size={15} aria-hidden="true" />
                    Edit in basket
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setPhase('IDLE');
                      setMatchedItems([]);
                    }}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    Cancel / Re-speak
                  </button>
                </div>
              </div>
            )}

            {/* SUCCESS */}
            {phase === 'SUCCESS' && confirmedOrder && (
              <div className="well-panel section-block" style={{ textAlign: 'center', padding: '1.5rem' }}>
                <motion.div
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 400, damping: 24 }}
                  className="voice-success-badge"
                >
                  <Check size={28} />
                </motion.div>
                <h3>Order {confirmedOrder.order_number} Sent!</h3>
                <p className="section-sub">
                  Sent to <strong>{confirmedOrder.shop_name}</strong> · Total{' '}
                  <strong className="tabular">{formatPaise(confirmedOrder.total_paise)}</strong> · {confirmedOrder.fulfillment_type}
                </p>
                <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', marginTop: '0.5rem' }}>
                  <button type="button" className="btn-primary" onClick={onClose}>
                    Done
                  </button>
                </div>
              </div>
            )}

            {providerNotice && (
              <p className="section-sub" style={{ fontSize: '0.75rem', borderTop: '1px solid var(--color-border)', paddingTop: '0.5rem' }}>
                Engine: {providerNotice}
              </p>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
