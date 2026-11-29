# BolKirana — बोलकिराना

**Live Public Website (Firebase Spark Free Hosting):** https://bolkirana-market-2026.web.app  
**Android Customer App (`v1.0.1` APK — Express/SQLite Backend):** https://github.com/ASKCODER15/BolKirana/releases/download/v1.0.1/BolKirana-Customer.apk  
**Android Shopkeeper / Dukaan App (`v1.0.1` APK — Express/SQLite Backend):** https://github.com/ASKCODER15/BolKirana/releases/download/v1.0.1/BolKirana-Dukaan.apk  
**GitHub Release `v1.0.1`:** https://github.com/ASKCODER15/BolKirana/releases/tag/v1.0.1

> **Important Backend Note for Android v1.0.1 APKs:** The current `v1.0.1` Android APKs connect to the **Express + SQLite** backend (`http://<LAN-IP>:3000` or HTTPS server), **not** Firebase. The public web app at `https://bolkirana-market-2026.web.app` uses Firebase Auth + Cloud Firestore. Migrating both Android apps to Firebase Auth + Cloud Firestore is planned as a separate release without overwriting `v1.0.1`.

**Voice-first Indian neighbourhood marketplace** connecting households with their local kirana dukaan. Supports real **Customer & Shopkeeper accounts**, live **order proposals & Kirana Parchi receipt replies**, verified **Cash on Delivery & manual UPI payment verification**, **7-language voice ordering** with cross-language semantic deduplication, real-time notifications, and standalone **Expo SDK 58 Android APKs**.

### Dual-Mode Architecture
- **Public Cloud Website (`https://bolkirana-market-2026.web.app`):** Runs 100% on **Firebase's no-cost Spark plan** using **Firebase Hosting**, **Firebase Authentication** (Email/Password), and **Cloud Firestore** (`asia-south1`, real-time `onSnapshot` sync + strict `firestore.rules` RBAC across 10 collections: `users`, `stores`, `products`, `orders`, `order_events`, `receipts`, `customer_responses`, `payments`, `notifications`, `udhaar_ledger`).
- **Local / Hackathon Offline Stack (`docker compose up` on port `3000`):** Runs the **Express 5 + Node.js 22 + embedded SQLite (WAL)** backend with zero required API keys, scrypt-hashed Auth, SSE real-time events, and full offline demo mode.

---

## Implemented Functionality (Live & Verified)

