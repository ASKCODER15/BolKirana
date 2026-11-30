import { useState, useRef, useMemo } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
} from '@tanstack/react-table';
import {
  Check,
  X,
  Package,
  Truck,
  ReceiptText,
  RefreshCw,
  Mic,
  MicOff,
  Plus,
  Minus,
  AlertTriangle,
  Send,
  Sparkles,
  Users,
  Wallet,
  Building2,
  ArrowUpDown,
  Pencil,
  Volume2,
  IndianRupee,
} from 'lucide-react';
import {
  apiRequest,
  formatPaise,
  formatLocalTime,
  startBrowserSpeech,
  speakText,
} from '../api';
import { TremorBarList, ConfirmDialog } from './IndianPrimitives';
import { getShopIdentity } from './MarketplaceVisuals';
import type {
  Shop,
  Product,
  Order,
  OrderStatus,
  Vendor,
  Expense,
  ShopInsights,
  ShopUdhaarData,
  ShopkeeperVoiceCommandProposal,
} from '../types';

function nextPrimaryAction(order: Order): { label: string; status: OrderStatus } | null {
  switch (order.status) {
    case 'PENDING':
      return { label: 'Accept & reserve', status: 'ACCEPTED' };
    case 'ACCEPTED':
      return { label: 'Start packing', status: 'PREPARING' };
    case 'PREPARING':
      return { label: 'Mark ready', status: 'READY_FOR_PICKUP' };
    case 'READY_FOR_PICKUP':
      return order.fulfillment_type === 'DELIVERY'
        ? { label: 'Send for delivery', status: 'OUT_FOR_DELIVERY' }
        : { label: 'Complete pickup', status: 'COMPLETED' };
    case 'OUT_FOR_DELIVERY':
      return { label: 'Mark delivered', status: 'COMPLETED' };
    default:
      return null;
  }
}

const SHOPKEEPER_VOICE_SAMPLES = [
  'आज कितने orders आए?',
  'आटा का stock 20 kilo कर दो',
  'चाय का price 150 रुपये कर दो',
  'एक नया product add करो, Tata Salt, 1 kilo, 28 रुपये',
  'आज का pending order पढ़ो',
  'Ananya ka udhaar balance batao',
];

