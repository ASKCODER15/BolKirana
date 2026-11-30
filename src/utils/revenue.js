const UNPAID_STATUSES = new Set([
    'UNPAID',
    'PAY AT PICKUP (DEMO)',
    'CASH ON DELIVERY (DEMO)',
    'UDHAAR / KHATA (DEMO)',
]);
export function revenueBucketForPaymentStatus(status) {
    const normalized = typeof status === 'string' ? status.trim().toUpperCase() : '';
    if (normalized === 'VERIFIED_PAID')
        return 'verifiedPaid';
    if (normalized === 'PENDING_VERIFICATION')
        return 'pendingVerification';
    if (normalized === 'REFUNDED' || normalized === 'REVERSED')
        return 'refunded';
    if (UNPAID_STATUSES.has(normalized))
        return 'unpaid';
    return 'unclassified';
}
export function addRevenueBucket(totals, paymentStatus, amountPaise) {
    totals[revenueBucketForPaymentStatus(paymentStatus)] += amountPaise;
}