### Customer Experience
- **Neighbourhood Storefront & Retail Signboards**: Browse distinct local store identities (*Sharma Kirana & General Store*, *Gupta Provision Mart*, *Patel Daily Needs & Dairy*) backed by live SQLite inventory, aisle discovery, search, and tactile add-to-cart feedback.
- **Indian Grocery Basket Drawer & Floating Bar**: Shows local names, price per unit, explicit quantity + measurement units (`kg`, `packet`, `litre`), stock-limit feedback, pickup/delivery selection, demo payment methods, and direct idempotent checkout.
- **End-to-End Voice Commerce (`POST /api/voice/interpret-order`)**:
  - Accessible directly from the Customer Home screen (`Speak` / `Speak order now`).
  - Uses browser **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`) with real `AudioContext` microphone level metering when permitted, plus editable transcript and 1-tap phrase fallback.
  - **7 Indian Languages**: Marathi (`मराठी`), Hindi / Hinglish (`हिन्दी`), Tamil (`தமிழ்`), Telugu (`తెలుగు`), Kannada (`ಕನ್ನಡ`), Malayalam (`മലയാളം`), and English (India).
  - **Cross-Language Semantic Deduplication**: Recognizes that translated synonyms in the same order refer to the same product (e.g., `"1 kilo sugar and 1 kilo chini"` resolves to `1 kg Refined Sugar` without doubling).
  - **Explicit Confirmation**: Reads back the exact server-priced basket (`"Kya main ye order shopkeeper ko bhej doon?"`) and requires explicit user confirmation before creating the order.
- **Household Profile, Smart Budget Auto-Order & Live Tracker (`POST /api/voice/auto-plan`)**: Set a ₹ budget and meal/ration goal (by voice or text), auto-build a basket strictly within budget from live shelf prices, place the order, and track 5-step progress (`Placed → Accepted → Packing → Ready / Out → Delivered`) with a digital **Kirana Parchi** receipt.
- **Monthly Ration, Grocery Budget & Customer Udhaar**: Approval-gated monthly staple plans, completed-order spending tracker, and synced Udhaar balance.

### Shopkeeper Digital Dukaan
- **Retail Signboard Counter & Live KPIs**: Category-specific dukaan header, Today/Monthly gross sales (with explicit gross-sales vs net-profit disclaimer), Top Moving Staples chart, and Bahi-Khata cashflow pulse.
- **Incoming Orders & Read-Aloud TTS**: Atomic stock reservation on `ACCEPTED`, single stock deduction on `COMPLETED`, reservation release on `CANCELLED`/`REJECTED`, and 1-tap **Read Aloud** via browser `speechSynthesis` (web) / `expo-speech` (mobile).
- **Confirmed Dukaan Voice Counter (`POST /api/voice/interpret-shopkeeper-command`)**:
  - Read-only queries: `"आज कितने orders आए?"`, `"आज का pending order पढ़ो"`, `"Ananya ka udhaar balance batao"`.
  - Structured mutation proposals (**always requires explicit confirmation** — `"क्या मैं यह बदलाव कर दूँ?"` — before executing validated REST endpoints): stock updates (`"आटा का stock 20 kilo कर दो"`), price updates (`"चाय का price 150 रुपये कर दो"`), new product creation, order status transitions, and shop profile phone updates (`PATCH /api/shops/:shopId`).
- **Inventory Ledger, Bahi-Khata (Udhaar), Vendors & Ops Command Center**: TanStack Table inventory, transactional Udhaar charges/repayments, wholesaler purchase restocks, and SQLite-grounded Ops Command Center.

### Native Mobile Companion (`mobile/`)
- **Expo SDK 58 (`~58.1.0`) + React Native `0.88.1` + Expo Router + Reanimated 4 + TypeScript**.
- **Real Native Speech-to-Text**: Integrates `expo-speech-recognition` (Android `SpeechRecognizer` + `RECORD_AUDIO` permission) alongside `expo-speech` strictly for Text-to-Speech.
- **Verification Status**: Passes `tsc --noEmit` (`0` errors), `expo-doctor` (`19/20`), and full Android Hermes bundle export (`3,754` modules). **Note:** Native STT requires an Expo Development Build (`npx expo run:android`); physical Android device runtime has not yet been tested in this environment.

---

## Honest AI, Voice & Planned Capabilities

| Capability | Current Implementation | Planned / Not Yet Built |
|---|---|---|
| **Voice-to-Text (Web)** | Browser Web Speech API (`mr-IN`, `hi-IN`, `ta-IN`, `te-IN`, `kn-IN`, `ml-IN`, `en-IN`) + editable text fallback | Server-side Whisper/Indic ASR for Firefox/HTTP fallback |
| **Voice-to-Text (Android)** | `expo-speech-recognition` (requires Expo Dev Build) | Pre-built signed APK / Play Store release |
| **Order & Command NLP** | Fast deterministic 7-language semantic parser (`< 120 ms` offline); optional server-side `gemini-2.0-flash` when `GEMINI_API_KEY` is set | Generative multi-turn negotiation & live Gemini streaming |
| **Shopkeeper Sahayak** | Deterministic live SQLite query engine | Generative financial forecasting & supplier WhatsApp ordering |
| **Authentication & Payments** | `HACKATHON_DEMO_MODE` role switcher + demo payment markers | Production OTP/JWT auth + verified UPI webhooks |

---

## Quick Start with Docker (Zero API Keys Required)

```bash
docker compose up --build -d
```
Open **http://localhost:3000** and verify health at `GET http://localhost:3000/api/health`.

- **SQLite Persistence (Docker):** Named volume `bolkirana_data` mounted at `/app/data/bolkirana.sqlite` (WAL mode). Survives `docker compose down` and container rebuilds.
- **Deployment (`render.yaml`):** Configured for **Render Free** (Docker runtime, zero cost). Because Render Free does not support persistent disks, SQLite on Render Free is **ephemeral** (re-seeds cleanly on cold start). For durable cloud persistence, upgrade to Render Starter (`disk:`) or deploy the Dockerfile to Railway / Fly.io with a mounted volume, and set `ALLOWED_ORIGINS` to your deployed HTTPS URL.

## Run Locally Without Docker (Node 22.13+)

```bash
npm install
npm run build
npm start
```

## Verification & Automated Tests

```bash
npm run typecheck          # Client + server TypeScript check
npm test                   # 9-suite backend, 7-language NLP, semantic dedup, Udhaar & security suite
npm audit                  # Dependency vulnerability audit
```

## Security & Hackathon Demo Notice
- **Hackathon Prototype Only (`HACKATHON_DEMO_MODE`):** Not production authentication. All seeded shops, customers, and balances are fictional demo data — do not enter real personal or financial information into a public demo instance.
- **Security Hardening Included:** Non-root Docker runtime (`USER node`), explicit CORS allowlist (`ALLOWED_ORIGINS`), HTTP security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), bounded rate limiters, server-side receipt/low-stock/shop-profile scope guards, and strict input/quantity bounds.
