import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { File, Paths } from 'expo-file-system';
import { summarizeCompletedRevenue } from '../../server/revenue';
import Constants from 'expo-constants';
import {
  apiFetch,
  formatFriendlyConnectionError,
  getDefaultApiBaseUrl,
  type UserRole,
  type Shop,
  type CustomerProfile,
  type Product,
  type Order,
  type RationPreview,
  type ShopInsights,
  type UdhaarBalance,
  type ShopCustomerSummary,
} from './api';
import {
  clearSavedServerUrl,
  loadSavedServerUrl,
  normalizeServerUrl,
  saveServerUrl,
} from './serverStorage';
import { APP_BACKEND_MODE, isMobileFirebaseReady, type BackendMode } from './firebaseClient';
import { logoutMobileAccount, subscribeMobileAuth, type MobileAuthProfile } from './firebaseAuth';
import {
  subscribeMobileStores,
  subscribeMobileProducts,
  subscribeMobileOrders,
  subscribeMobileNotifications,
  subscribeMobileUdhaar,
  markMobileNotificationRead,
  type MobileFirebaseOrder,
  type MobileNotification,
} from './firebaseService';

const extra = (Constants.expoConfig?.extra ?? {}) as {
  defaultRole?: UserRole;
  lockRole?: boolean;
  appVariant?: string;
  apiUrl?: string;
  suggestedLanUrl?: string;
};
export const APP_DEFAULT_ROLE: UserRole = extra.defaultRole === 'SHOPKEEPER' ? 'SHOPKEEPER' : 'CUSTOMER';
export const APP_ROLE_LOCKED: boolean = Boolean(extra.lockRole);
export const APP_SUGGESTED_LAN_URL: string =
  (extra.suggestedLanUrl && normalizeServerUrl(extra.suggestedLanUrl)) ||
  (extra.apiUrl && !extra.apiUrl.includes('10.0.2.2') ? normalizeServerUrl(extra.apiUrl) : '') ||
  '';

export interface CartEntry {
  product: Product;
  quantity: number;
}

interface BolKiranaContextValue {
  backendMode: BackendMode;
  firebaseReady: boolean;
  authReady: boolean;
  authUser: MobileAuthProfile | null;
  authRoleError: string;
  authProfileError: string;
  retryAuthProfile: () => void;
  setAuthUser: (u: MobileAuthProfile | null) => void;
  signOut: () => Promise<void>;
  apiUrl: string;
  suggestedLanUrl: string;
  setApiUrl: (url: string) => void;
  role: UserRole;
  switchRole: (next: UserRole) => Promise<void>;
  loading: boolean;
  error: string;
  errorDetails: string;
  customer: CustomerProfile | null;
  shops: Shop[];
  firebaseStores: Array<Shop & { owner_id: string; upi_id: string }>;
  selectedShopId: string;
  shopkeeperShopId: string;
  selectShop: (id: string) => Promise<void>;
  products: Product[];
  shopProducts: Product[];
  cart: CartEntry[];
  updateCart: (prod: Product, delta: number) => void;
  removeFromCart: (productId: string) => void;
  setCartItems: (items: CartEntry[]) => void;
  customerOrders: Order[];
  shopOrders: Order[];
  firebaseOrders: MobileFirebaseOrder[];
  notifications: MobileNotification[];
  unreadNotifications: number;
  markNotificationRead: (notifId: string) => Promise<void>;
  shopInsights: ShopInsights | null;
  shopCustomers: ShopCustomerSummary[];
  udhaarBalances: UdhaarBalance[];
  customerUdhaarPaise: number;
  budgetRemainingPaise: number;
  budgetLimitPaise: number;
  rationPreview: RationPreview | null;
  rationTotalPaise: number;
  rationNextDate: string;
  refreshAll: (overrideUrl?: string) => Promise<void>;
}

const BolKiranaContext = createContext<BolKiranaContextValue | null>(null);

