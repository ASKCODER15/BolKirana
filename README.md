# BolKirana — बोलकिराना

### Local shops, local languages, one simpler way to do business.

BolKirana is a voice-first neighbourhood grocery marketplace and kirana store management platform built for Indian households and local shopkeepers.

Customers can discover nearby stores, speak their grocery requirements in Indian languages, review product matches and prices, and place orders. Shopkeepers can manage incoming orders, inventory, customer responses, digital receipts, and payment verification.

**The goal:** Make everyday digital commerce easier for neighbourhood businesses through technology that understands how people in India naturally communicate.

---

## Live Product

| Platform | Link |
|---|---|
| Live Website | https://bolkirana-market-2026.web.app |
| Customer Browser App | Available through the live website |
| Shopkeeper Browser Dashboard | Available through the live website |
| GitHub Repository | https://github.com/ASKCODER15/BolKirana |
| Latest Android Release | https://github.com/ASKCODER15/BolKirana/releases/tag/v1.1.4 |

### Android Applications — v1.1.4

- **BolKirana Customer:** [Download Customer APK](https://github.com/ASKCODER15/BolKirana/releases/download/v1.1.4/BolKirana-Customer-v1.1.4.apk)
- **BolKirana Dukaan:** [Download Shopkeeper APK](https://github.com/ASKCODER15/BolKirana/releases/download/v1.1.4/BolKirana-Dukaan-v1.1.4.apk)

The APKs are optional. Both customer and shopkeeper experiences are also accessible directly through the website without installing an application.

---

## The Problem

Neighbourhood grocery stores are essential to everyday life in India, but many still manage orders, stock, customer credit, and payments through manual processes.

Digital shopping experiences often assume that customers are comfortable typing, navigating complex interfaces, and communicating in English.

BolKirana addresses this gap by bringing voice-based customer ordering and practical shop management into one connected platform.

## What BolKirana Offers

### 1. Customer Experience

- Discover neighbourhood grocery stores.
- Browse products, prices, and availability.
- Speak grocery requirements or enter them manually.
- Match everyday product names and multilingual expressions.
- Review quantities, product matches, and prices before ordering.
- Confirm orders explicitly.
- Receive digital Kirana Parchi receipts.
- Accept proposed changes, request revisions, or cancel orders.
- Track order progress.
- Access monthly ration and budget features.

### 2. Shopkeeper Experience

- Manage a digital kirana storefront.
- Receive customer orders.
- Review requested items and quantities.
- Check stock availability.
- Propose alternative products and price changes.
- Send digital receipts to customers.
- Receive customer responses.
- Manage inventory.
- Track order progress.
- Maintain customer Udhaar records.
- Verify Cash on Delivery and manually verify UPI payments.

### 3. Voice-First Interaction

BolKirana supports multilingual grocery-order parsing across:

- Hindi
- Marathi
- Tamil
- Telugu
- Kannada
- Malayalam
- English
- Hinglish expressions

The deterministic product matcher works with translated product names and common expressions. For example, sugar and chini can be recognised as the same grocery item.

The system presents matched products for review and requires explicit customer confirmation before creating an order.

Language parsing support and actual speech recognition are separate capabilities; microphone performance depends on the browser or Android device.

---

## How an Order Works

1. A customer selects a local store.
2. The customer speaks or types a grocery list.
3. BolKirana matches the requested items with store products.
4. The customer reviews quantities and prices.
5. The customer confirms the order.
6. The order appears in the shopkeeper's incoming orders dashboard.
7. The shopkeeper reviews the order and can propose changes.
8. A digital Kirana Parchi receipt is generated.
9. The customer explicitly accepts, requests changes, or cancels.
10. The shopkeeper processes the confirmed order.
11. Payment is recorded and verified according to the selected method.
12. The order moves through its fulfillment stages.

Opening a receipt does not count as customer approval.

---

## Architecture

BolKirana supports two execution environments.

### Public Cloud Application

The public website uses:

- Firebase Hosting for website deployment.
- Firebase Authentication for customer and shopkeeper accounts, including email/password and website Google Sign-In. The Firebase project currently has the Google provider disabled; enable it in Firebase Console Authentication → Sign-in method before using the Google button on the live site.
- Cloud Firestore for shared application data.
- Firestore security rules for role-based data access.
- Real-time listeners for order and notification updates.

**Firebase project:** `bolkirana-market-2026`

**Firestore region:** `nam5` (verified from the live database metadata; the earlier `asia-south1` note was inaccurate)

Both browser experiences use the same cloud backend.

The v1.1.4 Android applications are also configured to connect to this Firebase project over HTTPS.

### Local Docker Application

The repository also includes a local backend:

- Express 5
- Node.js 22
- SQLite
- SQLite WAL mode
- Server-Sent Events for local real-time updates
- Persistent Docker volume

Local Docker mode is intended for local development, demonstration, and hackathon evaluation.

It is separate from the Firebase cloud database. Data created in local SQLite mode is not automatically synchronized with the public Firebase application.

---

## Database Structure

The Firebase application uses Cloud Firestore collections for the major product entities:

- `users`
- `stores`
- `products`
- `orders`
- `order_events`
- `receipts`
- `customer_responses`
- `payments`
- `notifications`
- `udhaar_ledger`

Order records preserve product names, quantities, and price snapshots so that historical receipts are not changed when current product prices are updated.

Important order transitions are recorded for traceability.

Access is restricted through Firestore security rules according to the authenticated user and their role.

---

## Payment Workflow

### Cash on Delivery / Pay at Pickup

- Payment starts as unpaid.
- The shopkeeper records collection.
- The payment is marked verified with the responsible shopkeeper and timestamp.

### UPI

- The shopkeeper configures a UPI ID.
- The customer receives payment instructions.
- The customer can indicate that payment was sent.
- The payment moves to pending verification.
- The shopkeeper manually verifies receipt.

A customer cannot mark their own payment as verified.

**Important:** Automatic payment-gateway webhooks and automated UPI verification are not currently enabled.

---

## Technology Stack

| Area | Technology |
|---|---|
| Web Application | React, TypeScript, Vite |
| Mobile Applications | React Native, Expo, Expo Router |
| Styling | CSS |
| Cloud Hosting | Firebase Hosting |
| Authentication | Firebase Authentication |
| Cloud Database | Cloud Firestore |
| Local Backend | Node.js, Express |
| Local Database | SQLite |
| Android Build | Gradle, Android SDK |
| Version Control | Git and GitHub |
| Voice Input | Browser Web Speech API and Expo Speech Recognition |
| Text-to-Speech | Browser speech synthesis and Expo Speech |

---

## Run Locally Using Docker

### Requirements

- Docker Desktop
- Git

### 1. Clone the repository

```bash
git clone https://github.com/ASKCODER15/BolKirana.git
cd BolKirana
```

### 2. Start the application

```bash
docker compose up --build -d
```

### 3. Open the application

```text
http://localhost:3000
```

### 4. Check backend health

```text
http://localhost:3000/api/health
```

### 5. Stop the application

```bash
docker compose down
```

The local Docker setup uses the configured persistent volume for SQLite data. Do not use `docker compose down -v` unless you intentionally want to remove the associated volumes.

---

## Testing and Verification

The reported project verification includes:

| Check | Reported Result |
|---|---|
| Root TypeScript check | Passed |
| Mobile TypeScript check | Passed |
| Automated test suites | 19/19 passed locally and in GitHub Actions |
| Live Firebase cross-client E2E tests | 10/10 passed |
| Production web build | Passed |
| Docker configuration and image build | Passed |
| Customer APK signature verification | Passed |
| Shopkeeper APK signature verification | Passed |
| GitHub v1.1.1 release | Published |

The live Firebase E2E tests covered registration, store discovery, order placement, customer/shopkeeper access isolation, receipt proposals, customer replies, payment verification, fulfillment, and notifications.


### Multilingual Voice Ordering

The web, Android, and Express parser paths share the same phrase rules for Hindi, Marathi, Hinglish, English, Tamil, Telugu, Kannada, and Malayalam product names, quantities, and common grocery synonyms. Mixed examples such as "दो kilo atta aur one packet milk" are parsed as one multi-item request without asking the customer to switch languages mid-sentence.

The speech-recognition service still produces the transcript first. On Android, the customer chooses the language they speak most; whether the phone's speech-recognition engine captures every code-switched word correctly depends on the installed recognition service and must be verified on a physical device.

### Order Saving and Cloud Connection

In Firebase mode, customer checkout rechecks product availability and prices in Firestore, then saves the order, payment record, order event, and shopkeeper notification in one Firestore batch. The shopkeeper app listens to the store's orders and notifications in real time. The mobile Profile screen includes a live Firestore connection check that reads the signed-in user's own profile.

The website defaults to the existing `bolkirana-market-2026` Firebase project when no Vite Firebase overrides are supplied. Local Express + SQLite remains a separate demo backend; it is not the same database as cloud Firestore.

### Android Testing Disclosure

The v1.1.4 APKs were built and their package IDs, version numbers, HTTPS configuration, and signatures were verified.

Physical Android installation, microphone interaction, native speech recognition, and Google Sign-In have not yet been independently verified on a physical device. Google Sign-In is implemented in code, but do not treat it as device-tested until a real Android sign-in succeeds.

The published v1.1.4 APKs are internal sideloading builds, not Play Store releases. They were built from `main` commit `db854fd1f00bf284a3b334e21d2f0d8cf2d4c4b5` with Android versionName 1.1.4 and versionCode 7, so they install as an update over earlier builds. This release also includes the Dukaan authentication and account-setup recovery fix. Package IDs, version numbers, Firebase backend configuration and APK signatures were verified before attaching them to the GitHub release. Physical-device installation and sign-in testing are still pending.

---

## Current Limitations

- Automatic Razorpay/Cashfree payment verification is not enabled.
- Automated WhatsApp and SMS notifications are not enabled.
- Background Firebase push notifications are not configured.
- Physical Android microphone and speech-recognition testing remains pending.
- Advanced generative AI negotiation and financial forecasting are not implemented.
- Local SQLite data and cloud Firestore data are separate.

These limitations are documented rather than presented as completed functionality.

---

## Project Releases

| Version | Description |
|---|---|
| v1.0.1 | Initial Android applications using Express and SQLite |
| v1.1.0 | Android Firebase migration |
| v1.1.3 | Customer and Dukaan branding, redesigned authentication UI, native Google Sign-In implementation, Firebase configuration, and prototype downloads |
| v1.1.4 | Dukaan authentication and account-setup recovery fix, Android versionCode 7, and refreshed Customer/Dukaan APKs |

Latest release: [BolKirana v1.1.4](https://github.com/ASKCODER15/BolKirana/releases/tag/v1.1.4)

---

## Project Vision

BolKirana is built around a simple idea:

People should not have to change how they communicate just to use digital services.

By connecting neighbourhood stores and households through local languages, voice interaction, and a shared digital workflow, we aim to make technology more accessible to the businesses that already power everyday Indian life.

**BolKirana — Local shops, local languages, one simpler way to do business.**
