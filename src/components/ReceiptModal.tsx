import { useEffect } from 'react';
import { X, Printer, Store } from 'lucide-react';
import { formatPaise, formatLocalTime } from '../api';
import { ParchiSerratedEdge } from './IndianPrimitives';
import type { Order } from '../types';

interface ReceiptModalProps {
  order: Order;
  onClose: () => void;
}

export function ReceiptModal({ order, onClose }: ReceiptModalProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="receipt-heading">
      <div className="receipt-parchi-wrap">
        <ParchiSerratedEdge />
        <div className="receipt-parchi">
          <div className="order-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Store size={20} aria-hidden="true" color="var(--color-shop)" />
              <div>
                <h2 id="receipt-heading" style={{ fontSize: '1.22rem' }}>
                  Kirana Parchi
                </h2>
                <span className="section-sub hindi">डिजिटल रसीद — {order.order_number}</span>
              </div>
            </div>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={onClose}
              aria-label="Close receipt"
            >
              <X size={15} aria-hidden="true" />
              Close
            </button>
          </div>

          <div>
            <div style={{ fontWeight: 700, fontSize: '1.02rem' }}>{order.shop_name}</div>
            <div className="section-sub">{formatLocalTime(order.created_at)}</div>
            <div className="section-sub">
              Buyer: {order.customer_name} ({order.fulfillment_type === 'DELIVERY' ? 'Home Delivery' : 'Self Pickup'})
            </div>
            {order.fulfillment_type === 'DELIVERY' && order.delivery_address && (
              <div className="section-sub">Address: {order.delivery_address}</div>
            )}
          </div>

          <hr className="parchi-divider" />

          <ul className="order-items-list" style={{ border: 'none', padding: 0 }}>
            {order.items.map((item) => (
              <li key={item.id}>
                <span>
                  {item.product_name_snapshot}{' '}
                  <span className="section-sub">
                    ({item.quantity} {item.unit_snapshot} × {formatPaise(item.unit_price_paise_snapshot)})
                  </span>
                </span>
                <strong className="tabular">{formatPaise(item.line_total_paise)}</strong>
              </li>
            ))}
          </ul>

          <hr className="parchi-divider" />

          <div className="order-head">
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>Total payable</div>
              <span className="section-sub">{order.items.length} item(s)</span>
            </div>
            <strong className="tabular" style={{ fontSize: '1.4rem', fontFamily: 'var(--font-display)' }}>
              {formatPaise(order.total_paise)}
            </strong>
          </div>

          <div className="notice-banner" style={{ fontSize: '0.8rem' }}>
            <strong>{order.payment_status}</strong> — Prototype demo marker. No live payment gateway was charged.
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
            <button type="button" className="btn-secondary" onClick={() => window.print()}>
              <Printer size={16} aria-hidden="true" />
              Print parchi
            </button>
          </div>
        </div>
        <ParchiSerratedEdge flip />
      </div>
    </div>
  );
}
