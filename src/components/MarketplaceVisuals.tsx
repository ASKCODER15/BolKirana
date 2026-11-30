import { useState, useEffect } from 'react';
import {
  Store,
  Milk,
  Wheat,
  Sparkles,
  ArrowRight,
  Mic,
  MapPin,
  Clock,
  Truck,
  ShoppingBag,
  Globe,
  ShieldCheck,
} from 'lucide-react';
import { formatPaise } from '../api';
import type { Shop, Product } from '../types';

export interface ShopIdentityTheme {
  categoryTag: string;
  hindiTag: string;
  bandBg: string;
  bandInk: string;
  trimColor: string;
  surfaceTint: string;
  badgeLabel: string;
  icon: typeof Store;
}

/**
 * Distinct Indian retail signboard visual identities derived from actual shop data.
 * Never invents fake reviews, distances, or operating hours.
 */
export function getShopIdentity(shop: Shop | null | undefined): ShopIdentityTheme {
  const id = (shop?.id || '').toLowerCase();
  const name = (shop?.name || '').toLowerCase();

  if (id.includes('patel') || name.includes('dairy') || name.includes('doodh')) {
    return {
      categoryTag: 'Morning Dairy & Fresh',
      hindiTag: 'ताज़ा दूध व डेअरी',
      bandBg: 'linear-gradient(125deg, #164E87 0%, #1F69A8 100%)',
      bandInk: '#FFFFFF',
      trimColor: '#E5B24C',
      surfaceTint: '#EFF6FC',
      badgeLabel: 'Demo Dairy',
      icon: Milk,
    };
  }
  if (id.includes('gupta') || name.includes('provision') || name.includes('mart')) {
    return {
      categoryTag: 'Bulk Grains & Provision',
      hindiTag: 'थोक किराणा व धान्य',
      bandBg: 'linear-gradient(125deg, #7C2D12 0%, #A93E18 100%)',
      bandInk: '#FFFFFF',
      trimColor: '#E6A835',
      surfaceTint: '#FDF3EC',
      badgeLabel: 'Demo Provision',
      icon: Wheat,
    };
  }
  if (name.includes('mithai') || name.includes('sweet') || name.includes('bhandar')) {
    return {
      categoryTag: 'Mithai & Savouries',
      hindiTag: 'मिठाई व नमकीन',
      bandBg: 'linear-gradient(125deg, #8B1E3F 0%, #B43254 100%)',
      bandInk: '#FFFFFF',
      trimColor: '#F3C053',
      surfaceTint: '#FDF0F4',
      badgeLabel: 'Demo Mithai',
      icon: Sparkles,
    };
  }
  return {
    categoryTag: 'Neighbourhood Kirana & Staples',
    hindiTag: 'किराणा व घरगुती सामान',
    bandBg: 'linear-gradient(125deg, #0D4B33 0%, #166546 100%)',
    bandInk: '#FFFFFF',
    trimColor: '#E09D28',
    surfaceTint: '#EEF7F2',
    badgeLabel: 'Demo Kirana',
    icon: Store,
  };
}

interface PromoSlide {
  id: string;
  eyebrow: string;
  title: string;
  hindiSub: string;
  description: string;
  image: string;
  imageAlt: string;
  targetCategory: string;
  accentBg: string;
  ctaLabel: string;
}

const PROMO_SLIDES: PromoSlide[] = [
  {
    id: 'staples',
    eyebrow: 'Illustrative Market Highlight (Demo)',
    title: 'Fresh Chakki Atta, Aged Basmati & Toor Dal',
    hindiSub: 'आटा, बासमती तांदूळ आणि तूर डाळ — थेट तुमच्या दुकानातून',
    description: 'Monthly kitchen staples packed fresh at your neighbourhood kirana counter at live shelf prices.',
    image: '/assets/promo-staples.jpg',
    imageAlt: 'Kraft paper atta sack, burlap basmati rice bag, golden toor dal jar and brass spice bowl',
    targetCategory: 'Staples',
    accentBg: '#1F3A2C',
    ctaLabel: 'Browse staples aisle',
  },
  {
    id: 'dairy',
    eyebrow: 'Illustrative Morning Highlight (Demo)',
    title: 'Morning Milk, Fresh Paneer & Cutting Chai Essentials',
    hindiSub: 'ताज़ा दूध, पनीर आणि सकाळची चहा',
    description: 'Order chilled dairy packets, butter, and breakfast items by voice in under 15 seconds.',
    image: '/assets/promo-dairy.jpg',
    imageAlt: 'Chilled glass milk bottles, fresh cubed paneer, brass butter dish and cutting chai',
    targetCategory: 'Dairy',
    accentBg: '#163B63',
    ctaLabel: 'Browse dairy aisle',
  },
  {
    id: 'spices',
    eyebrow: 'Illustrative Masala & Chai Highlight (Demo)',
    title: 'Aromatic Haldi, Assam Chai & Evening Biscuits',
    hindiSub: 'हळद मसाला, चहा पत्ती आणि बिस्किटे',
    description: 'Stock your masala dabba and evening tea shelf with live availability checked against store stock.',
    image: '/assets/promo-spices.jpg',
    imageAlt: 'Brass and terracotta spice tins, tea tin, golden biscuits and woven grocery basket',
    targetCategory: 'Spices',
    accentBg: '#5C2610',
    ctaLabel: 'Browse spices & snacks',
  },
];

