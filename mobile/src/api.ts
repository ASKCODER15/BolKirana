import { Platform } from 'react-native';

export type UserRole = 'CUSTOMER' | 'SHOPKEEPER';
export type FulfillmentType = 'PICKUP' | 'DELIVERY';

export interface Shop {
  id: string;
  name: string;
  owner_name: string;
  description?: string;
  address: string;
  phone?: string;
  distance_text: string;
  prep_time_minutes: number;
  pickup_enabled?: number;
  delivery_enabled: number;
}

export interface CustomerProfile {
  id: string;
  display_name: string;
  phone: string;
  preferred_language: string;
  preferred_shop_id: string;
  delivery_address: string;
}

export interface Product {
  id: string;
  shop_id: string;
  name: string;
  local_name: string;
  aliases?: string;
  category: string;
  unit: string;
  price_paise: number;
  stock_quantity: number;
  reserved_quantity: number;
  available_quantity: number;
  low_stock_threshold: number;
  is_available: number;
  is_low_stock?: boolean;
}

export interface Order {
  id: string;
  order_number: string;
  shop_id: string;
  shop_name: string;
  customer_name: string;
  customer_phone?: string;
  delivery_address?: string;
  status: string;
  fulfillment_type: FulfillmentType;
  payment_method?: string;
  payment_status: string;
  customer_note?: string;
  source: string;
  subtotal_paise?: number;
  total_paise: number;
  estimated_prep_minutes?: number;
  created_at: string;
  items: Array<{
    id: number;
    product_id?: string;
    product_name_snapshot: string;
    unit_snapshot: string;
    quantity: number;
    unit_price_paise_snapshot?: number;
    line_total_paise: number;
  }>;
}

export interface RationPreview {
  plan: {
    id: string;
    shop_id: string;
    schedule_day: number;
    fulfillment_type: FulfillmentType;
    is_paused: number;
    requires_approval: number;
    next_run_label: string;
  };
  items: Array<{
    id: number;
    productId: string;
    productName: string;
    localName: string;
    unit: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
    isIncluded: boolean;
    isAvailable: boolean;
  }>;
  estimatedTotalPaise: number;
}

export interface ShopInsights {
  todayOrdersCount: number;
  statusCounts: Record<string, number>;
  todayGrossSalesPaise: number;
  monthlyGrossSalesPaise: number;
  paidCompletedSalesPaise?: number;
  pendingVerificationSalesPaise?: number;
  unpaidCompletedSalesPaise?: number;
  refundedCompletedSalesPaise?: number;
  unclassifiedCompletedSalesPaise?: number;
  recordedOutflowPaise: number;
  totalCustomers?: number;
  lowStockProducts: Array<{
    id: string;
    name: string;
    localName: string;
    available: number;
    unit: string;
    threshold: number;
  }>;
  topProducts: Array<{
    name: string;
    unit: string;
    unitsSold: number;
    revenuePaise: number;
  }>;
  grossSalesDisclaimer: string;
}

export interface UdhaarBalance {
  customer_id: string;
  customer_name: string;
  balance_paise: number;
  total_charged_paise: number;
  total_paid_paise: number;
}

export interface ShopCustomerSummary {
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  order_count: number;
  completed_total_paise: number;
  last_order_at: string;
}

export interface HealthCheckResponse {
  status: string;
  app: string;
  version: string;
  database: string;
  shopsSeeded: number;
  aiProvider: string;
  timestamp?: string;
}

export type ConnectionTestResult =
  | {
      ok: true;
      url: string;
      latencyMs: number;
      health: HealthCheckResponse;
    }
  | {
      ok: false;
      url: string;
      friendlyMessage: string;
      technicalDetails: string;
    };

export function getDefaultApiBaseUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  return Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
}

/**
 * Translates low-level OkHttp/Java network exceptions into actionable user guidance
 * while preserving the exact technical details for diagnostics.
 */
export function formatFriendlyConnectionError(
  err: unknown,
  url: string
): { summary: string; details: string } {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown network error');
  const lower = raw.toLowerCase();

  if (lower.includes('cleartext')) {
    return {
      summary: `Android blocked an insecure HTTP connection to ${url}. Install the BolKirana v1.0.1 LAN-test APK or switch to an HTTPS server URL in Server Settings.`,
      details: `${raw} [target=${url}]`,
    };
  }

  if (url.includes('10.0.2.2')) {
    return {
      summary: `Cannot reach ${url}. Note: 10.0.2.2 only works on the Android Emulator. On a physical phone over Wi-Fi, enter your PC's Wi-Fi IP (e.g. http://192.168.x.x:3000) or an HTTPS backend URL in Server Settings.`,
      details: `${raw} [target=${url}]`,
    };
  }

  if (lower.includes('abort') || lower.includes('timed out') || lower.includes('timeout')) {
    return {
      summary: `Timed out waiting for BolKirana server at ${url}. Confirm your phone and computer are on the same Wi-Fi, Docker is running on port 3000, and Windows Firewall allows TCP 3000 on Private Wi-Fi.`,
      details: `${raw} [target=${url}]`,
    };
  }

  return {
    summary: `Phone cannot reach the BolKirana server at ${url}. Verify both devices share the same Wi-Fi, the server is running on port 3000, and Firewall allows Private TCP 3000.`,
    details: `${raw} [target=${url}]`,
  };
}

export function formatPaise(paise: number): string {
  const inr = Math.round(paise) / 100;
  return Number.isInteger(inr) ? `₹${inr.toLocaleString('en-IN')}` : `₹${inr.toFixed(2)}`;
}

export async function apiFetch<T>(
  baseUrl: string,
  path: string,
  options: RequestInit & { role?: UserRole; timeoutMs?: number } = {}
): Promise<T> {
  const { role, headers, timeoutMs = 10000, ...rest } = options;
  const cleanBase = baseUrl.replace(/\/$/, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${cleanBase}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(role ? { 'x-demo-role': role } : {}),
        ...(headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function testBackendConnection(baseUrl: string): Promise<ConnectionTestResult> {
  const cleanBase = baseUrl.replace(/\/$/, '');
  const started = Date.now();
  try {
    const health = await apiFetch<HealthCheckResponse>(cleanBase, '/api/health', { timeoutMs: 8000 });
    const latencyMs = Math.max(1, Date.now() - started);
    if (health?.status !== 'ok') {
      return {
        ok: false,
        url: cleanBase,
        friendlyMessage: `Server at ${cleanBase} responded unexpectedly. Check that it is a BolKirana backend.`,
        technicalDetails: JSON.stringify(health),
      };
    }
    return { ok: true, url: cleanBase, latencyMs, health };
  } catch (err) {
    const friendly = formatFriendlyConnectionError(err, cleanBase);
    return {
      ok: false,
      url: cleanBase,
      friendlyMessage: friendly.summary,
      technicalDetails: friendly.details,
    };
  }
}