export function BolKiranaProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(!isMobileFirebaseReady);
  const [authUser, setAuthUser] = useState<MobileAuthProfile | null>(null);
  const [authRoleError, setAuthRoleError] = useState('');
  const [authProfileError, setAuthProfileError] = useState('');
  const [authProfileRetry, setAuthProfileRetry] = useState<() => void>(() => () => {});
  const [apiUrl, setApiUrlState] = useState(() => {
    if (APP_BACKEND_MODE === 'firebase') return '';
    return loadSavedServerUrl() || (extra.apiUrl ? normalizeServerUrl(extra.apiUrl) : '') || getDefaultApiBaseUrl();
  });
  const [role, setRole] = useState<UserRole>(APP_DEFAULT_ROLE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorDetails, setErrorDetails] = useState('');

  useEffect(() => {
    if (APP_BACKEND_MODE === 'firebase') {
      clearSavedServerUrl();
    }
  }, []);

  useEffect(() => {
    if (!isMobileFirebaseReady) {
      setAuthReady(true);
      return;
    }
    return subscribeMobileAuth(APP_DEFAULT_ROLE, ({ ready, user, roleError, profileError, retryProfile }) => {
      setAuthReady(ready);
      setAuthUser(user);
      setAuthRoleError(roleError);
      setAuthProfileError(profileError || '');
      setAuthProfileRetry(() => retryProfile || (() => {}));
      if (user) {
        setCustomer({
          id: user.uid,
          display_name: user.displayName,
          phone: user.phone,
          preferred_language: user.preferredLanguage,
          preferred_shop_id: user.storeId || '',
          delivery_address: user.deliveryAddress,
        });
        if (user.storeId) setShopkeeperShopId(user.storeId);
      }
    });
  }, []);

  const signOut = useCallback(async () => {
    if (isMobileFirebaseReady) {
      await logoutMobileAccount();
      setAuthUser(null);
      setCart([]);
    }
  }, []);

  const setApiUrl = useCallback((nextUrl: string) => {
    const clean = normalizeServerUrl(nextUrl);
    if (!clean) return;
    saveServerUrl(clean);
    setApiUrlState(clean);
  }, []);

  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [firebaseStores, setFirebaseStores] = useState<Array<Shop & { owner_id: string; upi_id: string }>>([]);
  const [selectedShopId, setSelectedShopId] = useState('store_sharma');
  const [shopkeeperShopId, setShopkeeperShopId] = useState('store_sharma');
  const [products, setProducts] = useState<Product[]>([]);
  const [shopProducts, setShopProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartEntry[]>([]);
  const cartHydratedKeyRef = useRef('');
  const skipCartPersistRef = useRef(false);
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [shopOrders, setShopOrders] = useState<Order[]>([]);
  const [firebaseOrders, setFirebaseOrders] = useState<MobileFirebaseOrder[]>([]);
  const [notifications, setNotifications] = useState<MobileNotification[]>([]);
  const [shopInsights, setShopInsights] = useState<ShopInsights | null>(null);
  const [shopCustomers, setShopCustomers] = useState<ShopCustomerSummary[]>([]);
  const [udhaarBalances, setUdhaarBalances] = useState<UdhaarBalance[]>([]);
  const [customerUdhaarPaise, setCustomerUdhaarPaise] = useState(0);
  const [budgetRemainingPaise, setBudgetRemainingPaise] = useState(0);
  const [budgetLimitPaise, setBudgetLimitPaise] = useState(600000);
  const [rationPreview, setRationPreview] = useState<RationPreview | null>(null);

  // Firebase Stage 3–6 real-time subscriptions (isolated from Express mode)
  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser) return;
    setLoading(true);
    setError('');
    setErrorDetails('');

    const uStores = subscribeMobileStores((list) => {
      setFirebaseStores(list);
      setShops(list);
      if (list.length > 0) {
        setSelectedShopId((cur) => (list.some((s) => s.id === cur) ? cur : list[0].id));
      }
      setLoading(false);
    });

    const uOrders = subscribeMobileOrders(authUser, (ords) => {
      setFirebaseOrders(ords);
      if (authUser.role === 'SHOPKEEPER') {
        setShopOrders(ords);
      } else {
        setCustomerOrders(ords);
        const spentPaise = ords
          .filter((o) => !['CANCELLED', 'REJECTED'].includes(o.status))
          .reduce((s, o) => s + o.total_paise, 0);
        setBudgetRemainingPaise(Math.max(0, 600000 - spentPaise));
      }
    });

    const uNotifs = subscribeMobileNotifications(authUser.uid, setNotifications);

    const uUdhaar = subscribeMobileUdhaar(authUser, (bals, custTot) => {
      setUdhaarBalances(bals);
      setCustomerUdhaarPaise(custTot);
    });

    return () => {
      uStores();
      uOrders();
      uNotifs();
      uUdhaar();
    };
  }, [authUser]);

  // Firebase real-time products for selected customer shop & shopkeeper's owned store
  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser || !selectedShopId) return;
    return subscribeMobileProducts(selectedShopId, setProducts);
  }, [authUser, selectedShopId]);

  // Keep only product IDs and quantities on device so a checkout whose server
  // response was interrupted can be safely retried after an app restart.
  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser || authUser.role !== 'CUSTOMER' || !selectedShopId || products.length === 0) return;
    const ownerKey = `${authUser.uid}:${selectedShopId}`;
    if (cartHydratedKeyRef.current === ownerKey) return;
    const file = new File(Paths.document, 'bolkirana-customer-cart.json');
    try {
      if (file.exists) {
        const saved = JSON.parse(file.textSync()) as { ownerKey?: string; items?: Array<{ productId: string; quantity: number }> };
        if (saved.ownerKey === ownerKey && Array.isArray(saved.items)) {
          const restored = saved.items.flatMap((entry) => {
            const product = products.find((item) => item.id === entry.productId);
            return product && Number.isFinite(entry.quantity) && entry.quantity > 0
              ? [{ product, quantity: Math.min(entry.quantity, product.available_quantity) }]
              : [];
          }).filter((entry) => entry.quantity > 0);
          if (restored.length > 0) skipCartPersistRef.current = true;
          setCart(restored);
        }
      }
    } catch {
      // An unreadable local cart is ignored; Firebase remains the source of truth.
    }
    cartHydratedKeyRef.current = ownerKey;
  }, [authUser, selectedShopId, products]);

  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser || authUser.role !== 'CUSTOMER' || !selectedShopId) return;
    const ownerKey = `${authUser.uid}:${selectedShopId}`;
    if (cartHydratedKeyRef.current !== ownerKey) return;
    if (skipCartPersistRef.current) { skipCartPersistRef.current = false; return; }
    const file = new File(Paths.document, 'bolkirana-customer-cart.json');
    try {
      if (!cart.length) {
        if (file.exists) file.delete();
        return;
      }
      if (!file.exists) file.create({ intermediates: true, overwrite: true });
      file.write(JSON.stringify({ ownerKey, items: cart.map(({ product, quantity }) => ({ productId: product.id, quantity })) }));
    } catch {
      // Local persistence is best effort; checkout remains server-idempotent in this session.
    }
  }, [cart, authUser, selectedShopId]);

  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser || authUser.role !== 'SHOPKEEPER') return;
    const targetStoreId = authUser.storeId || shopkeeperShopId;
    if (!targetStoreId) return;
    return subscribeMobileProducts(targetStoreId, setShopProducts);
  }, [authUser, shopkeeperShopId]);

  // Compute live shopInsights & shopCustomers from Firestore orders + products
  useEffect(() => {
    if (!isMobileFirebaseReady || !authUser || authUser.role !== 'SHOPKEEPER') return;
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const monthPrefix = todayPrefix.slice(0, 7);
    const statusCounts: Record<string, number> = {};
    const topMap = new Map<string, { name: string; unit: string; unitsSold: number; revenuePaise: number }>();
    const custMap = new Map<string, ShopCustomerSummary>();
    let todayGrossSalesPaise = 0;
    let todayOrdersCount = 0;
    const revenue = summarizeCompletedRevenue(firebaseOrders, monthPrefix);

    for (const o of firebaseOrders) {
      statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
      if (o.created_at.startsWith(todayPrefix)) todayOrdersCount += 1;
      if (o.status === 'COMPLETED') {
        if (o.created_at.startsWith(todayPrefix)) todayGrossSalesPaise += o.total_paise;
        for (const it of o.items) {
          const cur = topMap.get(it.product_name_snapshot) ?? {
            name: it.product_name_snapshot,
            unit: it.unit_snapshot,
            unitsSold: 0,
            revenuePaise: 0,
          };
          cur.unitsSold = Number((cur.unitsSold + it.quantity).toFixed(2));
          cur.revenuePaise += it.line_total_paise;
          topMap.set(it.product_name_snapshot, cur);
        }
      }
      const cid = o.customer_id || o.customer_name;
      const cc = custMap.get(cid) ?? {
        customer_id: cid,
        customer_name: o.customer_name,
        customer_phone: o.customer_phone || '',
        order_count: 0,
        completed_total_paise: 0,
        last_order_at: o.created_at,
      };
      cc.order_count += 1;
      if (o.created_at > cc.last_order_at) cc.last_order_at = o.created_at;
      if (o.status === 'COMPLETED') {
        cc.completed_total_paise += o.total_paise;
      }
      custMap.set(cid, cc);
    }

    const lowStockProducts = shopProducts
      .filter((p) => p.is_low_stock)
      .map((p) => ({
        id: p.id,
        name: p.name,
        localName: p.local_name,
        available: p.available_quantity,
        unit: p.unit,
        threshold: p.low_stock_threshold,
      }));

    setShopInsights({
      todayGrossSalesPaise,
      todayOrdersCount,
      monthlyGrossSalesPaise: revenue.gross,
      paidCompletedSalesPaise: revenue.verifiedPaid,
      pendingVerificationSalesPaise: revenue.pendingVerification,
      unpaidCompletedSalesPaise: revenue.unpaid,
      refundedCompletedSalesPaise: revenue.refunded,
      unclassifiedCompletedSalesPaise: revenue.unclassified,
      recordedOutflowPaise: 0,
      grossSalesDisclaimer:
        'Gross sales count completed order value before refunds. Verified paid totals include only shopkeeper-confirmed payments; gross sales are not profit.',
      statusCounts,
      topProducts: Array.from(topMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
      lowStockProducts,
    });
    setShopCustomers(Array.from(custMap.values()).sort((a, b) => b.completed_total_paise - a.completed_total_paise));
  }, [authUser, firebaseOrders, shopProducts]);

  const refreshAll = useCallback(
    async (overrideUrl?: string) => {
      if (APP_BACKEND_MODE === 'firebase') {
        if (!isMobileFirebaseReady) {
          setError('Firebase client configuration is missing in this build.');
          setErrorDetails('Expected EXPO_PUBLIC_FIREBASE_* config for bolkirana-market-2026.');
        }
        setLoading(false);
        return;
      }
      const targetUrl = (overrideUrl ? normalizeServerUrl(overrideUrl) : '') || apiUrl;
      setLoading(true);
      setError('');
      setErrorDetails('');
      try {
        const [sessRes, shopRes] = await Promise.all([
          apiFetch<{ session: { shopId: string; customerId: string }; customer: CustomerProfile }>(
            targetUrl,
            '/api/demo/session'
          ),
          apiFetch<{ shops: Shop[] }>(targetUrl, '/api/shops'),
        ]);

        const activeShopkeeperId = sessRes.session?.shopId || 'store_sharma';
        const activeCustId = sessRes.session?.customerId || 'cust_ananya';
        setCustomer(sessRes.customer);
        setShops(shopRes.shops);
        setShopkeeperShopId(activeShopkeeperId);

        const [prodRes, shopProdRes, cOrdRes, sOrdRes, insRes, sUdhRes, sCustRes, cUdhRes, spendRes, ratRes] =
          await Promise.all([
            apiFetch<{ products: Product[] }>(targetUrl, `/api/shops/${selectedShopId}/products`, { role: 'CUSTOMER' }),
            apiFetch<{ products: Product[] }>(targetUrl, `/api/shops/${activeShopkeeperId}/products`, { role: 'SHOPKEEPER' }),
            apiFetch<{ orders: Order[] }>(targetUrl, `/api/customers/${activeCustId}/orders`, { role: 'CUSTOMER' }),
            apiFetch<{ orders: Order[] }>(targetUrl, `/api/shops/${activeShopkeeperId}/orders`, { role: 'SHOPKEEPER' }),
            apiFetch<ShopInsights>(targetUrl, `/api/shops/${activeShopkeeperId}/insights`, { role: 'SHOPKEEPER' }),
            apiFetch<{ balances: UdhaarBalance[] }>(targetUrl, `/api/shops/${activeShopkeeperId}/udhaar`, { role: 'SHOPKEEPER' }),
            apiFetch<{ customers: ShopCustomerSummary[] }>(targetUrl, `/api/shops/${activeShopkeeperId}/customers`, { role: 'SHOPKEEPER' }),
            apiFetch<{ totalBalancePaise: number }>(targetUrl, `/api/customers/${activeCustId}/udhaar`, { role: 'CUSTOMER' }),
            apiFetch<{ remainingPaise: number; budgetLimitPaise: number }>(targetUrl, `/api/customers/${activeCustId}/spending`, { role: 'CUSTOMER' }),
            apiFetch<RationPreview>(targetUrl, `/api/customers/${activeCustId}/ration-plan/preview`, { role: 'CUSTOMER' }),
          ]);

        setProducts(prodRes.products);
        setShopProducts(shopProdRes.products);
        setCustomerOrders(cOrdRes.orders);
        setShopOrders(sOrdRes.orders);
        setShopInsights(insRes);
        setUdhaarBalances(sUdhRes.balances);
        setShopCustomers(sCustRes.customers);
        setCustomerUdhaarPaise(cUdhRes.totalBalancePaise);
        setBudgetRemainingPaise(spendRes.remainingPaise);
        setBudgetLimitPaise(spendRes.budgetLimitPaise);
        setRationPreview(ratRes);
      } catch (e) {
        const friendly = formatFriendlyConnectionError(e, targetUrl);
        setError(friendly.summary);
        setErrorDetails(friendly.details);
      } finally {
        setLoading(false);
      }
    },
    [apiUrl, selectedShopId]
  );

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const switchRole = useCallback(
    async (next: UserRole) => {
      if (APP_ROLE_LOCKED) return;
      setRole(next);
      try {
        await apiFetch(apiUrl, '/api/demo/switch-role', {
          method: 'POST',
          body: JSON.stringify({ role: next }),
        });
        await refreshAll();
      } catch {
        // offline fallback
      }
    },
    [apiUrl, refreshAll]
  );

  const selectShop = useCallback(
    async (id: string) => {
      setSelectedShopId(id);
      setCart([]);
      if (APP_BACKEND_MODE === 'firebase') return;
      try {
        const res = await apiFetch<{ products: Product[] }>(apiUrl, `/api/shops/${id}/products`, { role: 'CUSTOMER' });
        setProducts(res.products);
      } catch (e) {
        const friendly = formatFriendlyConnectionError(e, apiUrl);
        setError(friendly.summary);
        setErrorDetails(friendly.details);
      }
    },
    [apiUrl]
  );

  const updateCart = useCallback((prod: Product, delta: number) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === prod.id);
      if (idx === -1) {
        return delta > 0 ? [...prev, { product: prod, quantity: Math.min(delta, prod.available_quantity) }] : prev;
      }
      const nextQty = Number((prev[idx].quantity + delta).toFixed(2));
      if (nextQty <= 0) return prev.filter((_, i) => i !== idx);
      const copy = [...prev];
      copy[idx] = { product: prod, quantity: Math.min(nextQty, prod.available_quantity) };
      return copy;
    });
  }, []);

  const removeFromCart = useCallback((productId: string) => {
    setCart((prev) => prev.filter((c) => c.product.id !== productId));
  }, []);

  return (
    <BolKiranaContext.Provider
      value={{
        backendMode: APP_BACKEND_MODE,
        firebaseReady: isMobileFirebaseReady,
        authReady,
        authUser,
        authRoleError,
      authProfileError,
      retryAuthProfile: authProfileRetry,
        setAuthUser,
        signOut,
        apiUrl,
        suggestedLanUrl: APP_SUGGESTED_LAN_URL,
        setApiUrl,
        role,
        switchRole,
        loading,
        error,
        errorDetails,
        customer,
        shops,
        firebaseStores,
        selectedShopId,
        shopkeeperShopId,
        selectShop,
        products,
        shopProducts,
        cart,
        updateCart,
        removeFromCart,
        setCartItems: setCart,
        customerOrders,
        shopOrders,
        firebaseOrders,
        notifications,
        unreadNotifications: notifications.filter((n) => !n.read).length,
        markNotificationRead: markMobileNotificationRead,
        shopInsights,
        shopCustomers,
        udhaarBalances,
        customerUdhaarPaise,
        budgetRemainingPaise,
        budgetLimitPaise,
        rationPreview,
        rationTotalPaise: rationPreview?.estimatedTotalPaise ?? 0,
        rationNextDate: rationPreview?.plan?.next_run_label ?? '5 Dec 2026',
        refreshAll,
      }}
    >
      {children}
    </BolKiranaContext.Provider>
  );
}

export function useBolKirana() {
  const ctx = useContext(BolKiranaContext);
  if (!ctx) throw new Error('useBolKirana must be used inside BolKiranaProvider');
  return ctx;
}