export function MarketPromoBanner({
  products,
  shopName,
  onSelectCategory,
  onOpenVoice,
}: {
  products: Product[];
  shopName: string;
  onSelectCategory: (cat: string) => void;
  onOpenVoice: () => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      setActiveIdx((prev) => (prev + 1) % PROMO_SLIDES.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [paused]);

  const slide = PROMO_SLIDES[activeIdx];
  // Match real live products from the selected shop for this slide
  const matchingProducts = products
    .filter((p) => p.is_available && p.available_quantity > 0)
    .filter((p) => {
      if (slide.id === 'staples') return ['Staples', 'Pulses', 'Grains', 'Atta'].some((c) => p.category.toLowerCase().includes(c.toLowerCase()));
      if (slide.id === 'dairy') return p.category.toLowerCase().includes('dairy');
      return ['Spices', 'Beverages', 'Snacks'].some((c) => p.category.toLowerCase().includes(c.toLowerCase()));
    })
    .slice(0, 3);

  const availableCategories = new Set(products.map((p) => p.category));
  const resolvedCategory = availableCategories.has(slide.targetCategory)
    ? slide.targetCategory
    : matchingProducts[0]?.category || 'All';

  return (
    <section
      className="promo-banner-shell"
      style={{ '--promo-bg': slide.accentBg } as React.CSSProperties}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      aria-label="Neighbourhood market highlights"
    >
      <div className="promo-banner-copy">
        <span className="promo-eyebrow">{slide.eyebrow}</span>
        <h2 className="promo-title">{slide.title}</h2>
        <p className="promo-hindi hindi">{slide.hindiSub}</p>
        <p className="promo-desc">{slide.description}</p>

        {matchingProducts.length > 0 && (
          <div className="promo-live-tags" aria-label={`Live prices at ${shopName}`}>
            {matchingProducts.map((p) => (
              <span key={p.id} className="promo-price-pill tabular">
                {p.name} · <strong>{formatPaise(p.price_paise)}/{p.unit}</strong>
              </span>
            ))}
          </div>
        )}

        <div className="promo-actions">
          <button
            type="button"
            className="btn-promo-primary"
            onClick={() => onSelectCategory(resolvedCategory)}
          >
            {slide.ctaLabel}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
          <button type="button" className="btn-promo-ghost" onClick={onOpenVoice}>
            <Mic size={15} aria-hidden="true" />
            Order by voice
          </button>
        </div>

        <div className="promo-dots" role="tablist" aria-label="Select market highlight">
          {PROMO_SLIDES.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={idx === activeIdx}
              aria-label={`Highlight ${idx + 1}: ${s.title}`}
              className={`promo-dot ${idx === activeIdx ? 'active' : ''}`}
              onClick={() => setActiveIdx(idx)}
            />
          ))}
        </div>
      </div>

      <div className="promo-banner-media">
        <img src={slide.image} alt={slide.imageAlt} loading="eager" />
      </div>
    </section>
  );
}

/**
 * Rich individual Indian retail storefront card for shop selection.
 */
