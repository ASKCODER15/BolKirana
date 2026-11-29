# BolKirana — Product Design & Motion Specification (`DESIGN.md`)

## 1. Visual Direction & Rationale: **Sunlit Neighbourhood Bazaar**

BolKirana serves two real-world Indian environments:
1. **Indian Households** shopping quickly on sunlit Android phones or home laptops for everyday dal, rice, atta, milk, and spices.
2. **Kirana Shopkeepers** standing at busy, brightly lit shop counters who need to accept orders, check low stock, and settle Udhaar khata in seconds.

**Why the previous version felt generic/chatbot-like:**
- `AI Sahayak` relied on vertical chat bubbles (`You` / `Bot`) instead of structured operational widgets.
- `Voice Order` used a chat-style side-stripe reply box instead of centering the **Speak → Understand → Review Basket → Confirm** shopping loop.
- Uniform bordered cards and warm-beige neutrality lacked the crisp daylight clarity and freshness of modern Indian grocery retail (studied from Mobbin grocery flows, Godly typographic hierarchy, and Lapa Ninja landing craft).

**The Evolved BolKirana Identity:**
- **Alabaster Daylight Canvas (`#F7F8F4`)** with crisp white (`#FFFFFF`) elevated shelves and subtle botanical-tinted wells (`#EFF2EB`) — moving away from generic parchment-beige AI templates while preserving BolKirana's unmistakable **Kirana Emerald (`#125B3F`)** + **Marigold Saffron (`#D95D14`)** Indian retail DNA.
- **Selective Signatures (not decorative clutter):**
  1. **Jharokha Doorway Trim** reserved strictly for the featured local store banner.
  2. **Acoustic Jaali Micro-Lattice** reserved strictly for the Voice Order studio stage.
  3. **Serrated Kirana Parchi** digital receipt with crisp tabular ledger typography.
  4. **Structured Ops Command Center** replacing chat bubbles in Shopkeeper Sahayak.

---

## 2. Color System

| Token | Value | Role & Contrast |
|---|---|---|
| `--color-canvas` | `#F7F8F4` | Primary daylight page background (subtle botanical-tinted alabaster) |
| `--color-surface` | `#FFFFFF` | Primary interactive shelves, drawers, and tables |
| `--color-well` | `#EEF1E9` | Secondary recessed wells, filter rails, and summary bands |
| `--color-ink` | `#171C16` | Primary text (15.8:1 on canvas) |
| `--color-ink-muted` | `#525850` | Secondary metadata & placeholders (≥ 6.8:1 on white) |
| `--color-border` | `#E0E5DA` | Structural hairlines (used selectively, never nested) |
| `--color-customer` | `#D15512` | Customer primary action (Marigold Saffron, ≥ 4.5:1 with `#FFFFFF` ink) |
| `--color-customer-soft` | `#FFF1E6` | Active customer states, soft turmeric-saffron highlight |
| `--color-shop` | `#125B3F` | Shopkeeper primary brand (Deep Kirana Emerald, ≥ 7.8:1 with `#FFFFFF` ink) |
| `--color-shop-soft` | `#E4F3EC` | Active shopkeeper navigation, stock healthy state |
| `--color-warning` | `#A66208` | Low-stock & pending order alerts (`#FEF3DC` surface) |
| `--color-danger` | `#B8382E` | Reject/cancel & over-budget alerts (`#FDEAE8` surface) |

---

## 3. Typography & Devanagari Support

- **Display Face:** `'Bricolage Grotesque', 'Noto Sans Devanagari', sans-serif` — warm, characterful, legible at scale; negative tracking `-0.025em` (floor `-0.04em`), `text-wrap: balance`.
- **Body & UI Face:** `'Manrope', 'Noto Sans Devanagari', sans-serif` — clean geometric-humanist clarity; `16px` base, `1.55` line-height, body prose capped at `65ch`.
- **Devanagari Metrics (`Marathi` & `Hindi`):** Loaded via `Noto Sans Devanagari` (weights 400, 500, 600, 700) with `line-height: 1.48` on Devanagari labels so Shirorekha top-bars and matras never clip or collide across mobile viewports.
- **Tabular Numerals:** `font-variant-numeric: tabular-nums` enforced on all `₹` prices, stock counts, Udhaar balances, and order totals.
- **No All-Caps Eyebrows:** Sentence case everywhere; no tracked small-caps labels above headings.

