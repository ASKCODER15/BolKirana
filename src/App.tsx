import { useEffect, useState, useCallback } from 'react';
import { MotionConfig, motion } from 'motion/react';
import {
  Home,
  Mic,
  CalendarDays,
  Wallet,
  User,
  LayoutDashboard,
  Package,
  Sparkles,
  BarChart3,
  BookOpen,
  Users,
  ClipboardList,
  ShoppingBag,
  Store,
} from 'lucide-react';
import { apiRequest } from './api';
import type {
  UserRole,
  Shop,
  CustomerProfile,
  Product,
  CartItem,
  Order,
  RationPreview,
  SpendingSummary,
  Vendor,
  Expense,
  ShopInsights,
  CustomerUdhaarData,
  ShopUdhaarData,
} from './types';
import { ReceiptModal } from './components/ReceiptModal';
import { MotionTabStage } from './components/MotionPrimitives';
import { HomeVoiceOverlay } from './components/HomeVoiceOverlay';
import { VoiceCapsule } from './components/VoiceCapsule';
import { MarketplaceFooter } from './components/MarketplaceVisuals';
import type { FulfillmentType } from './types';
import {
  CustomerHomeView,
  CustomerVoiceOrderView,
  CustomerOrdersView,
  CustomerRationView,
  CustomerBudgetView,
  CustomerProfileView,
} from './components/CustomerViews';
import {
  ShopkeeperDashboardView,
  ShopkeeperOrdersView,
  ShopkeeperInventoryView,
  ShopkeeperAssistantView,
  ShopkeeperInsightsView,
  ShopkeeperKhataView,
  ShopkeeperCustomersView,
} from './components/ShopkeeperViews';
import { ProductExperience } from './components/ProductExperience';
import { isFirebaseConfigured } from './services/firebaseClient';

type CustomerTab = 'home' | 'voice' | 'orders' | 'ration' | 'budget' | 'profile';
type ShopkeeperTab = 'dashboard' | 'orders' | 'inventory' | 'assistant' | 'insights' | 'khata' | 'customers';

export function App() {
  const [useOfflineDemo, setUseOfflineDemo] = useState(false);

  if (isFirebaseConfigured || !useOfflineDemo) {
    return (
      <ProductExperience
        onEnterOfflineDemo={isFirebaseConfigured ? undefined : () => setUseOfflineDemo(true)}
      />
    );
  }

  return <OfflineDemoApp />;
}