export function ShopSignboardCard({
  shop,
  active,
  onSelect,
}: {
  shop: Shop;
  active: boolean;
  onSelect: () => void;
}) {
  const theme = getShopIdentity(shop);
  const Icon = theme.icon;

  return (
    <button
      type="button"
      className="signboard-card"
      aria-pressed={active}
      onClick={onSelect}
    >
      <div
        className="signboard-top"
        style={{ background: theme.bandBg, color: theme.bandInk, borderBottomColor: theme.trimColor }}
      >
        <div className="signboard-top-row">
          <span className="signboard-badge">
            <Icon size={13} aria-hidden="true" />
            {theme.categoryTag}
          </span>
          <span className="signboard-demo-pill">{theme.badgeLabel}</span>
        </div>
        <strong className="signboard-title">{shop.name}</strong>
        <span className="signboard-hi hindi">{theme.hindiTag}</span>
      </div>

      <div className="signboard-body" style={{ backgroundColor: active ? theme.surfaceTint : 'var(--color-surface)' }}>
        <p className="signboard-addr">
          <MapPin size={13} aria-hidden="true" />
          <span>{shop.address}</span>
        </p>
        <div className="signboard-meta">
          <span>
            <Clock size={13} aria-hidden="true" />
            ~{shop.prep_time_minutes} min prep
          </span>
          <span>
            <Truck size={13} aria-hidden="true" />
            {shop.delivery_enabled ? 'Pickup & Delivery' : 'Counter Pickup only'}
          </span>
        </div>
        <div className="signboard-foot">
          <span className="section-sub">Proprietor: {shop.owner_name}</span>
          {active && <span className="status-tag status-ready">Selected</span>}
        </div>
      </div>
    </button>
  );
}

/**
 * Professional, cohesive customer-facing footer (zero fake links or fabricated phone numbers).
 */
export function MarketplaceFooter({
  selectedShop,
  onNavigateCustomer,
  onSwitchToShopkeeper,
  onOpenVoice,
}: {
  selectedShop: Shop | null;
  onNavigateCustomer: (tab: 'home' | 'voice' | 'orders' | 'ration' | 'budget' | 'profile') => void;
  onSwitchToShopkeeper: () => void;
  onOpenVoice: () => void;
}) {
  return (
    <footer className="site-footer" aria-label="BolKirana footer">
      <div className="footer-grid">
        <div className="footer-brand-col">
          <div className="brand-lockup">
            <img src="/assets/bolkirana-customer-256.png" alt="BolKirana mark" className="brand-mark" />
            <div>
              <div className="brand-wordmark">BolKirana</div>
              <span className="brand-sub hindi">बोलकिराना — Voice-First Neighbourhood Market</span>
            </div>
          </div>
          <p className="footer-desc">
            Built for Indian households and neighbourhood kirana shopkeepers. Speak your daily ration list in Marathi, Hindi, Hinglish, or English and connect directly with your local dukaan.
          </p>
          <div className="footer-lang-pill">
            <Globe size={14} aria-hidden="true" />
            <span>Marathi · हिन्दी · Hinglish · English</span>
          </div>
        </div>

        <div className="footer-col">
          <h3>Customer Shopping</h3>
          <ul>
            <li><button type="button" onClick={() => onNavigateCustomer('home')}>Local Market Home</button></li>
            <li><button type="button" onClick={onOpenVoice}>Speak Grocery Order</button></li>
            <li><button type="button" onClick={() => onNavigateCustomer('orders')}>Track My Orders</button></li>
            <li><button type="button" onClick={() => onNavigateCustomer('ration')}>Monthly Ration Plan</button></li>
            <li><button type="button" onClick={() => onNavigateCustomer('budget')}>Budget &amp; Udhaar</button></li>
          </ul>
        </div>

        <div className="footer-col">
          <h3>For Shopkeepers</h3>
          <ul>
            <li><button type="button" onClick={onSwitchToShopkeeper}>Open Digital Dukaan</button></li>
            <li><button type="button" onClick={onSwitchToShopkeeper}>Voice Counter &amp; Stock</button></li>
            <li><button type="button" onClick={onSwitchToShopkeeper}>Bahi-Khata (Udhaar)</button></li>
            <li><button type="button" onClick={() => onNavigateCustomer('profile')}>Customer Preferences</button></li>
          </ul>
        </div>

        <div className="footer-col">
          <h3>Active Demo Store</h3>
          {selectedShop ? (
            <div className="footer-store-box">
              <strong>{selectedShop.name}</strong>
              <p>{selectedShop.address}</p>
              <p>Prep estimate: ~{selectedShop.prep_time_minutes} min</p>
              <p>{selectedShop.delivery_enabled ? 'Self Pickup & Home Delivery' : 'Self Pickup Only'}</p>
            </div>
          ) : (
            <p className="footer-desc">Select a neighbourhood shop above to browse live inventory.</p>
          )}
        </div>
      </div>

      <div className="footer-bottom">
        <div className="footer-legal">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>
            © {new Date().getFullYear()} BolKirana Prototype · Hackathon Demo Mode (no real payments charged; illustrative demo stores).
          </span>
        </div>
        <div className="footer-badges">
          <span><ShoppingBag size={13} aria-hidden="true" /> Live SQLite Catalogue</span>
        </div>
      </div>
    </footer>
  );
}
