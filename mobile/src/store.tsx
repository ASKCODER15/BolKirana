import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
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
import { loadSavedServerUrl, normalizeServerUrl, saveServerUrl } from './serverStorage';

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
  const [apiUrl, setApiUrlState] = useState(
    () => loadSavedServerUrl() || (extra.apiUrl ? normalizeServerUrl(extra.apiUrl) : '') || getDefaultApiBaseUrl()
  );
  const [role, setRole] = useState<UserRole>(APP_DEFAULT_ROLE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorDetails, setErrorDetails] = useState('');

  const setApiUrl = useCallback((nextUrl: string) => {
    const clean = normalizeServerUrl(nextUrl);
    if (!clean) return;
    saveServerUrl(clean);
    setApiUrlState(clean);
  }, []);

  const [customer, setCustomer] = useState<CustomerProfile | null>(null);
  const [shops, setShops] = useState<Shop[]>([]);
  const [selectedShopId, setSelectedShopId] = useState('store_sharma');
  const [shopkeeperShopId, setShopkeeperShopId] = useState('store_sharma');
  const [products, setProducts] = useState<Product[]>([]);
  const [shopProducts, setShopProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [shopOrders, setShopOrders] = useState<Order[]>([]);
  const [shopInsights, setShopInsights] = useState<ShopInsights | null>(null);
  const [shopCustomers, setShopCustomers] = useState<ShopCustomerSummary[]>([]);
  const [udhaarBalances, setUdhaarBalances] = useState<UdhaarBalance[]>([]);
  const [customerUdhaarPaise, setCustomerUdhaarPaise] = useState(0);
  const [budgetRemainingPaise, setBudgetRemainingPaise] = useState(0);
  const [budgetLimitPaise, setBudgetLimitPaise] = useState(600000);
  const [rationPreview, setRationPreview] = useState<RationPreview | null>(null);

  const refreshAll = useCallback(
    async (overrideUrl?: string) => {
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
