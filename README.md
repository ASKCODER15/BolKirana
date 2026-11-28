# BolKirana — बोलकिराना

**Voice-first neighbourhood kirana platform** connecting Indian households with their local dukaan. Built with a shared **SQLite** backend, dual **Customer & Shopkeeper** windows, **Marathi / Hindi / Hinglish / English** voice ordering, **Shopkeeper TTS & confirmed voice commands**, **transactional Udhaar Khata credit ledger**, and a Contemporary Indian Everyday Commerce interface.

---

## What BolKirana Does & Who It Is For
- **For Indian Households (Customer Window)**: Discover nearby kirana stores, speak grocery lists naturally in **Marathi, Hindi, Hinglish, or English** (with live text & one-tap phrase fallback), review server-verified prices before placing Self Pickup or Home Delivery orders, track 5-step order progress, receive a digital **Kirana Parchi** receipt, manage approval-based **Monthly Ration** lists, and monitor **Monthly Grocery Budgets** and **Udhaar Khata** balances.
- **For Neighbourhood Kirana Owners (Shopkeeper Window)**: Manage incoming orders in real time, listen to orders via **Read Aloud (TTS)**, issue confirmed voice order and stock commands, manage bilingual inventory with atomic stock reservation/deduction, record **Customer Udhaar Khata** charges & repayments, track wholesaler expenses & restocks, consult a live SQLite-grounded **AI Sahayak**, and review **Business Insights** (with clear gross-sales vs. net-profit distinction).
- **How Voice Ordering Works**: Browser `SpeechRecognition` (or typed/sample phrases) sends the transcript to the server (`/api/voice/interpret-order`), which matches only against the selected shop's live SQLite catalogue using deterministic Marathi/Hindi/Hinglish/English NLP (or optional server-side Gemini when `GEMINI_API_KEY` is set). The user always reviews and confirms the basket before any order is saved.

---

## 60-Second Hackathon Demo Flow
1. **Customer Voice Order (Marathi / Hindi / Hinglish / English)**: Open **Speak**, choose **मराठी (Marathi)** or **Hindi / Hinglish**, tap the mic or a sample phrase (e.g., `"दादा, २ किलो तांदूळ, १ किलो साखर आणि २ पॅकेट दूध ठेवा"`), pick **Self Pickup / Home Delivery** and **Udhaar / Khata (Demo)** or **Pay at Pickup (Demo)**, and confirm.
2. **Shopkeeper Counter & Voice Commands**: Switch to **Shopkeeper** in the top bar → open **Orders** → tap **Read aloud** (TTS) to hear the order, or speak/type `"BK-1044 accept karo"` to trigger a confirmed voice transition.
3. **Live Sync, Stock, Kirana Parchi & Udhaar**: Complete the order to watch stock deduct once, open the serrated **Kirana Parchi** digital receipt, and see the **Udhaar Khata** balance update live in both Shopkeeper **Khata** and Customer **Budget**.

---

## Quick Start with Docker (Recommended — Zero API Keys Required)

### Prerequisites
- Docker Desktop (Windows/macOS) or Docker Engine + Docker Compose v2+ (Linux)
- No local Node.js or SQLite installation is required.

### 1. Build and Start (One Command)
```bash
docker compose up --build
```
Open **http://localhost:3000** in your browser.

To run detached in the background:
```bash
docker compose up --build -d
```

### 2. Check Container Status & Health
```bash
docker compose ps
```
Verify the health endpoint directly:
- `GET http://localhost:3000/api/health` → returns `{"status":"ok","database":"sqlite_ready",...}`.

### 3. View Live Application Logs
```bash
docker compose logs -f
```

### 4. Stop the Application Safely (Preserves Data)
```bash
docker compose down
```
This stops and removes the container while keeping your SQLite database intact in its persistent Docker volume.

---

## How SQLite Persistence Works
- Inside the container, BolKirana stores its SQLite database at `/app/data/bolkirana.sqlite` (with WAL mode enabled).
- `docker-compose.yml` mounts a named Docker volume (`bolkirana_data`) to `/app/data`.
- All orders, inventory updates, monthly ration plans, budgets, expenses, and Udhaar Khata entries survive `docker compose restart`, `docker compose down`, and container rebuilds.
- Seed data is idempotent: restarting the container never duplicates stores, products, or demo orders.

---

## Optional Environment Variables
BolKirana starts and runs **100% locally without a `.env` file or any paid API keys**.
- See `.env.example` for optional configuration:
  - `PORT` (default `3000`)
  - `BOLKIRANA_DB_PATH` (default `/app/data/bolkirana.sqlite` in Docker)
  - `ALLOWED_ORIGINS` (optional comma-separated browser origins for CORS; defaults to localhost dev origins plus same-origin requests)
  - `GEMINI_API_KEY` (optional, server-side only; when omitted, BolKirana uses its deterministic Marathi/Hindi/Hinglish/English catalogue parser and live SQLite-backed AI Sahayak)

## Security & Hackathon Demo Mode Notice
- **Hackathon Prototype Only (No Real Authentication)**: The Customer/Shopkeeper role switcher (`HACKATHON_DEMO_MODE`) is **not** production authentication. All seeded records are fictional demo data — **do not enter real customer personal or financial data** into a public demo instance. Production deployment requires per-user authentication (OTP/JWT/session cookies) and verified UPI payment webhooks.
- **Hardening Included**: Non-root Docker runtime (`USER node`), explicit CORS origin allowlist (`ALLOWED_ORIGINS`), HTTP security headers (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`), bounded in-memory rate limiting on AI/voice and write routes, server-side receipt/low-stock scoping, and strict Gemini transcript/quantity validation.

---

## Troubleshooting
- **Port 3000 already in use**: Stop any local Node server running on port `3000`, or change the host port mapping in `docker-compose.yml` (e.g. `"3001:3000"`).
- **Container shows `unhealthy`**: Run `docker compose logs -f` to inspect startup output and verify `http://localhost:3000/api/health`.
- **Docker CLI not found after installing Docker Desktop on Windows**: Open a new terminal window (or restart your IDE) so the updated Windows `PATH` is loaded.
- **Mobile microphone requires HTTPS**: On a phone over LAN Wi-Fi, Chrome/Safari require `localhost` or HTTPS for `SpeechRecognition`. Use `npx cloudflared tunnel --url http://localhost:3000` for an instant HTTPS URL, or use the built-in text box and one-tap Marathi/Hindi sample phrases over HTTP.

---

## Run Locally without Docker (Node 22.13+)
```bash
npm install
npm run build
npm start
```

## Verification & Tests
```bash
npm run typecheck          # TypeScript check (client + server)
npm test                   # Full backend, Marathi NLP, Udhaar & persistence test suite
```
