import { useEffect } from 'react';
import {
  Wheat,
  Milk,
  Flame,
  Droplets,
  Coffee,
  Cookie,
  Sparkles,
  Package,
  X,
} from 'lucide-react';

/**
 * Subtle architectural Indian Jharokha doorway crown hairline.
 * Used selectively for the featured local store hero only.
 */
export function JharokhaArchCrown() {
  return (
    <svg
      className="jharokha-crown"
      viewBox="0 0 800 24"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d="M0 22 L280 22 C330 22 365 5 400 3 C435 5 470 22 520 22 L800 22"
        fill="none"
        stroke="var(--color-customer)"
        strokeOpacity="0.45"
        strokeWidth="1.6"
      />
      <circle cx="400" cy="11" r="2.2" fill="var(--color-customer)" fillOpacity="0.55" />
    </svg>
  );
}

/**
 * Animated acoustic waveform shown strictly during voice ordering.
 */
export function VoiceWaveform({ listening }: { listening: boolean }) {
  const heights = [10, 18, 26, 20, 30, 22, 26, 16, 10];
  return (
    <div className="voice-waveform" data-listening={listening} aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className="wave-bar"
          style={{
            height: `${h}px`,
            animationDelay: `${i * 75}ms`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Serrated zig-zag paper edge for the modernised Kirana Parchi receipt.
 */
export function ParchiSerratedEdge({ flip = false }: { flip?: boolean }) {
  const teeth = 24;
  const step = 480 / teeth;
  const points: string[] = [];
  if (!flip) {
    points.push('0,12');
    for (let i = 0; i < teeth; i += 1) {
      points.push(`${i * step + step / 2},1`);
      points.push(`${(i + 1) * step},12`);
    }
    points.push('480,12', '0,12');
  } else {
    points.push('0,0');
    for (let i = 0; i < teeth; i += 1) {
      points.push(`${i * step + step / 2},11`);
      points.push(`${(i + 1) * step},0`);
    }
    points.push('480,0', '0,0');
  }
  return (
    <svg
      className="parchi-edge"
      viewBox="0 0 480 12"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polygon points={points.join(' ')} fill="var(--color-paper)" />
    </svg>
  );
}

/**
 * Spice-market category tint & Lucide icon for Indian grocery packaging cards.
 */
export function getCategoryVisual(category: string): { bg: string; icon: typeof Package } {
  const c = category.toLowerCase();
  if (c.includes('grain') || c.includes('flour') || c.includes('breakfast')) {
    return { bg: 'var(--cat-grains)', icon: Wheat };
  }
  if (c.includes('dairy')) return { bg: 'var(--cat-dairy)', icon: Milk };
  if (c.includes('spice')) return { bg: 'var(--cat-spices)', icon: Flame };
  if (c.includes('oil')) return { bg: 'var(--cat-oil)', icon: Droplets };
  if (c.includes('beverage') || c.includes('tea')) return { bg: 'var(--cat-beverages)', icon: Coffee };
  if (c.includes('snack') || c.includes('instant')) return { bg: 'var(--cat-snacks)', icon: Cookie };
  if (c.includes('household')) return { bg: 'var(--cat-household)', icon: Sparkles };
  return { bg: 'var(--cat-pulses)', icon: Package };
}

/**
 * Tremor-inspired horizontal bar list for clean, legible Indian commerce metrics.
 */
export function TremorBarList({
  items,
  tone = 'shop',
}: {
  items: Array<{ label: string; sublabel?: string; value: number; valueText: string }>;
  tone?: 'shop' | 'customer' | 'warning' | 'danger';
}) {
  const maxVal = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="tremor-bar-list">
      {items.map((item) => {
        const pct = Math.max(4, Math.round((item.value / maxVal) * 100));
        return (
          <div key={item.label} className="tremor-bar-item">
            <div className="tremor-bar-head">
              <span>
                <strong>{item.label}</strong>
                {item.sublabel && <span className="section-sub"> — {item.sublabel}</span>}
              </span>
              <strong className="tabular">{item.valueText}</strong>
            </div>
            <div className="tremor-track">
              <div className="tremor-fill" data-tone={tone} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Accessible shadcn-inspired Confirmation Dialog (Escape key closes).
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="dialog-panel">
        <div className="order-head">
          <h3 id="confirm-title" style={{ fontSize: '1.18rem' }}>
            {title}
          </h3>
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={onCancel}
            aria-label="Close dialog"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        <p className="section-sub" style={{ color: 'var(--color-ink)' }}>
          {description}
        </p>
        <div className="dialog-footer">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={danger ? 'btn-danger-outline' : 'btn-primary'}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