---

## 4. Type & Spacing Scale

- **Type Scale:** `--text-xs: 0.78rem` · `--text-sm: 0.875rem` · `--text-base: 0.975rem` · `--text-lg: 1.125rem` · `--text-title: 1.32rem` · `--text-section: clamp(1.4rem, 2.2vw, 1.85rem)` · `--text-hero: clamp(1.7rem, 3.2vw, 2.45rem)`.
- **Spacing Rhythm:** 4px base (`--space-1` through `--space-10`), generous section separation (`2rem`–`2.5rem`), comfortable touch padding (`≥ 44px` tap targets on mobile).

---

## 5. Surfaces, Elevation, Borders & Radii

- **Flat Daylight Hierarchy:** Prefer background contrast (`canvas` → `surface` → `well`) over heavy borders on every element. Never nest cards inside cards.
- **Radii:** Tighter inner controls (`8px`), shelf items (`14px`), modal sheets & drawers (`20px`), badges (`6px`).
- **Elevation:** Natural warm-tinted shadows (`rgba(23, 28, 22, 0.05)` resting, `rgba(23, 28, 22, 0.14)` drawers/modals).
- **Zero Side-Stripe Borders:** No `border-left: 3px` AI callout bars anywhere.

---

## 6. Iconography & Product Imagery

- **Icons:** Standardized `lucide-react` (`strokeWidth={1.9}`), consistent optical alignment, zero emojis used as icons.
- **Imagery:** Authentic neighbourhood store hero (`public/assets/kirana-hero.jpg`) and BolKirana mark (`public/assets/bolkirana-mark.jpg`), plus spice-market aisle category header bands with clean aspect ratios. **Hard ban:** Never scale/rotate `<img>` elements on hover.

---

## 7. Motion Engineering Principles

- **Motion for React (`motion/react`):** Wrapped globally in `<MotionConfig reducedMotion="user">`. Used for shared-element navigation indicator (`layoutId`), snappy tab transitions (`180ms` ease-out), spring basket bar slide-up (`stiffness: 420, damping: 34`), inline `+` → `- 1 +` stepper morphs, and slide-over basket/dialog sheets.
- **GSAP (`gsap`):** Used exclusively for one subtle, non-blocking initial Storefront Hero entrance on desktop/mobile (automatically bypassed under `prefers-reduced-motion: reduce`).
- **Local Vector Animations (`public/animations/`):** Original MIT-licensed lightweight Lottie JSON files (`voice-listening.json`, `order-success.json`, `empty-basket.json`) stored locally with zero runtime external URLs.
- **Strict Constraints:** Animate `transform` and `opacity` only; duration `< 300ms` for interactive feedback; never animate keyboard-triggered inputs; never animate the voice waveform unless the microphone is actively recording; never block the user from ordering.

---

## 8. Responsive & Native Mobile Architecture

- **Web Breakpoints:** `360px` / `390px` / `430px` (mobile bottom nav + slide-up basket sheet + touch-first inventory rows), `768px` (tablet 2-col shelves + TanStack Table), `1280px` / `1440px` (desktop persistent navigation rail + two-column Voice Counter & Basket + structured Ops Command Center).
- **Native Android-First App (`mobile/`):** Built with Expo + Expo Router + React Native + TypeScript + React Native Reanimated, connecting to the exact same Express + SQLite backend via configurable API URL.

---

## 9. Accessibility

- WCAG AA contrast (`≥ 4.5:1` body, `≥ 3:1` large/UI), instant `:focus-visible` outlines (`2px solid`), `Escape` dismissal on modals/drawers, semantic landmarks (`<header>`, `<nav>`, `<main>`, `<section>`), `aria-pressed` / `aria-current` / `role="status"` live regions, full `prefers-reduced-motion` compliance, and zero horizontal overflow (`overflow-x: clip`).
