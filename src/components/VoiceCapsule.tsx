import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic,
  Square,
  X,
  Check,
  Volume2,
  AlertCircle,
  Sparkles,
  RotateCcw,
  ChevronDown,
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
  UserRole,
  Shop,
  Product,
  Order,
  CustomerProfile,
  FulfillmentType,
  ShopkeeperVoiceCommandProposal,
  OrderStatus,
} from '../types';

export type VoiceCapsuleState =
  | 'IDLE'
  | 'PERMISSION_REQUEST'
  | 'LISTENING'
  | 'TRANSCRIBING'
  | 'UNDERSTANDING'
  | 'REVIEW_READY'
  | 'CONFIRMATION_REQUIRED'
  | 'SUCCESS'
  | 'ERROR';

const CAPSULE_LANGUAGES = [
  { code: 'hi-IN', short: 'हिन्दी', label: 'Hindi / Hinglish' },
  { code: 'mr-IN', short: 'मराठी', label: 'Marathi' },
  { code: 'ta-IN', short: 'தமிழ்', label: 'Tamil' },
  { code: 'te-IN', short: 'తెలుగు', label: 'Telugu' },
  { code: 'kn-IN', short: 'ಕನ್ನಡ', label: 'Kannada' },
  { code: 'ml-IN', short: 'മലയാളം', label: 'Malayalam' },
  { code: 'en-IN', short: 'EN', label: 'English (India)' },
] as const;

type CapsuleLangCode = (typeof CAPSULE_LANGUAGES)[number]['code'];

const CUSTOMER_SAMPLES = [
  'दो kilo atta और one packet milk, please deliver to my home',
  'एक kilo sugar aur two packet दूध भेज देना',
  'Raju bhaiya, do kilo atta, ek kilo chini aur do packet doodh bhej dena',
  'दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध घरी पाठवा',
  '2 kilo arisi, 1 kilo sarkkarai, 2 packet paal',
  '2 kilo biyyam, 1 kilo chakkera, 2 packet paalu',
  '2 kilo akki, 1 kilo sakkare, 2 packet haalu',
  '2 kilo ari, 1 kilo panchasara, 2 packet paal',
];

const SHOPKEEPER_SAMPLES = [
  'आज कितने orders आए?',
  'आटा का stock 20 किलो कर दो',
  'चाय का price 150 रुपये कर दो',
  'Ananya का उधार कितना है?',
];

