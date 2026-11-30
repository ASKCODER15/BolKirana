export type RevenuePaymentBucket = 'verifiedPaid' | 'pendingVerification' | 'unpaid' | 'refunded' | 'unclassified';

export interface CompletedRevenueSummary extends Record<RevenuePaymentBucket, number> {
  gross: number;
}

const UNPAID_STATUSES = new Set([
  'UNPAID',
  'PAY AT PICKUP (DEMO)',
  'CASH ON DELIVERY (DEMO)',
  'UDHAAR / KHATA (DEMO)',
]);

export function revenueBucketForPaymentStatus(status: unknown): RevenuePaymentBucket {
  const normalized = typeof status === 'string' ? status.trim().toUpperCase() : '';
  if (normalized === 'VERIFIED_PAID') return 'verifiedPaid';
  if (normalized === 'PENDING_VERIFICATION') return 'pendingVerification';
  if (normalized === 'REFUNDED' || normalized === 'REVERSED') return 'refunded';
  if (UNPAID_STATUSES.has(normalized)) return 'unpaid';
  return 'unclassified';
}

export function addRevenueBucket<T extends Record<RevenuePaymentBucket, number>>(
  totals: T,
  paymentStatus: unknown,
  amountPaise: number,
): void {
  totals[revenueBucketForPaymentStatus(paymentStatus)] += amountPaise;
}

export function summarizeCompletedRevenue(
  orders: readonly {
    status: unknown;
    createdAt?: string;
    created_at?: string;
    totalPaise?: number;
    total_paise?: number;
    paymentStatus?: unknown;
    payment_status?: unknown;
  }[],
  monthPrefix: string,
): CompletedRevenueSummary {
  const result: CompletedRevenueSummary = {
    gross: 0, verifiedPaid: 0, pendingVerification: 0, unpaid: 0, refunded: 0, unclassified: 0,
  };
  for (const order of orders) {
    const createdAt = order.createdAt ?? order.created_at ?? '';
    if (order.status !== 'COMPLETED' || !createdAt.startsWith(monthPrefix)) continue;
    const amount = Number(order.totalPaise ?? order.total_paise) || 0;
    result.gross += amount;
    addRevenueBucket(result, order.paymentStatus ?? order.payment_status, amount);
  }
  return result;
}
