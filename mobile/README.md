# BolKirana — Native Android-First Mobile App (Expo SDK 58)

Standalone React Native + Expo SDK 58 + Expo Router v58 + TypeScript + React Native Reanimated v4 application under `mobile/`.

## Dual Backend Mode Support (`v1.1.4`)

BolKirana Mobile supports two strictly isolated backend modes (never mixed in a single session or transaction):

1. **Firebase Spark Mode (Default — `EXPO_PUBLIC_BACKEND_MODE=firebase`):**
   - Connects directly over HTTPS to Firebase project `bolkirana-market-2026` (same backend as `https://bolkirana-market-2026.web.app`).
   - Uses Firebase Email/Password and native Google Sign-In with persistent React Native storage (`expo-file-system`), role-locked Customer vs Shopkeeper authentication, real-time Firestore `onSnapshot` sync (`stores`, `products`, `orders`, `receipts`, `customer_responses`, `payments`, `order_events`, `notifications`, `udhaar_ledger`), and `BOLKIRANA_ALLOW_LAN_CLEARTEXT=false` (HTTPS only).
   - Configure public client variables in `mobile/.env` (see `mobile/.env.example`; never commit `.env`).
2. **Express + SQLite Mode (`EXPO_PUBLIC_BACKEND_MODE=express`):**
   - Preserves backward compatibility with the local Express + SQLite Docker backend (`http://10.0.2.2:3000` on emulator or LAN IP on controlled demo Wi-Fi with `BOLKIRANA_ALLOW_LAN_CLEARTEXT=true`).

## Architecture & Speech Stack

- **Framework:** Expo SDK 58 (`~58.1.0`), React Native `0.88.1`, Expo Router (`~58.0.33`), React Native Reanimated `4.7.1` + `react-native-worklets`.
- **Real Speech-to-Text (STT):** Uses **`expo-speech-recognition`** (`~58.0.1`) backed by Android's native `SpeechRecognizer` (`mr-IN` Marathi, `hi-IN` Hindi, `en-IN` English) with `android.permission.RECORD_AUDIO`.
  - **Important:** Because `expo-speech-recognition` includes native Android/iOS code, real microphone STT requires an **Expo Development Build** (`npx expo run:android` or EAS Dev Client). Inside Expo Go, the app degrades gracefully to typed input and 1-tap sample phrases with an explicit notice.
- **Text-to-Speech (TTS):** Uses **`expo-speech`** (`~58.0.4`) for order read-back confirmation and shopkeeper hands-free order read-aloud.
- **Backend API Integration:**
  - Customer Voice Parser: `POST /api/voice/interpret-order`
  - Customer Orders: `POST /api/orders`, `GET /api/customers/:id/orders`
  - Shopkeeper Voice Command Center: `POST /api/voice/interpret-shopkeeper-command` (proposal-only, explicit confirmation before executing `PATCH /api/products/:id`, `POST /api/products/:id/stock-adjustments`, `POST /api/shops/:id/products`, or `PATCH /api/shops/:id`).

## Running Locally

```bash
cd mobile
npm install --legacy-peer-deps
npm run typecheck
npx expo start --android
```

For real native Android Speech-to-Text (development build):
```bash
cd mobile
npx expo run:android
```

Configure `EXPO_PUBLIC_API_URL` at build time (optional) or edit and test the **Backend Server URL** directly in the app (**Profile** tab for Customer, **Sahayak** tab for Shopkeeper). Saved URLs persist across cold app restarts.

### Connection Modes
1. **Android Emulator:** `http://10.0.2.2:3000` (emulator-only host loopback alias — does not work on physical phones)
2. **Physical Android over Wi-Fi:** `http://<WINDOWS-PC-LAN-IP>:3000` (e.g. `http://192.168.31.55:3000`; requires controlled demo Wi-Fi + Windows Firewall inbound TCP 3000 Private profile rule)
3. **Public Cloud / HTTPS Backend:** `https://<actual-deployed-domain>`

### Android Cleartext Policy & Dual APK Builds (`versionCode: 7` / `1.1.4`)
- Local hackathon test APKs set `BOLKIRANA_ALLOW_LAN_CLEARTEXT=true` (enabling `network_security_config.xml` + `usesCleartextTraffic="true"` strictly for controlled LAN demo testing with fictional data — never real financial or personal data).
- Production builds set `BOLKIRANA_ALLOW_LAN_CLEARTEXT=false` to disallow cleartext HTTP and enforce HTTPS.

```bash
# Customer APK (com.askcoder15.bolkirana.customer)
APP_VARIANT=customer EXPO_PUBLIC_API_URL=http://192.168.31.55:3000 EXPO_PUBLIC_LAN_API_URL=http://192.168.31.55:3000 BOLKIRANA_ALLOW_LAN_CLEARTEXT=true npx expo prebuild --platform android --clean

# Shopkeeper APK (com.askcoder15.bolkirana.shopkeeper)
APP_VARIANT=shopkeeper EXPO_PUBLIC_API_URL=http://192.168.31.55:3000 EXPO_PUBLIC_LAN_API_URL=http://192.168.31.55:3000 BOLKIRANA_ALLOW_LAN_CLEARTEXT=true npx expo prebuild --platform android --clean
```
