import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import gsap from 'gsap';
import {
  ShoppingBag,
  X,
  Plus,
  Minus,
  ArrowRight,
  Check,
  Trash2,
  Store,
  Truck,
} from 'lucide-react';
import { formatPaise } from '../api';
import { getCategoryVisual } from './IndianPrimitives';
import type { CartItem, Product, Shop, FulfillmentType } from '../types';

const DRAWER_PAYMENT_OPTIONS = [
  'Pay at Pickup (Demo)',
  'Cash on Delivery (Demo)',
  'UPI Marked Paid (Demo)',
  'Cash Paid (Demo)',
  'Udhaar / Khata (Demo)',
];

/**
 * Snappy GPU-composited tab stage transition (< 200ms, transform + opacity only).
 */
export function MotionTabStage({
  tabKey,
  children,
}: {
  tabKey: string;
  children: ReactNode;
}) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={tabKey}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-6)' }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/**
 * GSAP initial entrance choreography for the Storefront Hero (respects prefers-reduced-motion).
 */
export function useHeroEntrance() {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      gsap.from('.gsap-hero-stagger', {
        y: 12,
        opacity: 0,
        duration: 0.42,
        stagger: 0.06,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
      });
    }, el);

    return () => ctx.revert();
  }, []);

  return ref;
}

/**
 * Tactile Product-Add Button with physical press-down, animated tick confirmation,
 * and optional flying-item cue trigger.
 */
