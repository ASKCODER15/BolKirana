export type UserRole = 'CUSTOMER' | 'SHOPKEEPER';
export type FulfillmentType = 'PICKUP' | 'DELIVERY';
export type OrderStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export interface Shop {
  id: string;
  name: string;
  owner_name: string;
  description: string;
  address: string;
  distance_text: string;
  prep_time_minutes: number;
  phone: string;
  rating: number;
  pickup_enabled: number;
  delivery_enabled: number;
  active: number;
}

export interface CustomerProfile {
  id: string;
  role: UserRole;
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
  aliases: string;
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

export interface CartItem {
  product: Product;
  quantity: number;
}

export interface OrderItem {
  id: number;
  order_id: string;
  product_id: string;
  product_name_snapshot: string;
  unit_snapshot: string;
  quantity: number;
  unit_price_paise_snapshot: number;
  line_total_paise: number;
}

export interface OrderStatusHistory {
  id: number;
  previous_status: string;
  new_status: string;
  changed_by: string;
  note: string;
  created_at: string;
}

export interface Order {
  id: string;
  order_number: string;
  shop_id: string;
  shop_name: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  delivery_address: string;
  status: OrderStatus;
  fulfillment_type: FulfillmentType;
  payment_method: string;
  payment_status: string;
  customer_note: string;
  source: string;
  subtotal_paise: number;
  total_paise: number;
  estimated_prep_minutes: number;
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  history: OrderStatusHistory[];
}

export interface RationPreview {
  plan: {
    id: string;
    customer_id: string;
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

export interface SpendingSummary {
  month: string;
  metricLabel: string;
  budgetLimitPaise: number;
  orderSpendingPaise: number;
  remainingPaise: number;
  previousMonthSpentPaise: number;
  completedOrders: Array<{
    id: string;
    order_number: string;
    shop_name: string;
    total_paise: number;
    source: string;
    created_at: string;
  }>;
}

export interface Vendor {
  id: string;
  shop_id: string;
  name: string;
  category: string;
  contact_name: string;
  phone: string;
  market_note: string;
}

export interface Expense {
  id: number;
  shop_id: string;
  vendor_id: string | null;
  vendor_name: string | null;
  type: 'VENDOR_PURCHASE' | 'OPERATIONAL_EXPENSE';
  category: string;
  description: string;
  amount_paise: number;
  notes: string;
  expense_date: string;
}

export interface ShopInsights {
  todayOrdersCount: number;
  statusCounts: Record<string, number>;
  todayGrossSalesPaise: number;
  monthlyGrossSalesPaise: number;
  paidCompletedSalesPaise: number;
  pendingVerificationSalesPaise: number;
  unpaidCompletedSalesPaise: number;
  refundedCompletedSalesPaise: number;
  unclassifiedCompletedSalesPaise: number;
  recordedOutflowPaise: number;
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
  totalCustomers: number;
  grossSalesDisclaimer: string;
}

export interface UdhaarEntry {
  id: number;
  shop_id: string;
  customer_id: string;
  customer_name: string;
  entry_type: 'CHARGE' | 'PAYMENT';
  amount_paise: number;
  related_order_id: string | null;
  note: string;
  created_at: string;
}

export interface ShopUdhaarData {
  totalOutstandingPaise: number;
  balances: Array<{
    customer_id: string;
    customer_name: string;
    total_charged_paise: number;
    total_paid_paise: number;
    balance_paise: number;
    last_entry_at: string;
  }>;
  entries: UdhaarEntry[];
}

export interface CustomerUdhaarData {
  totalBalancePaise: number;
  summary: Array<{
    shop_id: string;
    shop_name: string;
    total_charged_paise: number;
    total_paid_paise: number;
    balance_paise: number;
  }>;
  entries: UdhaarEntry[];
}

export interface ShopkeeperVoiceCommandProposal {
  kind:
    | 'STOCK_ADJUSTMENT'
    | 'PRICE_UPDATE'
    | 'CREATE_PRODUCT'
    | 'SHOP_PROFILE_UPDATE'
    | 'ORDER_STATUS'
    | 'REPORT'
    | 'READ_PENDING_ORDER'
    | 'UDHAAR_QUERY'
    | 'UNKNOWN';
  requiresConfirmation: boolean;
  confirmationPrompt: string;
  targetLabel: string;
  previousValue: string;
  proposedValue: string;
  expectedOutcome: string;
  spokenSummary: string;
  payload: Record<string, unknown>;
  engineLabel: string;
}