function OfflineDemoApp() {
  const [role, setRole] = useState<UserRole>('CUSTOMER');
  const [customerTab, setCustomerTab] = useState<CustomerTab>('home');
  const [shopTab, setShopTab] = useState<ShopkeeperTab>('dashboard');

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState('');
  const [toastMsg, setToastMsg] = useState('');

  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState<string>('store_sharma');
  const [shopkeeperShopId, setShopkeeperShopId] = useState<string>('store_sharma');

  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [ration, setRation] = useState<RationPreview | null>(null);
  const [spending, setSpending] = useState<SpendingSummary | null>(null);
  const [customerUdhaar, setCustomerUdhaar] = useState<CustomerUdhaarData | null>(null);

  const [shopOrders, setShopOrders] = useState<Order[]>([]);
  const [shopProducts, setShopProducts] = useState<Product[]>([]);
  const [shopInsights, setShopInsights] = useState<ShopInsights | null>(null);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [shopUdhaar, setShopUdhaar] = useState<ShopUdhaarData | null>(null);
  const [showDemoGuide, setShowDemoGuide] = useState(false);
  const [shopCustomers, setShopCustomers] = useState<Array<{
    customer_id: string;
    customer_name: string;
    customer_phone: string;
    order_count: number;
    completed_total_paise: number;
    last_order_at: string;
  }>>([]);

  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [voiceOverlayOpen, setVoiceOverlayOpen] = useState(false);

  const loadSessionAndShops = useCallback(async () => {
    const [sess, shopRes] = await Promise.all([
      apiRequest<{
        session: { role: UserRole; customerId: string; shopId: string };
        customer: CustomerProfile;
      }>('/api/demo/session'),
      apiRequest<{ shops: Shop[] }>('/api/shops'),
    ]);
    setCustomer(sess.customer);
    setShops(shopRes.shops);
    setSelectedShopId((prev) => prev || sess.customer.preferred_shop_id || 'store_sharma');
    setShopkeeperShopId(sess.session.shopId || 'store_sharma');
    return { customer: sess.customer, shopId: sess.session.shopId || 'store_sharma' };
  }, []);

  const loadCustomerData = useCallback(async (custId: string, shopId: string) => {
    const [prodRes, ordRes, ratRes, spendRes, udhRes] = await Promise.all([
      apiRequest<{ products: Product[] }>(`/api/shops/${shopId}/products`, { role: 'CUSTOMER' }),
      apiRequest<{ orders: Order[] }>(`/api/customers/${custId}/orders`, { role: 'CUSTOMER' }),
      apiRequest<RationPreview>(`/api/customers/${custId}/ration-plan/preview`, { role: 'CUSTOMER' }),
      apiRequest<SpendingSummary>(`/api/customers/${custId}/spending`, { role: 'CUSTOMER' }),
      apiRequest<CustomerUdhaarData>(`/api/customers/${custId}/udhaar`, { role: 'CUSTOMER' }),
    ]);
    setProducts(prodRes.products);
    setCustomerOrders(ordRes.orders);
    setRation(ratRes);
    setSpending(spendRes);
    setCustomerUdhaar(udhRes);
  }, []);

  const loadShopkeeperData = useCallback(async (shopId: string) => {
    const [prodRes, ordRes, insRes, venRes, expRes, custRes, udhRes] = await Promise.all([
      apiRequest<{ products: Product[] }>(`/api/shops/${shopId}/products`, { role: 'SHOPKEEPER' }),
      apiRequest<{ orders: Order[] }>(`/api/shops/${shopId}/orders`, { role: 'SHOPKEEPER' }),
      apiRequest<ShopInsights>(`/api/shops/${shopId}/insights`, { role: 'SHOPKEEPER' }),
      apiRequest<{ vendors: Vendor[] }>(`/api/shops/${shopId}/vendors`, { role: 'SHOPKEEPER' }),
      apiRequest<{ expenses: Expense[] }>(`/api/shops/${shopId}/expenses`, { role: 'SHOPKEEPER' }),
      apiRequest<{ customers: typeof shopCustomers }>(`/api/shops/${shopId}/customers`, { role: 'SHOPKEEPER' }),
      apiRequest<ShopUdhaarData>(`/api/shops/${shopId}/udhaar`, { role: 'SHOPKEEPER' }),
    ]);
    setShopProducts(prodRes.products);
    setShopOrders(ordRes.orders);
    setShopInsights(insRes);
    setVendors(venRes.vendors);
    setExpenses(expRes.expenses);
    setShopCustomers(custRes.customers);
    setShopUdhaar(udhRes);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { customer: cust, shopId } = await loadSessionAndShops();
        await loadCustomerData(cust.id, cust.preferred_shop_id || 'store_sharma');
        await loadShopkeeperData(shopId);
      } catch (e) {
        setErrorBanner(e instanceof Error ? e.message : 'Failed to connect to BolKirana API');
      } finally {
        setLoading(false);
      }
    })();
  }, [loadSessionAndShops, loadCustomerData, loadShopkeeperData]);

  async function handleSwitchRole(nextRole: UserRole) {
    setRole(nextRole);
    setToastMsg('');
    await apiRequest('/api/demo/switch-role', {
      method: 'POST',
      body: JSON.stringify({ role: nextRole }),
    });
    if (nextRole === 'SHOPKEEPER') {
      await loadShopkeeperData(shopkeeperShopId);
    } else if (customer) {
      await loadCustomerData(customer.id, selectedShopId);
    }
  }

  async function handleSelectShop(shopId: string) {
    setSelectedShopId(shopId);
    setCart([]);
    if (customer) {
      const prodRes = await apiRequest<{ products: Product[] }>(`/api/shops/${shopId}/products`, { role: 'CUSTOMER' });
      setProducts(prodRes.products);
    }
  }

  function handleUpdateCart(product: Product, delta: number) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx === -1) {
        return delta > 0 ? [...prev, { product, quantity: Math.min(delta, product.available_quantity) }] : prev;
      }
      const nextQty = Number((prev[idx].quantity + delta).toFixed(2));
      if (nextQty <= 0) return prev.filter((_, i) => i !== idx);
      const copy = [...prev];
      copy[idx] = { product, quantity: Math.min(nextQty, product.available_quantity) };
      return copy;
    });
  }

  function handleRemoveFromCart(product: Product) {
    setCart((prev) => prev.filter((c) => c.product.id !== product.id));
  }

  async function handleDirectCheckout(opts: { fulfillment: FulfillmentType; paymentMethod: string }) {
    if (!customer || !selectedShop || cart.length === 0) return;
    const res = await apiRequest<{ order: Order }>('/api/orders', {
      method: 'POST',
      role: 'CUSTOMER',
      body: JSON.stringify({
        shopId: selectedShop.id,
        items: cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
        fulfillmentType: opts.fulfillment,
        paymentMethod: opts.paymentMethod,
        source: 'MANUAL',
        deliveryAddress: customer.delivery_address,
        idempotencyKey: `basket_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      }),
    });
    setCart([]);
    setToastMsg(`Order ${res.order.order_number} sent to ${res.order.shop_name}!`);
    await loadCustomerData(customer.id, selectedShopId);
    await loadShopkeeperData(shopkeeperShopId);
    setCustomerTab('orders');
  }

  const selectedShop = shops.find((s) => s.id === selectedShopId) ?? shops[0] ?? null;
  const shopkeeperShop = shops.find((s) => s.id === shopkeeperShopId) ?? shops[0] ?? null;
  const pendingShopCount = shopOrders.filter((o) => o.status === 'PENDING').length;

  const customerNav: Array<{ id: CustomerTab; label: string; icon: typeof Home; badge?: number }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'voice', label: 'Speak', icon: Mic, badge: cart.length || undefined },
    { id: 'orders', label: 'Orders', icon: ClipboardList },
    { id: 'ration', label: 'Ration', icon: CalendarDays },
    { id: 'budget', label: 'Budget', icon: Wallet },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const shopNav: Array<{ id: ShopkeeperTab; label: string; icon: typeof Home; badge?: number }> = [
    { id: 'dashboard', label: 'Dukaan', icon: LayoutDashboard },
    { id: 'orders', label: 'Orders', icon: ClipboardList, badge: pendingShopCount || undefined },
    { id: 'inventory', label: 'Stock', icon: Package },
    { id: 'assistant', label: 'Sahayak', icon: Sparkles },
    { id: 'insights', label: 'Hisab', icon: BarChart3 },
    { id: 'khata', label: 'Khata', icon: BookOpen },
    { id: 'customers', label: 'Grahak', icon: Users },
  ];

  const activeNav = role === 'CUSTOMER' ? customerNav : shopNav;

  return (
    <MotionConfig reducedMotion="user">
    <div className="app-shell" data-mode={role}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <img src="/assets/bolkirana-customer-256.png" alt="BolKirana mark" className="brand-mark" />
            <div>
              <div className="brand-wordmark">BolKirana</div>
              <span className="brand-sub hindi">बोलकिराना — Neighbourhood Kirana</span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {role === 'CUSTOMER' && (
              <button
                type="button"
                className="topbar-mic-btn"
                onClick={() => setVoiceOverlayOpen(true)}
                aria-label="Open voice grocery order microphone"
              >
                <Mic size={16} aria-hidden="true" />
                <span className="topbar-mic-label">Speak</span>
              </button>
            )}
            <div className="role-switch" role="group" aria-label="Switch demo window">
              <button
                type="button"
                className="role-btn"
                aria-pressed={role === 'CUSTOMER'}
                onClick={() => void handleSwitchRole('CUSTOMER')}
              >
                <ShoppingBag size={15} aria-hidden="true" />
                Customer
              </button>
              <button
                type="button"
                className="role-btn"
                aria-pressed={role === 'SHOPKEEPER'}
                onClick={() => void handleSwitchRole('SHOPKEEPER')}
              >
                <Store size={15} aria-hidden="true" />
                Shopkeeper
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="workspace-layout">
        <nav className="side-rail" aria-label="Primary navigation">
          <div className="rail-store-card">
            <div className="kpi-label">{role === 'CUSTOMER' ? 'Selected dukaan' : 'Managing store'}</div>
            <strong style={{ fontSize: '0.9rem', display: 'block', marginTop: '2px' }}>
              {(role === 'CUSTOMER' ? selectedShop : shopkeeperShop)?.name ?? 'Sharma Kirana'}
            </strong>
            <span className="section-sub" style={{ fontSize: '0.76rem' }}>
              {(role === 'CUSTOMER' ? selectedShop : shopkeeperShop)?.distance_text} — Demo mode
            </span>
          </div>

          {activeNav.map((item) => {
            const Icon = item.icon;
            const current = role === 'CUSTOMER' ? customerTab === item.id : shopTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="rail-item"
                aria-current={current ? 'page' : undefined}
                onClick={() =>
                  role === 'CUSTOMER'
                    ? setCustomerTab(item.id as CustomerTab)
                    : setShopTab(item.id as ShopkeeperTab)
                }
              >
                {current && (
                  <motion.span
                    layoutId={`nav-pill-${role}`}
                    className="rail-active-pill"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    aria-hidden="true"
                  />
                )}
                <span className="rail-item-left">
                  <Icon size={18} aria-hidden="true" />
                  {item.label}
                </span>
                {item.badge ? <span className="nav-count tabular">{item.badge}</span> : null}
              </button>
            );
          })}
        </nav>

        <main className="main-pane">
          {!loading && (
            <VoiceCapsule
              role={role}
              customer={customer}
              shop={role === 'CUSTOMER' ? selectedShop : shopkeeperShop}
              products={role === 'CUSTOMER' ? products : shopProducts}
              onOrderPlaced={(ord) => {
                setToastMsg(`Voice Capsule order ${ord.order_number} sent to ${ord.shop_name}!`);
                if (customer) {
                  void loadCustomerData(customer.id, selectedShopId);
                  void loadShopkeeperData(shopkeeperShopId);
                }
              }}
              onShopMutated={async () => {
                await loadSessionAndShops();
                await loadShopkeeperData(shopkeeperShopId);
                if (customer) await loadCustomerData(customer.id, selectedShopId);
              }}
            />
          )}
          {showDemoGuide ? (
            <div className="notice-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.65rem 1rem' }}>
              <span style={{ fontSize: '0.82rem' }}>
                <strong>60-sec Demo Flow:</strong> 1) Open <strong>Speak</strong> &amp; place a Marathi/Hindi order → 2) Switch to <strong>Shopkeeper</strong> → 3) Accept, Read Aloud &amp; Complete to see live Stock, Kirana Parchi &amp; Udhaar Khata.
              </span>
              <button type="button" className="btn-secondary btn-compact" onClick={() => setShowDemoGuide(false)}>
                Hide
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '-0.75rem' }}>
              <button type="button" className="btn-secondary btn-compact" onClick={() => setShowDemoGuide(true)}>
                Demo guide
              </button>
            </div>
          )}
          {errorBanner && <div className="notice-banner notice-error">{errorBanner}</div>}
          {toastMsg && <div className="notice-banner notice-success">{toastMsg}</div>}

          {loading || !customer ? (
            <div className="section-block" aria-label="Loading BolKirana">
              <div className="skeleton-block" style={{ minHeight: '220px' }} />
              <div className="kpi-grid">
                <div className="skeleton-block" />
                <div className="skeleton-block" />
                <div className="skeleton-block" />
              </div>
            </div>
          ) : (
            <MotionTabStage tabKey={`${role}-${role === 'CUSTOMER' ? customerTab : shopTab}`}>
              {role === 'CUSTOMER' ? (
            <>
              {customerTab === 'home' && (
                <CustomerHomeView
                  customer={customer}
                  shops={shops}
                  selectedShop={selectedShop}
                  products={products}
                  cart={cart}
                  orders={customerOrders}
                  ration={ration}
                  spending={spending}
                  onSelectShop={(id) => void handleSelectShop(id)}
                  onUpdateCart={handleUpdateCart}
                  onRemoveFromCart={handleRemoveFromCart}
                  onDirectCheckout={handleDirectCheckout}
                  onOpenVoiceOverlay={() => setVoiceOverlayOpen(true)}
                  voiceOverlayOpen={voiceOverlayOpen}
                  onNavigate={(tab) => setCustomerTab(tab)}
                />
              )}
              {customerTab === 'voice' && (
                <CustomerVoiceOrderView
                  customer={customer}
                  selectedShop={selectedShop}
                  products={products}
                  cart={cart}
                  onSetCart={setCart}
                  onUpdateCart={handleUpdateCart}
                  onOrderPlaced={(ord) => {
                    setToastMsg(`Order ${ord.order_number} sent to ${ord.shop_name}!`);
                    void loadCustomerData(customer.id, selectedShopId);
                    void loadShopkeeperData(shopkeeperShopId);
                    setCustomerTab('orders');
                  }}
                />
              )}
              {customerTab === 'orders' && (
                <CustomerOrdersView
                  orders={customerOrders}
                  onRefresh={() => void loadCustomerData(customer.id, selectedShopId)}
                  onOpenReceipt={setReceiptOrder}
                  onCancelOrder={async (orderId) => {
                    await apiRequest(`/api/orders/${orderId}/status`, {
                      method: 'PATCH',
                      role: 'CUSTOMER',
                      body: JSON.stringify({ status: 'CANCELLED', note: 'Cancelled by customer' }),
                    });
                    await loadCustomerData(customer.id, selectedShopId);
                    await loadShopkeeperData(shopkeeperShopId);
                  }}
                />
              )}
              {customerTab === 'ration' && (
                <CustomerRationView
                  ration={ration}
                  onReload={() => loadCustomerData(customer.id, selectedShopId)}
                  onOrderApproved={(ord) => {
                    setToastMsg(`Monthly ration order ${ord.order_number} submitted!`);
                    void loadCustomerData(customer.id, selectedShopId);
                    void loadShopkeeperData(shopkeeperShopId);
                  }}
                />
              )}
              {customerTab === 'budget' && (
                <CustomerBudgetView
                  customerId={customer.id}
                  spending={spending}
                  udhaar={customerUdhaar}
                  onReload={() => loadCustomerData(customer.id, selectedShopId)}
                />
              )}
              {customerTab === 'profile' && (
                <CustomerProfileView
                  customer={customer}
                  shops={shops}
                  selectedShop={selectedShop}
                  orders={customerOrders}
                  spending={spending}
                  udhaar={customerUdhaar}
                  onSaved={async () => {
                    const { customer: updated } = await loadSessionAndShops();
                    setSelectedShopId(updated.preferred_shop_id);
                    await loadCustomerData(updated.id, updated.preferred_shop_id);
                  }}
                  onOrderPlaced={(ord) => {
                    setToastMsg(`Auto-order ${ord.order_number} placed at ${ord.shop_name}!`);
                    void loadCustomerData(customer.id, selectedShopId);
                    void loadShopkeeperData(shopkeeperShopId);
                  }}
                  onOpenOrders={() => setCustomerTab('orders')}
                />
              )}
            </>
          ) : (
            shopkeeperShop && (
              <>
                {shopTab === 'dashboard' && (
                  <ShopkeeperDashboardView
                    shop={shopkeeperShop}
                    orders={shopOrders}
                    insights={shopInsights}
                    onAdvanceOrder={async (orderId, status) => {
                      await apiRequest(`/api/orders/${orderId}/status`, {
                        method: 'PATCH',
                        role: 'SHOPKEEPER',
                        body: JSON.stringify({ status }),
                      });
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                    onReloadShop={async () => {
                      await loadSessionAndShops();
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                    onNavigate={(t) => setShopTab(t as ShopkeeperTab)}
                  />
                )}
                {shopTab === 'orders' && (
                  <ShopkeeperOrdersView
                    shopId={shopkeeperShopId}
                    orders={shopOrders}
                    onRefresh={() => void loadShopkeeperData(shopkeeperShopId)}
                    onOpenReceipt={setReceiptOrder}
                    onAdvanceOrder={async (orderId, status) => {
                      await apiRequest(`/api/orders/${orderId}/status`, {
                        method: 'PATCH',
                        role: 'SHOPKEEPER',
                        body: JSON.stringify({ status }),
                      });
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                    onMarkPaid={async (orderId, label) => {
                      await apiRequest(`/api/orders/${orderId}/payment-status`, {
                        method: 'POST',
                        role: 'SHOPKEEPER',
                        body: JSON.stringify({ paymentStatus: label }),
                      });
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                  />
                )}
                {shopTab === 'inventory' && (
                  <ShopkeeperInventoryView
                    shopId={shopkeeperShopId}
                    products={shopProducts}
                    onReload={async () => {
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                  />
                )}
                {shopTab === 'assistant' && (
                  <ShopkeeperAssistantView
                    shopId={shopkeeperShopId}
                    insights={shopInsights}
                    onNavigate={(t) => setShopTab(t as ShopkeeperTab)}
                    onReloadShop={async () => {
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                  />
                )}
                {shopTab === 'insights' && <ShopkeeperInsightsView insights={shopInsights} />}
                {shopTab === 'khata' && (
                  <ShopkeeperKhataView
                    shopId={shopkeeperShopId}
                    vendors={vendors}
                    expenses={expenses}
                    products={shopProducts}
                    udhaar={shopUdhaar}
                    onReload={async () => {
                      await loadShopkeeperData(shopkeeperShopId);
                      await loadCustomerData(customer.id, selectedShopId);
                    }}
                  />
                )}
                {shopTab === 'customers' && <ShopkeeperCustomersView customers={shopCustomers} />}
              </>
            )
          )}
            </MotionTabStage>
          )}

          {role === 'CUSTOMER' && !loading && (
            <MarketplaceFooter
              selectedShop={selectedShop}
              onNavigateCustomer={(tab) => setCustomerTab(tab)}
              onSwitchToShopkeeper={() => void handleSwitchRole('SHOPKEEPER')}
              onOpenVoice={() => setVoiceOverlayOpen(true)}
            />
          )}
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        {activeNav.slice(0, 6).map((item) => {
          const Icon = item.icon;
          const current = role === 'CUSTOMER' ? customerTab === item.id : shopTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className="bottom-nav-btn"
              aria-current={current ? 'page' : undefined}
              onClick={() =>
                role === 'CUSTOMER'
                  ? setCustomerTab(item.id as CustomerTab)
                  : setShopTab(item.id as ShopkeeperTab)
              }
            >
              <Icon size={19} aria-hidden="true" />
              <span>{item.label}</span>
              {item.badge ? <span className="bottom-badge tabular">{item.badge}</span> : null}
            </button>
          );
        })}
      </nav>

      {customer && (
        <HomeVoiceOverlay
          open={voiceOverlayOpen}
          customer={customer}
          selectedShop={selectedShop}
          products={products}
          cart={cart}
          onClose={() => setVoiceOverlayOpen(false)}
          onSetCart={setCart}
          onOpenBasketDrawer={() => {
            setCustomerTab('home');
          }}
          onOrderPlaced={(ord) => {
            setToastMsg(`Voice order ${ord.order_number} sent to ${ord.shop_name}!`);
            void loadCustomerData(customer.id, selectedShopId);
            void loadShopkeeperData(shopkeeperShopId);
          }}
        />
      )}

      {receiptOrder && <ReceiptModal order={receiptOrder} onClose={() => setReceiptOrder(null)} />}
    </div>
    </MotionConfig>
  );
}
export default App;