export function AddToCartButton({
  disabled,
  productName,
  onAdd,
}: {
  disabled: boolean;
  productName: string;
  onAdd: (originRect?: DOMRect) => void;
}) {
  const [justAdded, setJustAdded] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  return (
    <motion.button
      ref={btnRef}
      type="button"
      className={`btn-add-tactile ${justAdded ? 'added' : ''}`}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.93 }}
      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
      aria-label={`Add ${productName} to basket`}
      onClick={() => {
        const rect = btnRef.current?.getBoundingClientRect();
        onAdd(rect);
        setJustAdded(true);
        window.setTimeout(() => setJustAdded(false), 680);
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {justAdded ? (
          <motion.span
            key="tick"
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.7, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 520, damping: 26 }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <Check size={14} aria-hidden="true" />
            Added
          </motion.span>
        ) : (
          <motion.span
            key="add"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.1 }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
          >
            <Plus size={14} aria-hidden="true" />
            Add
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/**
 * Lightweight GPU-composited flying chip from clicked product button toward the floating basket bar.
 */
export interface FlyingItemPayload {
  id: number;
  label: string;
  x: number;
  y: number;
}

export function FlyingItemOverlay({ items }: { items: FlyingItemPayload[] }) {
  return (
    <div className="flying-overlay" aria-hidden="true">
      <AnimatePresence>
        {items.map((item) => (
          <motion.div
            key={item.id}
            className="flying-chip"
            initial={{
              x: item.x - 40,
              y: item.y - 16,
              scale: 1,
              opacity: 0.96,
            }}
            animate={{
              x: Math.max(24, window.innerWidth / 2 - 48),
              y: Math.max(40, window.innerHeight - 92),
              scale: 0.65,
              opacity: 0,
            }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.52, ease: [0.22, 1, 0.36, 1] }}
          >
            <Check size={12} />
            <span>{item.label}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/**
 * Persistent spring-animated Floating Basket Bar with animated count & total pulse.
 */
export function FloatingBasketBar({
  shopName,
  cartCount,
  cartTotalPaise,
  feedbackNote,
  onOpenDrawer,
  onGoCheckout,
}: {
  shopName: string;
  cartCount: number;
  cartTotalPaise: number;
  feedbackNote?: string;
  onOpenDrawer: () => void;
  onGoCheckout: () => void;
}) {
  return (
    <AnimatePresence>
      {cartCount > 0 && (
        <motion.div
          className="floating-cart-bar"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        >
          <button
            type="button"
            className="floating-cart-info"
            onClick={onOpenDrawer}
          >
            <motion.span
              key={cartCount}
              initial={{ scale: 1.25 }}
              animate={{ scale: 1 }}
              transition={{ type: 'spring', stiffness: 500, damping: 24 }}
              className="floating-cart-count tabular"
            >
              <ShoppingBag size={15} aria-hidden="true" />
              {cartCount}
            </motion.span>
            <div className="floating-cart-text">
              <strong style={{ fontSize: '0.92rem' }}>
                <span className="tabular" style={{ display: 'inline' }}>{formatPaise(cartTotalPaise)}</span> · View Basket
              </strong>
              <span style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                {feedbackNote || `${shopName} · Tap to edit`}
              </span>
            </div>
          </button>

          <button type="button" className="btn-primary" onClick={onGoCheckout}>
            Checkout
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Rich Indian Grocery Basket Drawer (bottom sheet on mobile / side drawer on desktop).
 * Shows pack badge, local name, explicit quantity + unit, large touch controls,
 * stock-limit feedback, pickup/delivery, payment option, and direct checkout.
 */
export function BasketDrawer({
  open,
  shop,
  cart,
  onUpdateCart,
  onRemoveItem,
  onClose,
  onCheckoutDirectly,
  onProceedToVoice,
}: {
  open: boolean;
  shop: Shop | null;
  cart: CartItem[];
  onUpdateCart: (product: Product, delta: number) => void;
  onRemoveItem: (product: Product) => void;
  onClose: () => void;
  onCheckoutDirectly?: (opts: { fulfillment: FulfillmentType; paymentMethod: string }) => Promise<void>;
  onProceedToVoice: () => void;
}) {
  const [fulfillment, setFulfillment] = useState<FulfillmentType>('PICKUP');
  const [paymentMethod, setPaymentMethod] = useState<string>(DRAWER_PAYMENT_OPTIONS[0]);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    if (shop && !shop.delivery_enabled && fulfillment === 'DELIVERY') {
      setFulfillment('PICKUP');
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, shop, fulfillment]);

  const totalPaise = cart.reduce((sum, c) => sum + Math.round(c.quantity * c.product.price_paise), 0);
  const totalLines = cart.length;

  async function handlePlaceNow() {
    if (!onCheckoutDirectly || cart.length === 0 || submitting) return;
    setSubmitting(true);
    setErr('');
    try {
      await onCheckoutDirectly({ fulfillment, paymentMethod });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Checkout failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.aside
            className="basket-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Your Indian grocery basket"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
          >
            <div className="order-head">
              <div>
                <h2 style={{ fontSize: '1.22rem' }}>Your Grocery Basket ({totalLines})</h2>
                <span className="section-sub">{shop?.name ?? 'Selected kirana store'}</span>
              </div>
              <button type="button" className="btn-secondary btn-compact" onClick={onClose}>
                <X size={15} aria-hidden="true" />
                Close
              </button>
            </div>

            {err && <div className="notice-banner notice-error">{err}</div>}

            {cart.length === 0 ? (
              <div className="well-panel" style={{ textAlign: 'center', padding: '1.5rem' }}>
                <p className="section-sub">Your basket is empty. Add staples from the shelf or speak your list.</p>
              </div>
            ) : (
              <>
                <ul className="basket-item-list">
                  {cart.map(({ product, quantity }) => {
                    const { bg, icon: CatIcon } = getCategoryVisual(product.category);
                    const atLimit = quantity >= product.available_quantity;
                    return (
                      <li key={product.id} className="basket-item-row">
                        <div className="basket-pack-thumb" style={{ backgroundColor: bg }}>
                          <CatIcon size={18} aria-hidden="true" />
                        </div>

                        <div className="basket-item-info">
                          <div className="basket-item-top">
                            <div>
                              <strong>{product.name}</strong>
                              <div className="section-sub hindi" style={{ fontSize: '0.8rem' }}>
                                {product.local_name}
                              </div>
                            </div>
                            <strong className="tabular" style={{ fontSize: '0.98rem' }}>
                              {formatPaise(Math.round(quantity * product.price_paise))}
                            </strong>
                          </div>

                          <div className="basket-item-bottom">
                            <span className="section-sub tabular" style={{ fontSize: '0.78rem' }}>
                              {formatPaise(product.price_paise)} / {product.unit} · Stock: {product.available_quantity} {product.unit}
                            </span>
                            {atLimit && (
                              <span className="status-tag status-pending" style={{ fontSize: '0.7rem', padding: '2px 6px' }}>
                                Max stock
                              </span>
                            )}
                          </div>

                          <div className="basket-item-controls">
                            <div className="qty-stepper qty-stepper-lg" aria-label={`Quantity for ${product.name}`}>
                              <button
                                type="button"
                                className="qty-btn qty-btn-lg"
                                aria-label={`Decrease ${product.name}`}
                                onClick={() => onUpdateCart(product, -1)}
                              >
                                <Minus size={15} aria-hidden="true" />
                              </button>
                              <span className="tabular basket-qty-readout">
                                {quantity} {product.unit}
                              </span>
                              <button
                                type="button"
                                className="qty-btn qty-btn-lg"
                                aria-label={`Increase ${product.name}`}
                                disabled={atLimit}
                                onClick={() => onUpdateCart(product, 1)}
                              >
                                <Plus size={15} aria-hidden="true" />
                              </button>
                            </div>

                            <button
                              type="button"
                              className="btn-remove-item"
                              aria-label={`Remove ${product.name} from basket`}
                              onClick={() => onRemoveItem(product)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              Remove
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                <div className="basket-summary-box">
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
                      disabled={!shop?.delivery_enabled}
                      onClick={() => setFulfillment('DELIVERY')}
                    >
                      <Truck size={14} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
                      Home Delivery
                    </button>
                  </div>

                  <select
                    className="field-input"
                    aria-label="Select payment option"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                  >
                    {DRAWER_PAYMENT_OPTIONS.map((pm) => (
                      <option key={pm} value={pm}>{pm}</option>
                    ))}
                  </select>

                  <div className="basket-totals">
                    <div className="order-head">
                      <span className="section-sub">Items ({totalLines}) Subtotal</span>
                      <span className="tabular">{formatPaise(totalPaise)}</span>
                    </div>
                    <div className="order-head">
                      <span style={{ fontWeight: 800 }}>Final Total</span>
                      <strong className="tabular" style={{ fontSize: '1.3rem', fontFamily: 'var(--font-display)' }}>
                        {formatPaise(totalPaise)}
                      </strong>
                    </div>
                  </div>

                  {onCheckoutDirectly ? (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ width: '100%' }}
                      disabled={submitting}
                      onClick={() => void handlePlaceNow()}
                    >
                      <Check size={16} aria-hidden="true" />
                      {submitting ? 'Placing order…' : `Confirm & Send Order (${formatPaise(totalPaise)})`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-primary"
                      style={{ width: '100%' }}
                      onClick={() => {
                        onClose();
                        onProceedToVoice();
                      }}
                    >
                      Proceed to checkout
                    </button>
                  )}
                </div>
              </>
            )}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