export function VoiceCapsule({
  role,
  customer,
  shop,
  products,
  onOrderPlaced,
  onShopMutated,
}: {
  role: UserRole;
  customer: CustomerProfile | null;
  shop: Shop | null;
  products: Product[];
  onOrderPlaced?: (order: Order) => void;
  onShopMutated?: () => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [machineState, setMachineState] = useState<VoiceCapsuleState>('IDLE');
  const [lang, setLang] = useState<CapsuleLangCode>('hi-IN');
  const [transcript, setTranscript] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [waveBars, setWaveBars] = useState<number[]>([0.15, 0.22, 0.18, 0.25, 0.16, 0.2, 0.14]);
  const [hasRealAudio, setHasRealAudio] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Customer matched state
  const [matchedItems, setMatchedItems] = useState<
    Array<{ product: Product; quantity: number; lineTotalPaise: number }>
  >([]);
  const [unmatchedItems, setUnmatchedItems] = useState<string[]>([]);
  const [semanticNotes, setSemanticNotes] = useState<string[]>([]);
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);

  // Shopkeeper proposal state
  const [shopProposal, setShopProposal] = useState<ShopkeeperVoiceCommandProposal | null>(null);
  const [shopSuccessMsg, setShopSuccessMsg] = useState('');

  const stopSpeechRef = useRef<(() => void) | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const idempotencyRef = useRef<string>(`cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

  const speechSupported = isSpeechRecognitionSupported();
  const activeLang = CAPSULE_LANGUAGES.find((l) => l.code === lang) ?? CAPSULE_LANGUAGES[0];

  function stopHardwareMic() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setHasRealAudio(false);
  }

  useEffect(() => {
    return () => {
      stopSpeechRef.current?.();
      stopHardwareMic();
    };
  }, []);

  // Reset capsule cleanly on role switch
  useEffect(() => {
    stopSpeechRef.current?.();
    stopHardwareMic();
    setMachineState('IDLE');
    setExpanded(false);
    setTranscript('');
    setErrorText('');
    setMatchedItems([]);
    setShopProposal(null);
    setCreatedOrder(null);
    setShopSuccessMsg('');
  }, [role]);

  async function startListeningFlow() {
    setExpanded(true);
    setErrorText('');
    setCreatedOrder(null);
    setShopSuccessMsg('');

    if (!speechSupported) {
      setErrorText('Browser speech recognition is unavailable here. Use the text box or sample phrases below.');
      setMachineState('ERROR');
      return;
    }

    setMachineState('PERMISSION_REQUEST');
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const bins = new Uint8Array(analyser.frequencyBinCount);
          setHasRealAudio(true);

          const pump = () => {
            analyser.getByteFrequencyData(bins);
            const nextBars = [1, 3, 5, 7, 9, 11, 13].map((idx) =>
              Math.max(0.14, Math.min(1, (bins[idx] ?? 0) / 170))
            );
            setWaveBars(nextBars);
            rafRef.current = requestAnimationFrame(pump);
          };
          pump();
        }
      }
    } catch {
      setErrorText('Microphone permission denied. Allow microphone access or type your request below.');
      setMachineState('ERROR');
      return;
    }

    setElapsedSec(0);
    setMachineState('LISTENING');
    timerRef.current = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);

    let captured = '';
    stopSpeechRef.current = startBrowserSpeech(
      lang,
      (text, isFinal) => {
        captured = text;
        setTranscript(text);
        setMachineState('TRANSCRIBING');
        if (isFinal && text) {
          stopHardwareMic();
          void interpretInput(text);
        }
      },
      () => {
        stopHardwareMic();
        if (!captured) {
          setErrorText('No speech detected. Tap retry or choose a sample phrase below.');
          setMachineState('ERROR');
        }
      },
      (msg) => {
        stopHardwareMic();
        setErrorText(msg);
        setMachineState('ERROR');
      }
    );
  }

  function handleStopMic() {
    stopSpeechRef.current?.();
    stopHardwareMic();
    if (transcript.trim()) {
      void interpretInput(transcript);
    } else {
      setMachineState('IDLE');
    }
  }

  function handleCancelCapsule() {
    stopSpeechRef.current?.();
    stopHardwareMic();
    setMachineState('IDLE');
    setExpanded(false);
    setErrorText('');
    setTranscript('');
  }

  async function interpretInput(text: string) {
    if (!text.trim() || !shop) return;
    setExpanded(true);
    setErrorText('');
    setMachineState('UNDERSTANDING');

    try {
      if (role === 'SHOPKEEPER') {
        const res = await apiRequest<ShopkeeperVoiceCommandProposal>(
          '/api/voice/interpret-shopkeeper-command',
          {
            method: 'POST',
            role: 'SHOPKEEPER',
            body: JSON.stringify({ transcript: text, shopId: shop.id }),
          }
        );
        setShopProposal(res);
        if (res.spokenSummary) speakText(res.spokenSummary, lang);
        setMachineState(res.requiresConfirmation ? 'CONFIRMATION_REQUIRED' : 'REVIEW_READY');
        return;
      }

      const res = await apiRequest<{
        matchedItems: Array<{ productId: string; quantity: number }>;
        unmatchedItems: string[];
        semanticNotes?: string[];
        fulfillmentPreference: FulfillmentType | null;
        assistantReply: string;
      }>('/api/voice/interpret-order', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({ transcript: text, language: lang, shopId: shop.id }),
      });

      setUnmatchedItems(res.unmatchedItems || []);
      setSemanticNotes(res.semanticNotes || []);
      if (res.fulfillmentPreference === 'DELIVERY' && shop.delivery_enabled) {
        setFulfillment('DELIVERY');
      } else {
        setFulfillment('PICKUP');
      }

      const byId = new Map(products.map((p) => [p.id, p]));
      const resolved = res.matchedItems
        .map((m) => {
          const prod = byId.get(m.productId);
          if (!prod || !prod.is_available || prod.available_quantity <= 0) return null;
          const safeQty = Math.min(prod.available_quantity, m.quantity);
          return {
            product: prod,
            quantity: safeQty,
            lineTotalPaise: Math.round(safeQty * prod.price_paise),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      setMatchedItems(resolved);
      if (resolved.length === 0) {
        setErrorText(`Product not found in ${shop.name}. Try naming staples like atta, rice, sugar, milk, or dal.`);
        setMachineState('ERROR');
        return;
      }

      const total = resolved.reduce((s, i) => s + i.lineTotalPaise, 0);
      const summary = resolved.map((i) => `${i.quantity} ${i.product.unit} ${i.product.name}`).join(', ');
      speakText(
        `${shop.name} order: ${summary}. Total ${formatPaise(total)}. Kya main yeh order dukaan par bhej doon?`,
        lang
      );
      setMachineState('CONFIRMATION_REQUIRED');
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Network unavailable. Please retry.');
      setMachineState('ERROR');
    }
  }

  async function confirmCustomerOrder() {
    if (!shop || !customer || matchedItems.length === 0 || submitting) return;
    setSubmitting(true);
    setErrorText('');
    try {
      const res = await apiRequest<{ order: Order }>('/api/orders', {
        method: 'POST',
        role: 'CUSTOMER',
        body: JSON.stringify({
          shopId: shop.id,
          items: matchedItems.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
          fulfillmentType: fulfillment,
          paymentMethod: 'Pay at Pickup (Demo)',
          source: 'VOICE',
          deliveryAddress: customer.delivery_address,
          idempotencyKey: idempotencyRef.current,
        }),
      });
      idempotencyRef.current = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setCreatedOrder(res.order);
      setMachineState('SUCCESS');
      speakText(`Order ${res.order.order_number} sent to ${res.order.shop_name}.`, lang);
      onOrderPlaced?.(res.order);
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Order submission failed.');
      setMachineState('ERROR');
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmShopkeeperMutation() {
    if (!shop || !shopProposal || !shopProposal.requiresConfirmation || submitting) return;
    setSubmitting(true);
    setErrorText('');
    try {
      const p = shopProposal.payload;
      if (shopProposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
        await apiRequest(`/api/products/${String(p.productId)}/stock-adjustments`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ action: p.action, quantity: Number(p.quantity), note: 'Voice Capsule' }),
        });
      } else if (shopProposal.kind === 'PRICE_UPDATE' && p.productId) {
        await apiRequest(`/api/products/${String(p.productId)}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ price_paise: Number(p.price_paise) }),
        });
      } else if (shopProposal.kind === 'CREATE_PRODUCT') {
        await apiRequest(`/api/shops/${shop.id}/products`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify(p),
        });
      } else if (shopProposal.kind === 'SHOP_PROFILE_UPDATE') {
        await apiRequest(`/api/shops/${shop.id}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ phone: String(p.phone || '') }),
        });
      } else if (shopProposal.kind === 'ORDER_STATUS' && p.orderId && p.status) {
        await apiRequest(`/api/orders/${String(p.orderId)}/status`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ status: p.status as OrderStatus }),
        });
      }
      await onShopMutated?.();
      setShopSuccessMsg(`${shopProposal.targetLabel} updated to ${shopProposal.proposedValue}`);
      setMachineState('SUCCESS');
    } catch (e) {
      setErrorText(e instanceof Error ? e.message : 'Could not apply shopkeeper update.');
      setMachineState('ERROR');
    } finally {
      setSubmitting(false);
    }
  }

  const totalPaise = matchedItems.reduce((s, i) => s + i.lineTotalPaise, 0);
  const timerStr = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`;

  return (
    <div className="voice-capsule-anchor" data-role={role}>
      <motion.div
        layout
        className={`voice-capsule-pill ${expanded ? 'expanded' : ''}`}
        data-state={machineState}
        transition={{ type: 'spring', stiffness: 440, damping: 36 }}
      >
        {/* Compact Top Pill Header */}
        <div className="vc-bar">
          <button
            type="button"
            className="vc-trigger"
            onClick={() => (expanded ? setExpanded(false) : setExpanded(true))}
            aria-expanded={expanded}
            aria-label="Toggle BolKirana Voice Capsule"
          >
            <img src="/assets/bolkirana-customer-256.png" alt="" className="vc-mark" />
            <span className="vc-status-text">
              {machineState === 'LISTENING'
                ? `Listening · ${timerStr}`
                : machineState === 'UNDERSTANDING'
                  ? 'Matching shelf…'
                  : machineState === 'CONFIRMATION_REQUIRED'
                    ? 'Confirm action'
                    : role === 'SHOPKEEPER'
                      ? 'Dukaan Voice · Tap to speak'
                      : 'Tap to speak'}
            </span>
            <span className="vc-lang-pill">{activeLang.short}</span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 160ms ease' }}
            />
          </button>

          <button
            type="button"
            className={`vc-mic-btn ${machineState === 'LISTENING' ? 'recording' : ''}`}
            onClick={() => (machineState === 'LISTENING' ? handleStopMic() : void startListeningFlow())}
            aria-label={machineState === 'LISTENING' ? 'Stop recording' : 'Start voice dictation'}
          >
            {machineState === 'LISTENING' ? <Square size={14} /> : <Mic size={15} />}
          </button>
        </div>

        {/* Smooth Downward Expanded Panel */}
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              className="vc-panel"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
            >
              {/* Language Ribbon */}
              <div className="vc-lang-row">
                {CAPSULE_LANGUAGES.map((l) => (
                  <button
                    key={l.code}
                    type="button"
                    className="vc-lang-chip"
                    aria-pressed={lang === l.code}
                    onClick={() => setLang(l.code)}
                  >
                    {l.short}
                  </button>
                ))}
                <button
                  type="button"
                  className="vc-close-btn"
                  onClick={handleCancelCapsule}
                  aria-label="Close Voice Capsule"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Real Active Mic Waveform (ONLY rendered when mic is actively listening) */}
              {machineState === 'LISTENING' && (
                <div className="vc-wave-box">
                  <span className="vc-rec-dot" aria-hidden="true" />
                  <span className="tabular" style={{ fontSize: '0.8rem', fontWeight: 700 }}>{timerStr}</span>
                  {hasRealAudio ? (
                    <div className="vc-bars" aria-label="Live microphone waveform">
                      {waveBars.map((lvl, i) => (
                        <span
                          key={i}
                          className="vc-bar-item"
                          style={{ transform: `scaleY(${lvl})` }}
                        />
                      ))}
                    </div>
                  ) : (
                    <span style={{ fontSize: '0.76rem', opacity: 0.85 }}>Mic active…</span>
                  )}
                  <button type="button" className="vc-mini-btn" onClick={handleStopMic}>
                    Stop
                  </button>
                  <button type="button" className="vc-mini-btn ghost" onClick={handleCancelCapsule}>
                    Cancel
                  </button>
                </div>
              )}

              {/* Transcript Input + Sample Phrases (IDLE / TRANSCRIBING / ERROR) */}
              {(machineState === 'IDLE' ||
                machineState === 'PERMISSION_REQUEST' ||
                machineState === 'TRANSCRIBING' ||
                machineState === 'UNDERSTANDING' ||
                machineState === 'ERROR') && (
                <div className="vc-input-block">
                  {errorText && (
                    <div className="vc-error-box">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>{errorText}</span>
                    </div>
                  )}
                  <div className="vc-input-row">
                    <input
                      type="text"
                      className="vc-input"
                      placeholder={
                        role === 'SHOPKEEPER'
                          ? 'Speak or type: "आटा का stock 20 किलो कर दो"'
                          : 'Speak or type: "2 kilo atta, 1 kilo chini, 2 packet doodh"'
                      }
                      value={transcript}
                      onChange={(e) => setTranscript(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && transcript.trim()) void interpretInput(transcript);
                      }}
                    />
                    <button
                      type="button"
                      className="vc-go-btn"
                      disabled={!transcript.trim() || machineState === 'UNDERSTANDING'}
                      onClick={() => void interpretInput(transcript)}
                    >
                      <Sparkles size={13} />
                      {machineState === 'UNDERSTANDING' ? '…' : 'Go'}
                    </button>
                  </div>
                  <div className="vc-samples">
                    {(role === 'SHOPKEEPER' ? SHOPKEEPER_SAMPLES : CUSTOMER_SAMPLES).slice(0, 4).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="vc-sample-chip"
                        onClick={() => {
                          setTranscript(s);
                          void interpretInput(s);
                        }}
                      >
                        “{s}”
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* CUSTOMER CONFIRMATION_REQUIRED */}
              {role === 'CUSTOMER' && machineState === 'CONFIRMATION_REQUIRED' && (
                <div className="vc-confirm-box">
                  <div className="vc-confirm-head">
                    <strong className="hindi">क्या मैं यह ऑर्डर दुकान पर भेज दूँ?</strong>
                    <button
                      type="button"
                      className="vc-mini-btn ghost"
                      onClick={() =>
                        speakText(
                          `${shop?.name ?? 'Store'} total ${formatPaise(totalPaise)}. Kya main yeh order dukaan par bhej doon?`,
                          lang
                        )
                      }
                    >
                      <Volume2 size={13} />
                    </button>
                  </div>
                  {semanticNotes.length > 0 && (
                    <div className="vc-note-ok">{semanticNotes[0]}</div>
                  )}
                  <ul className="vc-item-list">
                    {matchedItems.map(({ product, quantity, lineTotalPaise }) => (
                      <li key={product.id}>
                        <span>
                          {product.name} ({quantity} {product.unit}) · Stock {product.available_quantity}
                        </span>
                        <strong className="tabular">{formatPaise(lineTotalPaise)}</strong>
                      </li>
                    ))}
                  </ul>
                  {unmatchedItems.length > 0 && (
                    <div className="vc-error-box">Not available: {unmatchedItems.join(', ')}</div>
                  )}
                  <div className="vc-fulfill-row">
                    <button
                      type="button"
                      className="vc-lang-chip"
                      aria-pressed={fulfillment === 'PICKUP'}
                      onClick={() => setFulfillment('PICKUP')}
                    >
                      <Store size={12} /> Pickup
                    </button>
                    <button
                      type="button"
                      className="vc-lang-chip"
                      aria-pressed={fulfillment === 'DELIVERY'}
                      disabled={!shop?.delivery_enabled}
                      onClick={() => setFulfillment('DELIVERY')}
                    >
                      <Truck size={12} /> Delivery
                    </button>
                    <strong className="tabular" style={{ marginLeft: 'auto', fontSize: '0.96rem' }}>
                      Total {formatPaise(totalPaise)}
                    </strong>
                  </div>
                  <div className="vc-action-row">
                    <button
                      type="button"
                      className="vc-go-btn"
                      disabled={submitting}
                      onClick={() => void confirmCustomerOrder()}
                    >
                      <Check size={14} />
                      {submitting ? 'Sending…' : 'Yes, send order'}
                    </button>
                    <button
                      type="button"
                      className="vc-mini-btn ghost"
                      onClick={() => setMachineState('TRANSCRIBING')}
                    >
                      Change items
                    </button>
                    <button type="button" className="vc-mini-btn ghost" onClick={handleCancelCapsule}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* SHOPKEEPER REVIEW_READY / CONFIRMATION_REQUIRED */}
              {role === 'SHOPKEEPER' &&
                (machineState === 'REVIEW_READY' || machineState === 'CONFIRMATION_REQUIRED') &&
                shopProposal && (
                  <div className="vc-confirm-box">
                    <div className="vc-confirm-head">
                      <strong>{shopProposal.targetLabel}</strong>
                      <span className="vc-lang-pill">{shopProposal.kind.replace(/_/g, ' ')}</span>
                    </div>
                    <div className="vc-diff-row">
                      <span>Current: <strong>{shopProposal.previousValue}</strong></span>
                      <span>→ Proposed: <strong>{shopProposal.proposedValue}</strong></span>
                    </div>
                    <p style={{ fontSize: '0.8rem', opacity: 0.9, whiteSpace: 'pre-line' }}>
                      {shopProposal.expectedOutcome}
                    </p>
                    {shopProposal.requiresConfirmation ? (
                      <div className="vc-action-row">
                        <button
                          type="button"
                          className="vc-go-btn"
                          disabled={submitting}
                          onClick={() => void confirmShopkeeperMutation()}
                        >
                          <Check size={14} />
                          {submitting ? 'Applying…' : 'Confirm & apply'}
                        </button>
                        <button type="button" className="vc-mini-btn ghost" onClick={handleCancelCapsule}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="vc-action-row">
                        <button type="button" className="vc-mini-btn ghost" onClick={() => setMachineState('IDLE')}>
                          <RotateCcw size={12} /> Ask another
                        </button>
                      </div>
                    )}
                  </div>
                )}

              {/* SUCCESS */}
              {machineState === 'SUCCESS' && (
                <div className="vc-success-box">
                  <Check size={18} />
                  <div>
                    <strong>
                      {createdOrder
                        ? `Order ${createdOrder.order_number} confirmed (${formatPaise(createdOrder.total_paise)})`
                        : shopSuccessMsg || 'Action applied!'}
                    </strong>
                  </div>
                  <button type="button" className="vc-mini-btn ghost" onClick={handleCancelCapsule}>
                    Done
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