/* ==================== SHOPKEEPER DASHBOARD (DIGITAL DUKAAN) ==================== */
export function ShopkeeperDashboardView({
  shop,
  orders,
  insights,
  onAdvanceOrder,
  onReloadShop,
  onNavigate,
}: {
  shop: Shop;
  orders: Order[];
  insights: ShopInsights | null;
  onAdvanceOrder: (orderId: string, status: OrderStatus) => Promise<void>;
  onReloadShop: () => Promise<void>;
  onNavigate: (tab: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [voiceLang, setVoiceLang] = useState<'hi-IN' | 'mr-IN' | 'en-IN'>('hi-IN');
  const [voiceInput, setVoiceInput] = useState('');
  const [listening, setListening] = useState(false);
  const [cmdBusy, setCmdBusy] = useState(false);
  const [cmdErr, setCmdErr] = useState('');
  const [cmdSuccess, setCmdSuccess] = useState('');
  const [proposal, setProposal] = useState<ShopkeeperVoiceCommandProposal | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const identity = getShopIdentity(shop);
  const IdentityIcon = identity.icon;

  const activeOrders = orders.filter((o) =>
    ['PENDING', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY'].includes(o.status)
  );
  const preparingCount = (insights?.statusCounts['ACCEPTED'] ?? 0) + (insights?.statusCounts['PREPARING'] ?? 0);
  const readyCount = (insights?.statusCounts['READY_FOR_PICKUP'] ?? 0) + (insights?.statusCounts['OUT_FOR_DELIVERY'] ?? 0);

  async function interpretDukaanCommand(text: string) {
    if (!text.trim()) return;
    setCmdBusy(true);
    setCmdErr('');
    setCmdSuccess('');
    try {
      const res = await apiRequest<ShopkeeperVoiceCommandProposal>('/api/voice/interpret-shopkeeper-command', {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ transcript: text, shopId: shop.id }),
      });
      setProposal(res);
      if (res.spokenSummary) {
        speakText(res.spokenSummary, voiceLang);
      }
    } catch (e) {
      setCmdErr(e instanceof Error ? e.message : 'Could not parse dukaan command');
    } finally {
      setCmdBusy(false);
    }
  }

  async function applyConfirmedProposal() {
    if (!proposal || !proposal.requiresConfirmation || cmdBusy) return;
    setCmdBusy(true);
    setCmdErr('');
    try {
      const p = proposal.payload;
      if (proposal.kind === 'STOCK_ADJUSTMENT' && p.productId) {
        await apiRequest(`/api/products/${String(p.productId)}/stock-adjustments`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({
            action: p.action,
            quantity: Number(p.quantity),
            note: 'Confirmed via Dukaan Voice Command',
          }),
        });
      } else if (proposal.kind === 'PRICE_UPDATE' && p.productId) {
        await apiRequest(`/api/products/${String(p.productId)}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ price_paise: Number(p.price_paise) }),
        });
      } else if (proposal.kind === 'CREATE_PRODUCT') {
        await apiRequest(`/api/shops/${shop.id}/products`, {
          method: 'POST',
          role: 'SHOPKEEPER',
          body: JSON.stringify({
            name: String(p.name || ''),
            local_name: String(p.local_name || p.name || ''),
            unit: String(p.unit || 'packet'),
            price_paise: Number(p.price_paise),
            stock_quantity: Number(p.stock_quantity || 10),
          }),
        });
      } else if (proposal.kind === 'SHOP_PROFILE_UPDATE') {
        await apiRequest(`/api/shops/${shop.id}`, {
          method: 'PATCH',
          role: 'SHOPKEEPER',
          body: JSON.stringify({ phone: String(p.phone || '') }),
        });
      } else if (proposal.kind === 'ORDER_STATUS' && p.orderId && p.status) {
        await onAdvanceOrder(String(p.orderId), p.status as OrderStatus);
      }
      await onReloadShop();
      setCmdSuccess(`Applied: ${proposal.targetLabel} → ${proposal.proposedValue}`);
      setProposal(null);
      setVoiceInput('');
    } catch (e) {
      setCmdErr(e instanceof Error ? e.message : 'Could not apply command');
    } finally {
      setCmdBusy(false);
    }
  }

  return (
    <div className="section-block">
      {/* Rich Split Indian Retail Signboard Dukaan Header with Storefront Photo */}
      <section
        className="dukaan-signboard-header dukaan-hero-split"
        style={{ background: identity.bandBg, color: identity.bandInk, borderBottomColor: identity.trimColor }}
      >
        <div className="dukaan-signboard-top">
          <div className="dukaan-signboard-badges">
            <span className="signboard-badge">
              <IdentityIcon size={14} aria-hidden="true" />
              {identity.categoryTag}
            </span>
            <span className="signboard-demo-pill">{identity.badgeLabel}</span>
            <span className="signboard-demo-pill">
              {shop.delivery_enabled ? 'Pickup & Delivery' : 'Pickup Counter'}
            </span>
          </div>
          <h1>{shop.name}</h1>
          <p className="dukaan-signboard-hi hindi">{identity.hindiTag}</p>
          <p className="shutter-sub">
            Proprietor: <strong>{shop.owner_name}</strong> · {shop.address} · {shop.phone}
          </p>

          <div className="dukaan-quick-actions" style={{ marginTop: '0.85rem' }}>
            <button type="button" className="btn-on-dark" onClick={() => onNavigate('orders')}>
              <ReceiptText size={15} aria-hidden="true" />
              Orders ({activeOrders.length})
            </button>
            <button type="button" className="btn-on-dark" onClick={() => onNavigate('inventory')}>
              <Package size={15} aria-hidden="true" />
              Stock
            </button>
            <button type="button" className="btn-on-dark" onClick={() => onNavigate('khata')}>
              <Wallet size={15} aria-hidden="true" />
              Bahi-Khata
            </button>
            <button type="button" className="btn-on-dark" onClick={() => onNavigate('assistant')}>
              <Sparkles size={15} aria-hidden="true" />
              Hisab &amp; Ops
            </button>
          </div>
        </div>

        <div className="dukaan-hero-photo">
          <img
            src="/assets/kirana-hero.webp"
            alt={`${shop.name} digital dukaan counter`}
          />
          <div className="dukaan-photo-badge">
            <span className="stage-3d-dot" aria-hidden="true" />
            <span>Counter Live · ~{shop.prep_time_minutes} min prep</span>
          </div>
        </div>
      </section>

      {/* Hands-Free Shopkeeper Voice Command Center (Proposal -> Explicit Confirmation) */}
      <section className="dukaan-voice-bar">
        <div className="order-head">
          <div>
            <strong style={{ fontSize: '1.02rem' }}>Dukaan Voice Counter — बोलकर दुकान चलाएं</strong>
            <p className="section-sub">
              Check orders, update stock or price, add products, or check Udhaar — every change asks for your confirmation first.
            </p>
          </div>
          <div className="chip-row">
            {([
              { code: 'hi-IN', label: 'हिन्दी / Hinglish' },
              { code: 'mr-IN', label: 'मराठी' },
              { code: 'en-IN', label: 'English' },
            ] as const).map((lc) => (
              <button
                key={lc.code}
                type="button"
                className="chip-btn"
                style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                aria-pressed={voiceLang === lc.code}
                onClick={() => setVoiceLang(lc.code)}
              >
                {lc.label}
              </button>
            ))}
          </div>
        </div>

        <div className="voice-input-row">
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              if (listening) {
                stopRef.current?.();
                setListening(false);
                return;
              }
              setCmdErr('');
              setListening(true);
              stopRef.current = startBrowserSpeech(
                voiceLang,
                (t, isFinal) => {
                  setVoiceInput(t);
                  if (isFinal && t) {
                    setListening(false);
                    void interpretDukaanCommand(t);
                  }
                },
                () => setListening(false),
                (m) => setCmdErr(m)
              );
            }}
          >
            {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
            {listening ? 'Stop mic' : 'Speak command'}
          </button>
          <input
            type="text"
            className="field-input"
            placeholder='Try: "आटा का stock 20 kilo कर दो" or "चाय का price 150 रुपये कर दो"'
            value={voiceInput}
            onChange={(e) => setVoiceInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && voiceInput.trim()) void interpretDukaanCommand(voiceInput);
            }}
          />
          <button
            type="button"
            className="btn-secondary"
            disabled={cmdBusy || !voiceInput.trim()}
            onClick={() => void interpretDukaanCommand(voiceInput)}
          >
            {cmdBusy ? 'Parsing…' : 'Preview'}
          </button>
        </div>

        <div className="chip-row">
          {SHOPKEEPER_VOICE_SAMPLES.map((sample) => (
            <button
              key={sample}
              type="button"
              className="chip-btn hindi"
              style={{ fontSize: '0.78rem', padding: '5px 10px' }}
              onClick={() => {
                setVoiceInput(sample);
                void interpretDukaanCommand(sample);
              }}
            >
              “{sample}”
            </button>
          ))}
        </div>

        {cmdErr && <div className="notice-banner notice-error">{cmdErr}</div>}
        {cmdSuccess && <div className="notice-banner notice-success">{cmdSuccess}</div>}

        {proposal && (
          <div className="dukaan-proposal-card">
            <div className="order-head">
              <div>
                <span className="status-tag status-active">{proposal.kind.replace(/_/g, ' ')}</span>{' '}
                <strong>{proposal.targetLabel}</strong>
              </div>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => speakText(proposal.spokenSummary, voiceLang)}
              >
                <Volume2 size={14} aria-hidden="true" />
                Speak
              </button>
            </div>

            <div className="proposal-diff-grid">
              <div>
                <span className="kpi-label">Current</span>
                <div className="tabular" style={{ fontWeight: 600 }}>{proposal.previousValue}</div>
              </div>
              <div>
                <span className="kpi-label">Proposed / Result</span>
                <div className="tabular" style={{ fontWeight: 800, color: 'var(--color-shop)' }}>{proposal.proposedValue}</div>
              </div>
            </div>

            <p style={{ fontSize: '0.88rem', whiteSpace: 'pre-line' }}>{proposal.expectedOutcome}</p>

            {proposal.requiresConfirmation ? (
              <div className="proposal-confirm-bar">
                <strong className="hindi">{proposal.confirmationPrompt || 'क्या मैं यह बदलाव कर दूँ?'}</strong>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn-primary btn-compact"
                    disabled={cmdBusy}
                    onClick={() => void applyConfirmedProposal()}
                  >
                    <Check size={14} aria-hidden="true" />
                    {cmdBusy ? 'Applying…' : 'Confirm & apply'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => setProposal(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="section-sub" style={{ fontSize: '0.75rem' }}>{proposal.engineLabel}</span>
                <button type="button" className="btn-secondary btn-compact" onClick={() => setProposal(null)}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {insights && (
        <div className="kpi-grid">
          <div className="kpi-tile kpi-accent-emerald">
            <div className="kpi-head-row">
              <span className="kpi-label">Today gross sales</span>
              <IndianRupee size={16} color="var(--color-shop)" aria-hidden="true" />
            </div>
            <span className="kpi-value tabular">{formatPaise(insights.todayGrossSalesPaise)}</span>
            <span className="kpi-foot">{insights.todayOrdersCount} order(s) today</span>
          </div>
          <div className="kpi-tile kpi-accent-brass">
            <div className="kpi-head-row">
              <span className="kpi-label">Monthly gross sales</span>
              <Wallet size={16} color="var(--color-brass)" aria-hidden="true" />
            </div>
            <span className="kpi-value tabular">{formatPaise(insights.monthlyGrossSalesPaise)}</span>
            <span className="kpi-foot">Completed orders only</span>
          </div>
          <div className="kpi-tile kpi-accent-saffron">
            <div className="kpi-head-row">
              <span className="kpi-label">Pending approval</span>
              <ReceiptText size={16} color="var(--color-customer)" aria-hidden="true" />
            </div>
            <span className="kpi-value tabular">{insights.statusCounts['PENDING'] ?? 0}</span>
            <span className="kpi-foot">{preparingCount} packing, {readyCount} ready</span>
          </div>
          <div className="kpi-tile kpi-accent-warning">
            <div className="kpi-head-row">
              <span className="kpi-label">Low-stock alerts</span>
              <AlertTriangle size={16} color="var(--color-warning)" aria-hidden="true" />
            </div>
            <span className="kpi-value tabular">{insights.lowStockProducts.length}</span>
            <span className="kpi-foot">Items at or below reorder</span>
          </div>
        </div>
      )}

      {insights && insights.topProducts.length > 0 && (
        <section className="dukaan-spotlight-grid">
          <div className="paper-panel section-block">
            <div className="order-head">
              <div>
                <h3>Top Moving Staples</h3>
                <span className="section-sub">Revenue leaders from completed orders</span>
              </div>
              <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('insights')}>
                Full Hisab
              </button>
            </div>
            <TremorBarList
              items={insights.topProducts.slice(0, 4).map((tp) => ({
                label: `${tp.name} (${tp.unitsSold} ${tp.unit})`,
                value: tp.revenuePaise,
                valueText: formatPaise(tp.revenuePaise),
              }))}
            />
          </div>

          <div className="paper-panel section-block">
            <div className="order-head">
              <div>
                <h3>Bahi-Khata &amp; Cashflow Pulse</h3>
                <span className="section-sub">Completed sales vs recorded supplier outflow</span>
              </div>
              <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('khata')}>
                Open Khata
              </button>
            </div>
            <div className="pipeline-strip">
              <div className="pipeline-cell">
                <span className="kpi-label">Paid sales</span>
                <strong className="tabular" style={{ fontSize: '1.1rem', color: 'var(--color-shop)' }}>
                  {formatPaise(insights.paidCompletedSalesPaise)}
                </strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Unpaid / Khata</span>
                <strong className="tabular" style={{ fontSize: '1.1rem', color: 'var(--color-customer)' }}>
                  {formatPaise(insights.unpaidCompletedSalesPaise)}
                </strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Pending verification</span>
                <strong className="tabular" style={{ fontSize: '1.1rem' }}>{formatPaise(insights.pendingVerificationSalesPaise)}</strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Refunded / reversed</span>
                <strong className="tabular" style={{ fontSize: '1.1rem' }}>{formatPaise(insights.refundedCompletedSalesPaise)}</strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Unclassified</span>
                <strong className="tabular" style={{ fontSize: '1.1rem' }}>{formatPaise(insights.unclassifiedCompletedSalesPaise)}</strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Supplier outflow</span>
                <strong className="tabular" style={{ fontSize: '1.1rem' }}>
                  {formatPaise(insights.recordedOutflowPaise)}
                </strong>
              </div>
              <div className="pipeline-cell">
                <span className="kpi-label">Active grahak</span>
                <strong className="tabular" style={{ fontSize: '1.1rem' }}>
                  {insights.totalCustomers}
                </strong>
              </div>
            </div>
          </div>
        </section>
      )}

      {insights && insights.lowStockProducts.length > 0 && (
        <section className="well-panel section-block">
          <div className="order-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <AlertTriangle size={18} color="var(--color-warning)" aria-hidden="true" />
              <h3>Restock needed soon</h3>
            </div>
            <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('inventory')}>
              Update stock
            </button>
          </div>
          <div className="chip-row">
            {insights.lowStockProducts.map((p) => (
              <span key={p.id} className="status-tag status-pending">
                {p.name}: {p.available} {p.unit} left
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="section-block">
        <div className="section-header">
          <h2>Active order queue ({activeOrders.length})</h2>
          <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('orders')}>
            Open full inbox
          </button>
        </div>

        {activeOrders.length === 0 ? (
          <div className="paper-panel">
            No active orders waiting right now. Switch to Customer mode to place a live voice order.
          </div>
        ) : (
          <div className="ledger-list">
            {activeOrders.slice(0, 5).map((ord) => {
              const next = nextPrimaryAction(ord);
              return (
                <article key={ord.id} className="order-card">
                  <div className="order-head">
                    <div>
                      <strong>{ord.order_number}</strong> — {ord.customer_name}
                      <div className="section-sub">
                        {ord.fulfillment_type === 'DELIVERY' ? 'Home Delivery' : 'Self Pickup'} ({ord.items.length} items) —{' '}
                        {formatLocalTime(ord.created_at)}
                      </div>
                    </div>
                    <strong className="tabular" style={{ fontSize: '1.1rem' }}>
                      {formatPaise(ord.total_paise)}
                    </strong>
                  </div>
                  <div className="order-head">
                    <span className="status-tag status-active">{ord.status.replace(/_/g, ' ')}</span>
                    {next && (
                      <button
                        type="button"
                        className="btn-primary btn-compact"
                        disabled={busyId === ord.id}
                        onClick={async () => {
                          setBusyId(ord.id);
                          try {
                            await onAdvanceOrder(ord.id, next.status);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                      >
                        <Check size={14} aria-hidden="true" />
                        {next.label}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {insights && <p className="notice-banner">{insights.grossSalesDisclaimer}</p>}
    </div>
  );
}

/* ==================== SHOPKEEPER ORDERS INBOX ==================== */
export function ShopkeeperOrdersView({
  shopId,
  orders,
  onAdvanceOrder,
  onMarkPaid,
  onOpenReceipt,
  onRefresh,
}: {
  shopId: string;
  orders: Order[];
  onAdvanceOrder: (orderId: string, status: OrderStatus) => Promise<void>;
  onMarkPaid: (orderId: string, label: string) => Promise<void>;
  onOpenReceipt: (order: Order) => void;
  onRefresh: () => void;
}) {
  const [filter, setFilter] = useState<string>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState<{ order: Order; target: OrderStatus } | null>(null);
  const [err, setErr] = useState('');
  const [voiceLang, setVoiceLang] = useState<'mr-IN' | 'hi-IN' | 'en-IN'>('hi-IN');
  const [voiceCmd, setVoiceCmd] = useState('');
  const [listening, setListening] = useState(false);
  const [cmdProposal, setCmdProposal] = useState<{
    orderId: string | null;
    orderNumber: string;
    customerName: string;
    targetStatus: OrderStatus | null;
    explanation: string;
    spokenSummary: string;
  } | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  const filtered = filter === 'ALL' ? orders : orders.filter((o) => o.status === filter);

  async function interpretOrderVoice(text: string) {
    if (!text.trim()) return;
    setErr('');
    try {
      const res = await apiRequest<typeof cmdProposal>('/api/voice/interpret-order-command', {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ transcript: text, shopId }),
      });
      setCmdProposal(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not interpret voice command');
    }
  }

  function readOrderAloud(ord: Order) {
    const itemsText = ord.items.map((it) => `${it.quantity} ${it.unit_snapshot} ${it.product_name_snapshot}`).join(', ');
    const summary = `Order ${ord.order_number} from ${ord.customer_name}. ${itemsText}. Total ${formatPaise(ord.total_paise)}. ${
      ord.fulfillment_type === 'DELIVERY' ? 'Home delivery.' : 'Self pickup.'
    }`;
    speakText(summary, voiceLang);
  }

  async function runAction(orderId: string, fn: () => Promise<void>) {
    setBusyId(orderId);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Orders Inbox</h2>
          <p className="section-sub">
            Accepting reserves stock atomically; completing deducts once; rejecting/cancelling releases reservation.
          </p>
        </div>
        <button type="button" className="btn-secondary btn-compact" onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </button>
      </div>

      {err && <div className="notice-banner notice-error">{err}</div>}

      <section className="well-panel section-block">
        <div className="order-head">
          <strong>Voice order command (confirmed before applying)</strong>
          <div className="chip-row">
            {(['mr-IN', 'hi-IN', 'en-IN'] as const).map((lc) => (
              <button
                key={lc}
                type="button"
                className="chip-btn"
                style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                aria-pressed={voiceLang === lc}
                onClick={() => setVoiceLang(lc)}
              >
                {lc === 'mr-IN' ? 'मराठी' : lc === 'hi-IN' ? 'Hindi' : 'English'}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              if (listening) {
                stopRef.current?.();
                setListening(false);
                return;
              }
              setListening(true);
              stopRef.current = startBrowserSpeech(
                voiceLang,
                (t, isFinal) => {
                  setVoiceCmd(t);
                  if (isFinal && t) {
                    setListening(false);
                    void interpretOrderVoice(t);
                  }
                },
                () => setListening(false),
                (m) => setErr(m)
              );
            }}
          >
            {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
            {listening ? 'Stop' : 'Speak'}
          </button>
          <input
            type="text"
            className="field-input"
            style={{ flex: '1 1 220px' }}
            placeholder='Try: "BK-1043 accept karo", "BK-1042 ready kar do", or "ऑर्डर स्वीकारा"'
            value={voiceCmd}
            onChange={(e) => setVoiceCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void interpretOrderVoice(voiceCmd);
            }}
          />
          <button type="button" className="btn-primary" onClick={() => void interpretOrderVoice(voiceCmd)}>
            Preview action
          </button>
        </div>
        {cmdProposal && !cmdProposal.orderId && (
          <div className="notice-banner notice-error">{cmdProposal.explanation}</div>
        )}
      </section>

      <div className="chip-row">
        {['ALL', 'PENDING', 'ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'COMPLETED'].map((st) => (
          <button
            key={st}
            type="button"
            className="chip-btn"
            aria-pressed={filter === st}
            onClick={() => setFilter(st)}
          >
            {st === 'ALL' ? `All (${orders.length})` : st.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <div className="ledger-list">
        {filtered.map((ord) => {
          const next = nextPrimaryAction(ord);
          const paymentStatus = ord.payment_status.trim().toLowerCase();
          const isPaid = [
            'verified_paid',
            'upi marked paid (demo)',
            'cash paid (demo)',
            'paid via upi (demo)',
            'paid via cash (demo)',
          ].includes(paymentStatus);
          return (
            <article key={ord.id} className="order-card">
              <div className="order-head">
                <div>
                  <strong>{ord.order_number}</strong> — {ord.customer_name}
                  <div className="section-sub">
                    {ord.customer_phone} | {formatLocalTime(ord.created_at)} | Source: {ord.source}
                  </div>
                  {ord.fulfillment_type === 'DELIVERY' && ord.delivery_address && (
                    <div className="section-sub">
                      <Truck size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                      {ord.delivery_address}
                    </div>
                  )}
                  {ord.customer_note && (
                    <div className="section-sub" style={{ fontWeight: 600 }}>
                      Note: “{ord.customer_note}”
                    </div>
                  )}
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="tabular" style={{ fontWeight: 700, fontSize: '1.12rem' }}>
                    {formatPaise(ord.total_paise)}
                  </div>
                  <span className="status-tag status-active">{ord.status.replace(/_/g, ' ')}</span>
                </div>
              </div>

              <ul className="order-items-list">
                {ord.items.map((it) => (
                  <li key={it.id}>
                    <span>
                      {it.product_name_snapshot} — {it.quantity} {it.unit_snapshot}
                    </span>
                    <span className="tabular">{formatPaise(it.line_total_paise)}</span>
                  </li>
                ))}
              </ul>

              <div className="order-head">
                <span className="section-sub">
                  {ord.fulfillment_type === 'DELIVERY' ? 'Home Delivery' : 'Self Pickup'} — {ord.payment_status}
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  {next && (
                    <button
                      type="button"
                      className="btn-primary btn-compact"
                      disabled={busyId === ord.id}
                      onClick={() => void runAction(ord.id, () => onAdvanceOrder(ord.id, next.status))}
                    >
                      <Package size={14} aria-hidden="true" />
                      {next.label}
                    </button>
                  )}
                  {(ord.status === 'PENDING' || ord.status === 'ACCEPTED' || ord.status === 'PREPARING') && (
                    <button
                      type="button"
                      className="btn-danger-outline btn-compact"
                      disabled={busyId === ord.id}
                      onClick={() =>
                        setConfirmReject({
                          order: ord,
                          target: ord.status === 'PENDING' ? 'REJECTED' : 'CANCELLED',
                        })
                      }
                    >
                      <X size={14} aria-hidden="true" />
                      {ord.status === 'PENDING' ? 'Reject' : 'Cancel'}
                    </button>
                  )}
                  {!isPaid && ord.status !== 'REJECTED' && ord.status !== 'CANCELLED' && (
                    <button
                      type="button"
                      className="btn-secondary btn-compact"
                      disabled={busyId === ord.id}
                      onClick={() =>
                        void runAction(ord.id, () => onMarkPaid(ord.id, 'Paid via UPI (Demo)'))
                      }
                    >
                      Mark paid (Demo)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    aria-label={`Read order ${ord.order_number} aloud`}
                    onClick={() => readOrderAloud(ord)}
                  >
                    <Volume2 size={14} aria-hidden="true" />
                    Read aloud
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => onOpenReceipt(ord)}
                  >
                    <ReceiptText size={14} aria-hidden="true" />
                    Parchi
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {cmdProposal && cmdProposal.orderId && cmdProposal.targetStatus && (
        <ConfirmDialog
          title={`Confirm voice command for ${cmdProposal.orderNumber}?`}
          description={cmdProposal.explanation}
          confirmLabel="Confirm & update order"
          busy={busyId === cmdProposal.orderId}
          onCancel={() => setCmdProposal(null)}
          onConfirm={async () => {
            const { orderId, targetStatus, spokenSummary } = cmdProposal;
            if (!orderId || !targetStatus) return;
            await runAction(orderId, () => onAdvanceOrder(orderId, targetStatus));
            if (spokenSummary) speakText(spokenSummary, voiceLang);
            setCmdProposal(null);
            setVoiceCmd('');
          }}
        />
      )}

      {confirmReject && (
        <ConfirmDialog
          title={`${confirmReject.target === 'REJECTED' ? 'Reject' : 'Cancel'} order ${confirmReject.order.order_number}?`}
          description={`Any reserved stock for ${confirmReject.order.customer_name}'s order (${formatPaise(confirmReject.order.total_paise)}) will be released immediately back to your shelf.`}
          confirmLabel={confirmReject.target === 'REJECTED' ? 'Reject order' : 'Cancel order'}
          danger
          busy={busyId === confirmReject.order.id}
          onCancel={() => setConfirmReject(null)}
          onConfirm={async () => {
            const { order, target } = confirmReject;
            await runAction(order.id, () => onAdvanceOrder(order.id, target));
            setConfirmReject(null);
          }}
        />
      )}
    </div>
  );
}

/* ==================== INVENTORY WITH TANSTACK TABLE & EDIT MODAL ==================== */
const columnHelper = createColumnHelper<Product>();

export function ShopkeeperInventoryView({
  shopId,
  products,
  onReload,
}: {
  shopId: string;
  products: Product[];
  onReload: () => Promise<void>;
}) {
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [voiceLang, setVoiceLang] = useState<'mr-IN' | 'hi-IN'>('hi-IN');
  const [voiceCmd, setVoiceCmd] = useState('');
  const [listening, setListening] = useState(false);
  const [proposal, setProposal] = useState<{
    productId: string | null;
    productName: string;
    unit: string;
    action: 'ADD' | 'SUBTRACT' | 'SET';
    quantity: number;
    currentStock: number;
    proposedStock: number;
    explanation: string;
  } | null>(null);

  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [editPrice, setEditPrice] = useState('');
  const [editThreshold, setEditThreshold] = useState('');
  const [editLocal, setEditLocal] = useState('');

  const [newName, setNewName] = useState('');
  const [newLocal, setNewLocal] = useState('');
  const [newUnit, setNewUnit] = useState('kg');
  const [newPrice, setNewPrice] = useState('');
  const [newStock, setNewStock] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  const filtered = useMemo(
    () =>
      products.filter(
        (p) =>
          !search.trim() ||
          p.name.toLowerCase().includes(search.toLowerCase()) ||
          p.local_name.toLowerCase().includes(search.toLowerCase()) ||
          p.category.toLowerCase().includes(search.toLowerCase())
      ),
    [products, search]
  );

  async function interpretStock(text: string) {
    if (!text.trim()) return;
    setErr('');
    try {
      const res = await apiRequest<typeof proposal>('/api/voice/interpret-stock-update', {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ transcript: text, shopId }),
      });
      setProposal(res);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to parse command');
    }
  }

  async function applyStockAdjustment(productId: string, action: 'ADD' | 'SUBTRACT' | 'SET', quantity: number, note: string) {
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/products/${productId}/stock-adjustments`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ action, quantity, note }),
      });
      setProposal(null);
      setVoiceCmd('');
      setMsg('Stock updated and logged in inventory movements.');
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Stock adjustment failed');
    }
  }

  async function toggleAvailability(prod: Product) {
    await apiRequest(`/api/products/${prod.id}`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: JSON.stringify({ is_available: !prod.is_available }),
    });
    await onReload();
  }

  async function saveEditProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProd) return;
    await apiRequest(`/api/products/${editingProd.id}`, {
      method: 'PATCH',
      role: 'SHOPKEEPER',
      body: JSON.stringify({
        local_name: editLocal,
        price_inr: Number(editPrice),
        low_stock_threshold: Number(editThreshold),
      }),
    });
    setEditingProd(null);
    setMsg(`Updated ${editingProd.name} in live catalogue.`);
    await onReload();
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/shops/${shopId}/products`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({
          name: newName,
          local_name: newLocal || newName,
          unit: newUnit,
          price_inr: Number(newPrice),
          stock_quantity: Number(newStock) || 0,
        }),
      });
      setNewName('');
      setNewLocal('');
      setNewPrice('');
      setNewStock('');
      setMsg('New product added to store catalogue.');
      await onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add product');
    }
  }

  const columns = useMemo(
    () => [
      columnHelper.accessor('name', {
        header: 'Product',
        cell: (info) => {
          const p = info.row.original;
          return (
            <div>
              <strong>{p.name}</strong>
              <div className="section-sub hindi">{p.local_name}</div>
            </div>
          );
        },
      }),
      columnHelper.accessor('price_paise', {
        header: 'Price',
        cell: (info) => (
          <span className="tabular" style={{ fontWeight: 700 }}>
            {formatPaise(info.getValue())} / {info.row.original.unit}
          </span>
        ),
      }),
      columnHelper.accessor('available_quantity', {
        header: 'Available Stock',
        cell: (info) => {
          const p = info.row.original;
          return (
            <div className="tabular">
              <strong>{p.available_quantity}</strong> {p.unit}
              <div className="section-sub" style={{ fontSize: '0.75rem' }}>
                Total {p.stock_quantity} (Res {p.reserved_quantity})
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('is_available', {
        header: 'Status',
        cell: (info) => {
          const p = info.row.original;
          if (!p.is_available) return <span className="status-tag status-cancelled">Hidden</span>;
          if (p.is_low_stock) return <span className="status-tag status-pending">Low stock</span>;
          return <span className="status-tag status-ready">In stock</span>;
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: 'Actions',
        cell: (info) => {
          const p = info.row.original;
          return (
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-secondary btn-compact"
                aria-label={`Subtract 1 from ${p.name}`}
                onClick={() => void applyStockAdjustment(p.id, 'SUBTRACT', 1, 'Quick -1')}
              >
                <Minus size={13} aria-hidden="true" />1
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                aria-label={`Add 5 to ${p.name}`}
                onClick={() => void applyStockAdjustment(p.id, 'ADD', 5, 'Quick +5')}
              >
                <Plus size={13} aria-hidden="true" />5
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => {
                  setEditingProd(p);
                  setEditPrice(String(p.price_paise / 100));
                  setEditThreshold(String(p.low_stock_threshold));
                  setEditLocal(p.local_name);
                }}
              >
                <Pencil size={12} aria-hidden="true" />
                Edit
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => void toggleAvailability(p)}
              >
                {p.is_available ? 'Hide' : 'Show'}
              </button>
            </div>
          );
        },
      }),
    ],
    []
  );

  const table = useReactTable({
    data: filtered,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Inventory &amp; Stock Ledger</h2>
          <p className="section-sub">Every edit updates the customer shelf immediately and records an audit entry.</p>
        </div>
      </div>

      {msg && <div className="notice-banner notice-success">{msg}</div>}
      {err && <div className="notice-banner notice-error">{err}</div>}

      <section className="well-panel section-block">
        <div className="order-head">
          <h3>Voice stock update (review before applying)</h3>
          <div className="chip-row">
            <button type="button" className="chip-btn" style={{ padding: '4px 10px', fontSize: '0.78rem' }} aria-pressed={voiceLang === 'mr-IN'} onClick={() => setVoiceLang('mr-IN')}>मराठी</button>
            <button type="button" className="chip-btn" style={{ padding: '4px 10px', fontSize: '0.78rem' }} aria-pressed={voiceLang === 'hi-IN'} onClick={() => setVoiceLang('hi-IN')}>Hindi</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              if (listening) {
                stopRef.current?.();
                setListening(false);
                return;
              }
              setListening(true);
              stopRef.current = startBrowserSpeech(
                voiceLang,
                (t, isFinal) => {
                  setVoiceCmd(t);
                  if (isFinal) {
                    setListening(false);
                    void interpretStock(t);
                  }
                },
                () => setListening(false),
                (m) => setErr(m)
              );
            }}
          >
            {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
            {listening ? 'Stop' : 'Speak'}
          </button>
          <input
            type="text"
            className="field-input"
            style={{ flex: '1 1 240px' }}
            placeholder='Try: "Basmati rice 15 kilo add karo" or "Toor dal 20 kg set kar do"'
            value={voiceCmd}
            onChange={(e) => setVoiceCmd(e.target.value)}
          />
          <button type="button" className="btn-primary" onClick={() => void interpretStock(voiceCmd)}>
            Preview change
          </button>
        </div>

        {proposal && !proposal.productId && (
          <div className="notice-banner notice-error">{proposal.explanation}</div>
        )}
      </section>

      <input
        type="search"
        className="field-input"
        placeholder="Search inventory by English, Hindi, or category..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      {/* Desktop / Tablet TanStack Table */}
      <div className="inv-table-desktop">
        <table className="inv-table">
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th key={header.id}>
                    {header.column.getCanSort() ? (
                      <button
                        type="button"
                        className="sort-btn"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <ArrowUpDown size={13} aria-hidden="true" />
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Inventory Cards (zero horizontal scroll at 360px) */}
      <div className="inv-cards-mobile">
        {filtered.map((prod) => (
          <article key={prod.id} className="order-card">
            <div className="order-head">
              <div>
                <strong>{prod.name}</strong>
                <div className="section-sub hindi">{prod.local_name}</div>
              </div>
              {prod.is_low_stock && <span className="status-tag status-pending">Low</span>}
            </div>
            <div className="section-sub tabular">
              {formatPaise(prod.price_paise)}/{prod.unit} | Avail: <strong>{prod.available_quantity}</strong> (Res {prod.reserved_quantity})
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <button type="button" className="btn-secondary btn-compact" onClick={() => void applyStockAdjustment(prod.id, 'SUBTRACT', 1, 'Quick -1')}>
                -1
              </button>
              <button type="button" className="btn-secondary btn-compact" onClick={() => void applyStockAdjustment(prod.id, 'ADD', 5, 'Quick +5')}>
                +5
              </button>
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => {
                  setEditingProd(prod);
                  setEditPrice(String(prod.price_paise / 100));
                  setEditThreshold(String(prod.low_stock_threshold));
                  setEditLocal(prod.local_name);
                }}
              >
                Edit
              </button>
              <button type="button" className="btn-secondary btn-compact" onClick={() => void toggleAvailability(prod)}>
                {prod.is_available ? 'Hide' : 'Show'}
              </button>
            </div>
          </article>
        ))}
      </div>

      <form className="paper-panel section-block" onSubmit={handleAddProduct}>
        <h3>Add new product to shelf</h3>
        <div className="form-grid">
          <input className="field-input" placeholder="Product name (English)" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          <input className="field-input" placeholder="Local / Hindi name" value={newLocal} onChange={(e) => setNewLocal(e.target.value)} />
          <input className="field-input" placeholder="Unit (kg, packet, litre)" value={newUnit} onChange={(e) => setNewUnit(e.target.value)} required />
          <input className="field-input" type="number" step="0.5" placeholder="Price in ₹" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} required />
          <input className="field-input" type="number" step="0.5" placeholder="Opening stock" value={newStock} onChange={(e) => setNewStock(e.target.value)} required />
        </div>
        <div>
          <button type="submit" className="btn-primary">
            <Plus size={16} aria-hidden="true" />
            Add product
          </button>
        </div>
      </form>

      {/* Voice Stock Confirmation Dialog */}
      {proposal && proposal.productId && (
        <ConfirmDialog
          title={`Confirm stock update for ${proposal.productName}?`}
          description={proposal.explanation}
          confirmLabel="Apply stock change"
          onCancel={() => setProposal(null)}
          onConfirm={() =>
            void applyStockAdjustment(
              proposal.productId!,
              proposal.action,
              proposal.quantity,
              `Voice stock update: ${voiceCmd}`
            )
          }
        />
      )}

      {/* Edit Product Dialog */}
      {editingProd && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="edit-prod-title">
          <form className="dialog-panel" onSubmit={saveEditProduct}>
            <div className="order-head">
              <h3 id="edit-prod-title">Edit {editingProd.name}</h3>
              <button type="button" className="btn-secondary btn-compact" onClick={() => setEditingProd(null)}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <div>
              <label className="field-label" htmlFor="edit-local">Local / Hindi name</label>
              <input id="edit-local" className="field-input" value={editLocal} onChange={(e) => setEditLocal(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="edit-price">Price in ₹ (per {editingProd.unit})</label>
              <input id="edit-price" type="number" step="0.5" className="field-input" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} required />
            </div>
            <div>
              <label className="field-label" htmlFor="edit-thresh">Low-stock alert threshold ({editingProd.unit})</label>
              <input id="edit-thresh" type="number" step="0.5" className="field-input" value={editThreshold} onChange={(e) => setEditThreshold(e.target.value)} required />
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn-secondary" onClick={() => setEditingProd(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Save changes</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ==================== STRUCTURED SHOP-OPERATIONS COMMAND CENTER (AI SAHAYAK) ==================== */
type OpsLens = 'low_stock' | 'orders' | 'sales' | 'top_products';

export function ShopkeeperAssistantView({
  shopId,
  insights,
  onNavigate,
  onReloadShop,
}: {
  shopId: string;
  insights: ShopInsights | null;
  onNavigate: (tab: string) => void;
  onReloadShop: () => Promise<void>;
}) {
  const [activeLens, setActiveLens] = useState<OpsLens>('low_stock');
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  const [ttsOn, setTtsOn] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'mr-IN' | 'hi-IN' | 'en-IN'>('hi-IN');
  const [lastQuery, setLastQuery] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [recentCommands, setRecentCommands] = useState<Array<{ query: string; time: string }>>([]);
  const [restockTarget, setRestockTarget] = useState<{ id: string; name: string; unit: string; available: number } | null>(null);
  const [restocking, setRestocking] = useState(false);
  const [actionBanner, setActionBanner] = useState('');
  const stopRef = useRef<(() => void) | null>(null);

  function inferLensFromQuery(q: string): OpsLens {
    const lower = q.toLowerCase();
    if (lower.includes('stock') || lower.includes('स्टॉक') || lower.includes('kam') || lower.includes('restock') || lower.includes('कमी')) {
      return 'low_stock';
    }
    if (lower.includes('order') || lower.includes('ऑर्डर') || lower.includes('pending')) {
      return 'orders';
    }
    if (lower.includes('top') || lower.includes('popular') || lower.includes('bika') || lower.includes('ज्यादा')) {
      return 'top_products';
    }
    if (lower.includes('sale') || lower.includes('expense') || lower.includes('बिक्री') || lower.includes('खर्च') || lower.includes('khata')) {
      return 'sales';
    }
    return activeLens;
  }

  async function runOpsQuery(q: string, forcedLens?: OpsLens) {
    if (!q.trim() || sending) return;
    setSending(true);
    setActionBanner('');
    const targetLens = forcedLens ?? inferLensFromQuery(q);
    setActiveLens(targetLens);
    setLastQuery(q);
    setInput('');
    try {
      const res = await apiRequest<{ reply: string }>(`/api/shops/${shopId}/assistant`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ question: q }),
      });
      setLastReply(res.reply);
      setRecentCommands((prev) => [
        { query: q, time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) },
        ...prev.slice(0, 4),
      ]);
      if (ttsOn) speakText(res.reply, voiceLang);
    } catch (e) {
      setLastReply(e instanceof Error ? e.message : 'Could not run operational query');
    } finally {
      setSending(false);
    }
  }

  async function confirmQuickRestock() {
    if (!restockTarget || restocking) return;
    setRestocking(true);
    try {
      await apiRequest(`/api/products/${restockTarget.id}/stock-adjustments`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({ action: 'ADD', quantity: 10, note: 'Restocked from Sahayak Command Center' }),
      });
      setActionBanner(`Added +10 ${restockTarget.unit} to ${restockTarget.name} and logged in inventory movements.`);
      setRestockTarget(null);
      await onReloadShop();
    } finally {
      setRestocking(false);
    }
  }

  const lenses: Array<{ id: OpsLens; title: string; query: string; metric: string }> = [
    {
      id: 'low_stock',
      title: 'Low-stock restock',
      query: 'आज कौनसा stock कम है?',
      metric: insights ? `${insights.lowStockProducts.length} item(s) low` : 'Check stock',
    },
    {
      id: 'orders',
      title: "Today's order queue",
      query: 'Aaj ke orders batao',
      metric: insights ? `${insights.todayOrdersCount} today (${insights.statusCounts['PENDING'] ?? 0} pending)` : 'Queue',
    },
    {
      id: 'sales',
      title: 'Sales & khata outflow',
      query: 'Monthly sales aur expenses batao',
      metric: insights ? formatPaise(insights.monthlyGrossSalesPaise) : 'Ledger',
    },
    {
      id: 'top_products',
      title: 'Top moving staples',
      query: 'Top selling products batao',
      metric: insights ? `${insights.topProducts.length} ranked` : 'Top items',
    },
  ];

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Shop Operations Command Center</h2>
          <p className="section-sub">
            Structured voice and text queries connected to your live store orders, stock, and khata records
          </p>
        </div>
        <div className="chip-row">
          <button type="button" className="chip-btn" aria-pressed={voiceLang === 'mr-IN'} onClick={() => setVoiceLang('mr-IN')}>
            मराठी
          </button>
          <button type="button" className="chip-btn" aria-pressed={voiceLang === 'hi-IN'} onClick={() => setVoiceLang('hi-IN')}>
            हिन्दी
          </button>
          <button type="button" className="chip-btn" aria-pressed={voiceLang === 'en-IN'} onClick={() => setVoiceLang('en-IN')}>
            English
          </button>
          <button type="button" className="chip-btn" aria-pressed={ttsOn} onClick={() => setTtsOn((v) => !v)}>
            <Volume2 size={14} aria-hidden="true" style={{ marginRight: '5px', verticalAlign: 'middle' }} />
            Speak summary {ttsOn ? 'on' : 'off'}
          </button>
        </div>
      </div>

      {/* Prominent Voice / Text Command Bar */}
      <section className="ops-command-shell">
        <form
          style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}
          onSubmit={(e) => {
            e.preventDefault();
            void runOpsQuery(input);
          }}
        >
          <button
            type="button"
            className="btn-secondary"
            aria-label={listening ? 'Stop voice command' : 'Speak shop command'}
            onClick={() => {
              if (listening) {
                stopRef.current?.();
                setListening(false);
                return;
              }
              setListening(true);
              stopRef.current = startBrowserSpeech(
                voiceLang,
                (t, isFinal) => {
                  setInput(t);
                  if (isFinal && t) {
                    setListening(false);
                    void runOpsQuery(t);
                  }
                },
                () => setListening(false),
                () => setListening(false)
              );
            }}
          >
            {listening ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
            {listening ? 'Stop' : 'Speak'}
          </button>
          <input
            className="field-input"
            style={{ flex: '1 1 240px' }}
            placeholder='Ask an operational question: "आज कौनसा stock कम है?" or "Aaj ke orders batao"'
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={sending || !input.trim()}>
            <Send size={15} aria-hidden="true" />
            {sending ? 'Querying...' : 'Run query'}
          </button>
        </form>

        <div className="ops-lens-grid" role="group" aria-label="Operational quick reports">
          {lenses.map((lens) => (
            <button
              key={lens.id}
              type="button"
              className="ops-lens-btn"
              aria-pressed={activeLens === lens.id}
              onClick={() => void runOpsQuery(lens.query, lens.id)}
            >
              <strong style={{ fontSize: '0.9rem' }}>{lens.title}</strong>
              <span className="section-sub tabular" style={{ fontSize: '0.8rem' }}>
                {lens.metric}
              </span>
            </button>
          ))}
        </div>
      </section>

      {actionBanner && <div className="notice-banner notice-success">{actionBanner}</div>}

      {/* Structured Operational Result Panel (replaces chat bubbles) */}
      {insights && (
        <section className="paper-panel section-block">
          {activeLens === 'low_stock' && (
            <>
              <div className="order-head">
                <div>
                  <h3>Low-stock restock report</h3>
                  <p className="section-sub">Products at or below reorder threshold in your SQLite inventory</p>
                </div>
                <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('inventory')}>
                  Full stock table
                </button>
              </div>
              {insights.lowStockProducts.length === 0 ? (
                <div className="well-panel">All products are currently above their reorder thresholds.</div>
              ) : (
                <ul className="order-items-list">
                  {insights.lowStockProducts.map((item) => (
                    <li key={item.id} style={{ alignItems: 'center', padding: '6px 0' }}>
                      <div>
                        <strong>{item.name}</strong>{' '}
                        <span className="section-sub hindi">({item.localName})</span>
                        <div className="section-sub tabular">
                          Available: <strong>{item.available} {item.unit}</strong> · Reorder at {item.threshold} {item.unit}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-primary btn-compact"
                        onClick={() => setRestockTarget(item)}
                      >
                        <Plus size={13} aria-hidden="true" />
                        Restock +10 {item.unit}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {activeLens === 'orders' && (
            <>
              <div className="order-head">
                <div>
                  <h3>Today&apos;s order breakdown</h3>
                  <p className="section-sub">Live status counts from your orders table</p>
                </div>
                <button type="button" className="btn-primary btn-compact" onClick={() => onNavigate('orders')}>
                  Process orders inbox
                </button>
              </div>
              <div className="pipeline-strip">
                {[
                  ['Pending', insights.statusCounts['PENDING'] ?? 0],
                  ['Accepted', insights.statusCounts['ACCEPTED'] ?? 0],
                  ['Packing', insights.statusCounts['PREPARING'] ?? 0],
                  ['Ready', insights.statusCounts['READY_FOR_PICKUP'] ?? 0],
                  ['Delivery', insights.statusCounts['OUT_FOR_DELIVERY'] ?? 0],
                  ['Completed', insights.statusCounts['COMPLETED'] ?? 0],
                ].map(([label, count]) => (
                  <div key={String(label)} className="pipeline-cell">
                    <span className="kpi-label">{label}</span>
                    <strong className="tabular" style={{ fontSize: '1.3rem', fontFamily: 'var(--font-display)' }}>
                      {count}
                    </strong>
                  </div>
                ))}
              </div>
            </>
          )}

          {activeLens === 'sales' && (
            <>
              <div className="order-head">
                <div>
                  <h3>Gross sales vs recorded khata outflow</h3>
                  <p className="section-sub">Live SQLite aggregates</p>
                </div>
                <button type="button" className="btn-secondary btn-compact" onClick={() => onNavigate('khata')}>
                  Open Khata
                </button>
              </div>
              <TremorBarList
                tone="shop"
                items={[
                  {
                    label: 'Monthly gross sales (completed orders)',
                    sublabel: `Paid ${formatPaise(insights.paidCompletedSalesPaise)}`,
                    value: insights.monthlyGrossSalesPaise,
                    valueText: formatPaise(insights.monthlyGrossSalesPaise),
                  },
                  {
                    label: 'Recorded outflow (expenses + supplier bills)',
                    value: insights.recordedOutflowPaise,
                    valueText: formatPaise(insights.recordedOutflowPaise),
                  },
                ]}
              />
              <p className="notice-banner">{insights.grossSalesDisclaimer}</p>
            </>
          )}

          {activeLens === 'top_products' && (
            <>
              <h3>Top moving staples (completed orders)</h3>
              {insights.topProducts.length === 0 ? (
                <div className="well-panel">No completed orders recorded yet.</div>
              ) : (
                <TremorBarList
                  tone="customer"
                  items={insights.topProducts.slice(0, 6).map((p) => ({
                    label: p.name,
                    sublabel: `${p.unitsSold} ${p.unit} sold`,
                    value: p.revenuePaise,
                    valueText: formatPaise(p.revenuePaise),
                  }))}
                />
              )}
            </>
          )}

          {lastReply && (
            <div className="status-summary-box hindi" style={{ whiteSpace: 'pre-line' }}>
              <strong>Live summary{lastQuery ? ` for “${lastQuery}”` : ''}:</strong>
              <div style={{ marginTop: '4px' }}>{lastReply}</div>
            </div>
          )}
        </section>
      )}

      {recentCommands.length > 0 && (
        <div className="chip-row" aria-label="Recent operational queries">
          <span className="section-sub" style={{ alignSelf: 'center' }}>Recent:</span>
          {recentCommands.map((rc, i) => (
            <button key={`${rc.query}-${i}`} type="button" className="chip-btn" onClick={() => void runOpsQuery(rc.query)}>
              {rc.query} ({rc.time})
            </button>
          ))}
        </div>
      )}

      {/* Honest AI Capability Status Strip */}
      <div className="ops-honesty-strip">
        <span>
          <strong>Active engine:</strong> Live SQLite operational aggregates + deterministic Marathi/Hindi/English NLP.
        </span>
        <span>
          <strong>Planned:</strong> Automated demand forecasting &amp; supplier auto-drafts (not yet active).
        </span>
      </div>

      {restockTarget && (
        <ConfirmDialog
          title={`Confirm restock for ${restockTarget.name}?`}
          description={`Add +10 ${restockTarget.unit} to ${restockTarget.name} (currently ${restockTarget.available} ${restockTarget.unit} available) and record an inventory movement.`}
          confirmLabel="Confirm & add stock"
          busy={restocking}
          onCancel={() => setRestockTarget(null)}
          onConfirm={() => void confirmQuickRestock()}
        />
      )}
    </div>
  );
}

/* ==================== TREMOR-INSPIRED BUSINESS INSIGHTS ==================== */
export function ShopkeeperInsightsView({ insights }: { insights: ShopInsights | null }) {
  if (!insights) return <div className="well-panel">Loading shop insights...</div>;

  const pipeline = [
    { label: 'Pending', count: insights.statusCounts['PENDING'] ?? 0 },
    { label: 'Accepted', count: insights.statusCounts['ACCEPTED'] ?? 0 },
    { label: 'Packing', count: insights.statusCounts['PREPARING'] ?? 0 },
    { label: 'Ready', count: insights.statusCounts['READY_FOR_PICKUP'] ?? 0 },
    { label: 'Out for delivery', count: insights.statusCounts['OUT_FOR_DELIVERY'] ?? 0 },
    { label: 'Completed', count: insights.statusCounts['COMPLETED'] ?? 0 },
  ];

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Business Insights</h2>
          <p className="section-sub">Live figures calculated from completed orders, stock levels, and khata outflow</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-tile">
          <span className="kpi-label">Today gross sales</span>
          <span className="kpi-value tabular">{formatPaise(insights.todayGrossSalesPaise)}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Monthly gross sales</span>
          <span className="kpi-value tabular">{formatPaise(insights.monthlyGrossSalesPaise)}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Recorded outflow</span>
          <span className="kpi-value tabular">{formatPaise(insights.recordedOutflowPaise)}</span>
        </div>
        <div className="kpi-tile">
          <span className="kpi-label">Unique customers</span>
          <span className="kpi-value tabular">{insights.totalCustomers}</span>
        </div>
      </div>

      <div className="notice-banner">{insights.grossSalesDisclaimer}</div>

      <div className="two-col-split">
        <section className="paper-panel section-block">
          <h3>Gross sales vs recorded outflow</h3>
          <TremorBarList
            tone="shop"
            items={[
              {
                label: 'Monthly gross sales (completed)',
                sublabel: `Paid ${formatPaise(insights.paidCompletedSalesPaise)}`,
                value: insights.monthlyGrossSalesPaise,
                valueText: formatPaise(insights.monthlyGrossSalesPaise),
              },
              {
                label: 'Recorded outflow (expenses + supplier bills)',
                value: insights.recordedOutflowPaise,
                valueText: formatPaise(insights.recordedOutflowPaise),
              },
              {
                label: "Today's gross sales",
                value: insights.todayGrossSalesPaise,
                valueText: formatPaise(insights.todayGrossSalesPaise),
              },
            ]}
          />

          <h3 style={{ marginTop: '0.5rem' }}>Order pipeline breakdown</h3>
          <div className="pipeline-strip">
            {pipeline.map((p) => (
              <div key={p.label} className="pipeline-cell">
                <span className="kpi-label">{p.label}</span>
                <strong className="tabular" style={{ fontSize: '1.25rem', fontFamily: 'var(--font-display)' }}>
                  {p.count}
                </strong>
              </div>
            ))}
          </div>
        </section>

        <section className="paper-panel section-block">
          <h3>Top selling products (completed orders)</h3>
          {insights.topProducts.length === 0 ? (
            <p className="section-sub">No completed orders yet.</p>
          ) : (
            <TremorBarList
              tone="customer"
              items={insights.topProducts.slice(0, 6).map((p) => ({
                label: p.name,
                sublabel: `${p.unitsSold} ${p.unit}`,
                value: p.revenuePaise,
                valueText: formatPaise(p.revenuePaise),
              }))}
            />
          )}
        </section>
      </div>
    </div>
  );
}

/* ==================== KHATA: UDHAAR, EXPENSES & VENDORS ==================== */
export function ShopkeeperKhataView({
  shopId,
  vendors,
  expenses,
  products,
  udhaar,
  onReload,
}: {
  shopId: string;
  vendors: Vendor[];
  expenses: Expense[];
  products: Product[];
  udhaar: ShopUdhaarData | null;
  onReload: () => Promise<void>;
}) {
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [restockProductId, setRestockProductId] = useState('');
  const [restockQty, setRestockQty] = useState('');
  const [vName, setVName] = useState('');
  const [vCat, setVCat] = useState('');
  const [vContact, setVContact] = useState('');
  const [udhaarCustName, setUdhaarCustName] = useState('Ananya Verma');
  const [udhaarAmount, setUdhaarAmount] = useState('');
  const [udhaarNote, setUdhaarNote] = useState('');
  const [payDialog, setPayDialog] = useState<{ customerId: string; customerName: string; balancePaise: number } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function addUdhaarCharge(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const custId = udhaarCustName.toLowerCase().includes('ananya')
        ? 'cust_ananya'
        : udhaarCustName.toLowerCase().includes('sunita')
          ? 'cust_sunita'
          : undefined;
      await apiRequest(`/api/shops/${shopId}/udhaar/charge`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({
          customerId: custId,
          customerName: udhaarCustName,
          amount_inr: Number(udhaarAmount),
          note: udhaarNote || 'Manual khata entry',
        }),
      });
      setUdhaarAmount('');
      setUdhaarNote('');
      setMsg('Udhaar charge recorded in transactional ledger.');
      await onReload();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to record udhaar');
    }
  }

  async function recordUdhaarPayment() {
    if (!payDialog) return;
    setErr('');
    setMsg('');
    try {
      await apiRequest(`/api/shops/${shopId}/udhaar/payment`, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({
          customerId: payDialog.customerId,
          customerName: payDialog.customerName,
          amount_inr: Number(payAmount),
          note: 'Counter repayment received (Demo)',
        }),
      });
      setPayDialog(null);
      setPayAmount('');
      setMsg('Udhaar repayment recorded in transactional ledger.');
      await onReload();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to record repayment');
    }
  }

  async function recordPurchase(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const endpoint = vendorId || restockProductId
        ? `/api/shops/${shopId}/vendor-purchases`
        : `/api/shops/${shopId}/expenses`;
      await apiRequest(endpoint, {
        method: 'POST',
        role: 'SHOPKEEPER',
        body: JSON.stringify({
          description: desc,
          amount_inr: Number(amount),
          vendor_id: vendorId || null,
          restockProductId: restockProductId || null,
          restockQuantity: Number(restockQty) || 0,
        }),
      });
      setDesc('');
      setAmount('');
      setRestockProductId('');
      setRestockQty('');
      setMsg(restockProductId ? 'Supplier purchase recorded & inventory restocked atomically!' : 'Expense recorded.');
      await onReload();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Failed to save entry');
    }
  }

  async function addVendor(e: React.FormEvent) {
    e.preventDefault();
    await apiRequest(`/api/shops/${shopId}/vendors`, {
      method: 'POST',
      role: 'SHOPKEEPER',
      body: JSON.stringify({ name: vName, category: vCat || 'Wholesale', contact_name: vContact || 'Supplier' }),
    });
    setVName('');
    setVCat('');
    setVContact('');
    await onReload();
  }

  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Khata — Expenses &amp; Vendors</h2>
          <p className="section-sub">Record shop expenses or supplier restock purchases linked directly to inventory</p>
        </div>
        <Wallet size={20} color="var(--color-shop)" aria-hidden="true" />
      </div>

      {msg && <div className="notice-banner notice-success">{msg}</div>}
      {err && <div className="notice-banner notice-error">{err}</div>}

      {/* Transactional Customer Udhaar Khata Section */}
      {udhaar && (
        <section className="paper-panel section-block">
          <div className="order-head">
            <div>
              <h3>Customer Udhaar Khata (Credit Ledger)</h3>
              <p className="section-sub">Balances calculated transactionally from charges minus repayments</p>
            </div>
            <strong className="tabular" style={{ fontSize: '1.3rem', fontFamily: 'var(--font-display)' }}>
              {formatPaise(udhaar.totalOutstandingPaise)} outstanding
            </strong>
          </div>

          <div className="store-strip">
            {udhaar.balances.map((b) => (
              <div key={b.customer_id} className="well-panel" style={{ padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div className="order-head">
                  <strong>{b.customer_name}</strong>
                  <strong className="tabular">{formatPaise(b.balance_paise)}</strong>
                </div>
                <div className="section-sub tabular" style={{ fontSize: '0.78rem' }}>
                  Charged {formatPaise(b.total_charged_paise)} | Paid {formatPaise(b.total_paid_paise)}
                </div>
                {b.balance_paise > 0 && (
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    onClick={() => {
                      setPayDialog({
                        customerId: b.customer_id,
                        customerName: b.customer_name,
                        balancePaise: b.balance_paise,
                      });
                      setPayAmount(String(b.balance_paise / 100));
                    }}
                  >
                    <IndianRupee size={13} aria-hidden="true" />
                    Record payment
                  </button>
                )}
              </div>
            ))}
          </div>

          <form className="form-grid" onSubmit={addUdhaarCharge}>
            <input className="field-input" placeholder="Customer name" value={udhaarCustName} onChange={(e) => setUdhaarCustName(e.target.value)} required />
            <input className="field-input" type="number" step="1" placeholder="Udhaar amount (₹)" value={udhaarAmount} onChange={(e) => setUdhaarAmount(e.target.value)} required />
            <input className="field-input" placeholder="Note (e.g. Monthly groceries)" value={udhaarNote} onChange={(e) => setUdhaarNote(e.target.value)} />
            <button type="submit" className="btn-primary">Add Udhaar entry</button>
          </form>
        </section>
      )}

      {payDialog && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="udhaar-pay-title">
          <div className="dialog-panel">
            <h3 id="udhaar-pay-title">Record Udhaar payment from {payDialog.customerName}</h3>
            <p className="section-sub">Current balance: {formatPaise(payDialog.balancePaise)}</p>
            <div>
              <label className="field-label" htmlFor="udhaar-pay-amt">Amount received (₹)</label>
              <input id="udhaar-pay-amt" type="number" step="1" className="field-input" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />
            </div>
            <div className="dialog-footer">
              <button type="button" className="btn-secondary" onClick={() => setPayDialog(null)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => void recordUdhaarPayment()}>Confirm repayment</button>
            </div>
          </div>
        </div>
      )}

      <div className="two-col-split">
        <form className="paper-panel section-block" onSubmit={recordPurchase}>
          <h3>New khata entry</h3>
          <div>
            <label className="field-label" htmlFor="khata-desc">Description</label>
            <input id="khata-desc" className="field-input" placeholder="e.g. 25kg Basmati restock" value={desc} onChange={(e) => setDesc(e.target.value)} required />
          </div>
          <div>
            <label className="field-label" htmlFor="khata-amt">Amount (₹)</label>
            <input id="khata-amt" className="field-input" type="number" step="1" placeholder="e.g. 1800" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </div>
          <div>
            <label className="field-label" htmlFor="khata-vendor">Supplier / Vendor</label>
            <select id="khata-vendor" className="field-select" value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">General shop expense (no vendor)</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="khata-restock">Link inventory restock (optional)</label>
            <select id="khata-restock" className="field-select" value={restockProductId} onChange={(e) => setRestockProductId(e.target.value)}>
              <option value="">Do not modify stock</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
              ))}
            </select>
          </div>
          {restockProductId && (
            <div>
              <label className="field-label" htmlFor="khata-qty">Quantity to add</label>
              <input id="khata-qty" className="field-input" type="number" step="0.5" placeholder="e.g. 25" value={restockQty} onChange={(e) => setRestockQty(e.target.value)} required />
            </div>
          )}
          <button type="submit" className="btn-primary">Save khata entry</button>
        </form>

        <div className="section-block">
          <section className="paper-panel section-block">
            <h3>Expense &amp; purchase ledger</h3>
            <ul className="order-items-list">
              {expenses.map((ex) => (
                <li key={ex.id}>
                  <span>
                    <strong>{ex.description}</strong>{' '}
                    <span className="section-sub">
                      ({ex.vendor_name ?? ex.category} — {formatLocalTime(ex.expense_date)})
                    </span>
                  </span>
                  <strong className="tabular">{formatPaise(ex.amount_paise)}</strong>
                </li>
              ))}
            </ul>
          </section>

          <section className="paper-panel section-block">
            <div className="order-head">
              <h3>Registered wholesalers ({vendors.length})</h3>
              <Building2 size={18} aria-hidden="true" />
            </div>
            <div className="ledger-list">
              {vendors.map((v) => (
                <div key={v.id} className="well-panel" style={{ padding: '0.75rem 1rem' }}>
                  <strong>{v.name}</strong> — <span className="section-sub">{v.category}</span>
                  <div className="section-sub">{v.contact_name} ({v.phone})</div>
                </div>
              ))}
            </div>
            <form className="form-grid" onSubmit={addVendor}>
              <input className="field-input" placeholder="Vendor name" value={vName} onChange={(e) => setVName(e.target.value)} required />
              <input className="field-input" placeholder="Category" value={vCat} onChange={(e) => setVCat(e.target.value)} />
              <input className="field-input" placeholder="Contact name" value={vContact} onChange={(e) => setVContact(e.target.value)} />
              <button type="submit" className="btn-secondary">Add vendor</button>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}

/* ==================== CUSTOMERS DIRECTORY ==================== */
export function ShopkeeperCustomersView({
  customers,
}: {
  customers: Array<{
    customer_id: string;
    customer_name: string;
    customer_phone: string;
    order_count: number;
    completed_total_paise: number;
    last_order_at: string;
  }>;
}) {
  return (
    <div className="section-block">
      <div className="section-header">
        <div>
          <h2>Neighbourhood Buyers</h2>
          <p className="section-sub">Derived from your shop&apos;s real order history</p>
        </div>
        <Users size={20} color="var(--color-shop)" aria-hidden="true" />
      </div>

      <div className="ledger-list">
        {customers.map((c) => (
          <article key={c.customer_id} className="order-card order-head">
            <div>
              <strong>{c.customer_name}</strong>
              <div className="section-sub">
                {c.customer_phone} — Last order {formatLocalTime(c.last_order_at)}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <strong className="tabular">{formatPaise(c.completed_total_paise)}</strong>
              <div className="section-sub">{c.order_count} order(s)</div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
