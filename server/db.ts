import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export type UserRole = 'CUSTOMER' | 'SHOPKEEPER';
export type FulfillmentType = 'PICKUP' | 'DELIVERY';
export type OrderSource = 'VOICE' | 'TEXT' | 'MANUAL' | 'RATION';
export type OrderStatus =
  | 'PENDING'
  | 'PENDING_STORE_REVIEW'
  | 'AWAITING_CUSTOMER_CONFIRMATION'
  | 'PROPOSAL_SENT'
  | 'CONFIRMED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'OUT_FOR_DELIVERY'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';

export type PaymentMethodType =
  | 'CASH_ON_DELIVERY'
  | 'PAY_AT_PICKUP'
  | 'UPI'
  | 'UDHAAR';

export type StructuredPaymentStatus =
  | 'UNPAID'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED_PAID'
  | 'REFUNDED';

export type CustomerResponseType =
  | 'CONFIRM_ORDER'
  | 'ACCEPT_PROPOSED_CHANGES'
  | 'REQUEST_CHANGES'
  | 'CANCEL_ORDER';

export type InventoryMovementReason =
  | 'MANUAL_ADJUSTMENT'
  | 'ORDER_RESERVED'
  | 'ORDER_COMPLETED'
  | 'ORDER_RELEASED'
  | 'VENDOR_PURCHASE';

export const DEMO_PAYMENT_METHODS = [
  'Pay at Pickup (Demo)',
  'Cash on Delivery (Demo)',
  'UPI Marked Paid (Demo)',
  'Cash Paid (Demo)',
  'Udhaar / Khata (Demo)',
] as const;

export function inrToPaise(inr: number): number {
  if (!Number.isFinite(inr) || inr < 0) return 0;
  return Math.round(inr * 100);
}

export function paiseToInr(paise: number): number {
  return Math.round(paise) / 100;
}

export function computeLineTotalPaise(quantity: number, unitPricePaise: number): number {
  const safeQty = Math.max(0, Number(quantity) || 0);
  const safePrice = Math.max(0, Math.round(Number(unitPricePaise) || 0));
  return Math.round(safeQty * safePrice);
}

export function formatPaiseInr(paise: number): string {
  const inr = paiseToInr(paise);
  return Number.isInteger(inr) ? `₹${inr.toLocaleString('en-IN')}` : `₹${inr.toFixed(2)}`;
}

export function canTransitionOrderStatus(
  current: OrderStatus,
  next: OrderStatus,
  fulfillmentType: FulfillmentType
): boolean {
  if (current === next) return false;
  switch (current) {
    case 'PENDING':
      return next === 'ACCEPTED' || next === 'REJECTED' || next === 'CANCELLED';
    case 'PENDING_STORE_REVIEW':
      return (
        next === 'AWAITING_CUSTOMER_CONFIRMATION' ||
        next === 'PROPOSAL_SENT' ||
        next === 'ACCEPTED' ||
        next === 'REJECTED' ||
        next === 'CANCELLED'
      );
    case 'AWAITING_CUSTOMER_CONFIRMATION':
    case 'PROPOSAL_SENT':
      return (
        next === 'CONFIRMED' ||
        next === 'PENDING_STORE_REVIEW' ||
        next === 'PROPOSAL_SENT' ||
        next === 'REJECTED' ||
        next === 'CANCELLED'
      );
    case 'CONFIRMED':
    case 'ACCEPTED':
      return next === 'PREPARING' || next === 'CANCELLED';
    case 'PREPARING':
      return next === 'READY_FOR_PICKUP' || next === 'CANCELLED';
    case 'READY_FOR_PICKUP':
      return fulfillmentType === 'DELIVERY'
        ? next === 'OUT_FOR_DELIVERY' || next === 'COMPLETED'
        : next === 'COMPLETED';
    case 'OUT_FOR_DELIVERY':
      return next === 'COMPLETED';
    case 'COMPLETED':
    case 'REJECTED':
    case 'CANCELLED':
      return false;
  }
}

export function resolveDbPath(): string {
  if (process.env.BOLKIRANA_DB_PATH) {
    return process.env.BOLKIRANA_DB_PATH;
  }
  const dataDir = path.resolve(process.cwd(), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'bolkirana.sqlite');
}

export function createDatabase(dbPath?: string): DatabaseSync {
  const resolved = dbPath ?? resolveDbPath();
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  ensureProductUpgradeColumns(db);
  seedIfEmpty(db);
  ensureMarathiAliasesAndUdhaarSeed(db);
  return db;
}

function safeAddColumn(db: DatabaseSync, table: string, colDef: string): void {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
  } catch {
    // Column already exists on upgraded database
  }
}

function ensureProductUpgradeColumns(db: DatabaseSync): void {
  safeAddColumn(db, 'users', "email TEXT DEFAULT ''");
  safeAddColumn(db, 'users', "password_hash TEXT DEFAULT ''");
  safeAddColumn(db, 'users', "store_id TEXT DEFAULT ''");
  safeAddColumn(db, 'users', "account_status TEXT NOT NULL DEFAULT 'ACTIVE'");

  safeAddColumn(db, 'shops', "owner_id TEXT DEFAULT ''");
  safeAddColumn(db, 'shops', "upi_id TEXT NOT NULL DEFAULT ''");
  safeAddColumn(db, 'shops', "opening_hours TEXT NOT NULL DEFAULT '7:00 AM - 10:00 PM'");
  safeAddColumn(db, 'shops', "service_area TEXT NOT NULL DEFAULT 'Within 2 km'");

  safeAddColumn(db, 'orders', 'delivery_charge_paise INTEGER NOT NULL DEFAULT 0');
  safeAddColumn(db, 'orders', "proposal_note TEXT NOT NULL DEFAULT ''");
  safeAddColumn(db, 'orders', "rejection_reason TEXT NOT NULL DEFAULT ''");
  safeAddColumn(db, 'orders', 'revision_count INTEGER NOT NULL DEFAULT 0');
  safeAddColumn(db, 'orders', "proposed_items_json TEXT NOT NULL DEFAULT ''");
  safeAddColumn(db, 'orders', 'is_demo INTEGER NOT NULL DEFAULT 1');
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL,
      distance_text TEXT NOT NULL DEFAULT '200 m',
      prep_time_minutes INTEGER NOT NULL DEFAULT 15,
      phone TEXT NOT NULL,
      latitude REAL,
      longitude REAL,
      rating REAL NOT NULL DEFAULT 4.7,
      pickup_enabled INTEGER NOT NULL DEFAULT 1,
      delivery_enabled INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK(role IN ('CUSTOMER', 'SHOPKEEPER')),
      display_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      preferred_language TEXT NOT NULL DEFAULT 'HINGLISH',
      preferred_shop_id TEXT NOT NULL,
      delivery_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      local_name TEXT NOT NULL DEFAULT '',
      aliases TEXT NOT NULL DEFAULT '',
      brand TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Staples',
      unit TEXT NOT NULL DEFAULT 'kg',
      price_paise INTEGER NOT NULL,
      stock_quantity REAL NOT NULL DEFAULT 0,
      reserved_quantity REAL NOT NULL DEFAULT 0,
      low_stock_threshold REAL NOT NULL DEFAULT 5,
      is_available INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_products_shop ON products(shop_id);

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL UNIQUE,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      shop_name TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      delivery_address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      fulfillment_type TEXT NOT NULL CHECK(fulfillment_type IN ('PICKUP', 'DELIVERY')),
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      customer_note TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'MANUAL',
      subtotal_paise INTEGER NOT NULL,
      total_paise INTEGER NOT NULL,
      estimated_prep_minutes INTEGER NOT NULL DEFAULT 15,
      stock_reserved INTEGER NOT NULL DEFAULT 0,
      stock_deducted INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT UNIQUE,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_orders_shop ON orders(shop_id);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      product_name_snapshot TEXT NOT NULL,
      unit_snapshot TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price_paise_snapshot INTEGER NOT NULL,
      line_total_paise INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      previous_status TEXT NOT NULL,
      new_status TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(order_id);

    CREATE TABLE IF NOT EXISTS inventory_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      change_quantity REAL NOT NULL,
      reason TEXT NOT NULL,
      related_order_id TEXT,
      vendor_purchase_id INTEGER,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inv_movements_shop ON inventory_movements(shop_id);

    CREATE TABLE IF NOT EXISTS customer_budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_id TEXT NOT NULL,
      month TEXT NOT NULL,
      budget_limit_paise INTEGER NOT NULL,
      previous_month_spent_paise INTEGER NOT NULL DEFAULT 524000,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(customer_id, month)
    );

    CREATE TABLE IF NOT EXISTS ration_plans (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL UNIQUE,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      schedule_day INTEGER NOT NULL DEFAULT 5,
      fulfillment_type TEXT NOT NULL DEFAULT 'PICKUP',
      is_paused INTEGER NOT NULL DEFAULT 0,
      requires_approval INTEGER NOT NULL DEFAULT 1,
      next_run_label TEXT NOT NULL DEFAULT '5 Dec 2026',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ration_plan_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ration_plan_id TEXT NOT NULL REFERENCES ration_plans(id) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit TEXT NOT NULL,
      is_included INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      contact_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      market_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      vendor_id TEXT,
      vendor_name TEXT,
      type TEXT NOT NULL CHECK(type IN ('VENDOR_PURCHASE', 'OPERATIONAL_EXPENSE')),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount_paise INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      expense_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_expenses_shop ON expenses(shop_id);

    CREATE TABLE IF NOT EXISTS assistant_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS udhaar_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('CHARGE', 'PAYMENT')),
      amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
      related_order_id TEXT,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_udhaar_shop_cust ON udhaar_ledger(shop_id, customer_id);

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('CUSTOMER', 'SHOPKEEPER')),
      store_id TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

    CREATE TABLE IF NOT EXISTS order_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id);

    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      order_number TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      shop_name TEXT NOT NULL,
      shop_address TEXT NOT NULL DEFAULT '',
      shop_phone TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL,
      items_snapshot_json TEXT NOT NULL,
      subtotal_paise INTEGER NOT NULL,
      delivery_charge_paise INTEGER NOT NULL DEFAULT 0,
      final_amount_paise INTEGER NOT NULL,
      payment_method TEXT NOT NULL,
      status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_receipts_order ON receipts(order_id);

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      payment_method TEXT NOT NULL,
      expected_amount_paise INTEGER NOT NULL,
      payment_status TEXT NOT NULL CHECK(payment_status IN ('UNPAID', 'PENDING_VERIFICATION', 'VERIFIED_PAID', 'REFUNDED')),
      upi_id TEXT NOT NULL DEFAULT '',
      gateway_reference TEXT NOT NULL DEFAULT '',
      customer_marked_sent_at TEXT,
      verified_by TEXT,
      verified_at TEXT,
      refund_status TEXT NOT NULL DEFAULT 'NONE',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_payments_shop ON payments(shop_id);
    CREATE INDEX IF NOT EXISTS idx_payments_customer ON payments(customer_id);

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_user_id TEXT NOT NULL DEFAULT '',
      recipient_shop_id TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'ORDER',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(recipient_user_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_shop ON notifications(recipient_shop_id);

    CREATE TABLE IF NOT EXISTS customer_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      receipt_id TEXT NOT NULL DEFAULT '',
      customer_id TEXT NOT NULL,
      response_type TEXT NOT NULL CHECK(response_type IN ('CONFIRM_ORDER', 'ACCEPT_PROPOSED_CHANGES', 'REQUEST_CHANGES', 'CANCEL_ORDER')),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_customer_responses_order ON customer_responses(order_id);
  `);
}

function seedIfEmpty(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM shops').get() as { cnt: number };
  if (row.cnt > 0) return;

  runInTransaction(db, () => {
    const now = Date.now();
    const hour = 3_600_000;
    const day = 86_400_000;
    const iso = (ms: number) => new Date(ms).toISOString();
    const nowIso = iso(now);
    const currentMonth = new Date(now).toISOString().slice(0, 7);

    const insertShop = db.prepare(`
      INSERT INTO shops (id, name, owner_name, description, address, distance_text, prep_time_minutes, phone, latitude, longitude, rating, pickup_enabled, delivery_enabled, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertShop.run(
      'store_sharma',
      'Sharma Kirana & General Store',
      'Ramesh Sharma',
      'Neighbourhood staples, atta, fresh Amul dairy & spices (Demo Store)',
      'Shop 12, Shastri Nagar Main Market',
      '180 m',
      12,
      '+91 98112 45890 (Demo)',
      28.6692,
      77.1812,
      4.8,
      1,
      1
    );
    insertShop.run(
      'store_gupta',
      'Gupta Provision Mart',
      'Suresh Gupta',
      'Bulk grains, lentils & puja essentials — counter pickup only (Demo Store)',
      'B-44, Patel Chowk Corner',
      '420 m',
      15,
      '+91 98730 11234 (Demo)',
      28.6715,
      77.1841,
      4.6,
      1,
      0
    );
    insertShop.run(
      'store_patel',
      'Patel Daily Needs & Dairy',
      'Kiran Patel',
      'Morning milk, paneer, bread & snacks (Demo Store)',
      'Near Hanuman Mandir, Sector 4',
      '650 m',
      18,
      '+91 97114 99821 (Demo)',
      28.6661,
      77.1864,
      4.7,
      1,
      1
    );

    const insertUser = db.prepare(`
      INSERT INTO users (id, role, display_name, phone, preferred_language, preferred_shop_id, delivery_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertUser.run(
      'cust_ananya',
      'CUSTOMER',
      'Ananya Verma',
      '+91 98105 77112 (Demo)',
      'HINGLISH',
      'store_sharma',
      'Flat 302, Green Park Residency, Shastri Nagar',
      nowIso
    );
    insertUser.run(
      'cust_priya',
      'CUSTOMER',
      'Priya Verma (Demo)',
      '+91 98105 77119 (Demo)',
      'HINDI',
      'store_sharma',
      'Flat 104, Shastri Enclave',
      nowIso
    );
    insertUser.run(
      'shop_ramesh',
      'SHOPKEEPER',
      'Ramesh Sharma',
      '+91 98112 45890 (Demo)',
      'HINGLISH',
      'store_sharma',
      'Shop 12, Shastri Nagar Main Market',
      nowIso
    );

    const baseProducts: Array<[string, string, string, string, string, string, number, number, number]> = [
      ['p_rice', 'Basmati Rice', 'बासमती चावल', 'chawal,rice,basmati,चावल', 'Grains & Rice', 'kg', 7500, 28, 10],
      ['p_sugar', 'Refined Sugar', 'चीनी', 'chini,sugar,shakkar,चीनी', 'Staples', 'kg', 4600, 22, 8],
      ['p_dal', 'Toor Dal (Arhar)', 'अरहर दाल', 'dal,toor dal,arhar dal,दाल', 'Pulses', 'kg', 15000, 6.5, 8],
      ['p_maggi', 'Maggi Masala Noodles', 'मैगी नूडल्स', 'maggi,maggie,noodles,मैगी', 'Instant Food', 'packet', 1400, 48, 15],
      ['p_milk', 'Amul Taaza Milk (500ml)', 'अमूल दूध', 'doodh,milk,amul,packet,दूध', 'Dairy', 'packet', 2800, 16, 10],
      ['p_atta', 'Aashirvaad Whole Wheat Atta', 'आशीर्वाद आटा', 'atta,aata,wheat flour,aashirvaad,आटा', 'Flours', 'kg', 4800, 45, 15],
      ['p_oil', 'Fortune Mustard Oil', 'सरसों का तेल', 'tel,oil,mustard oil,sarson,fortune,तेल', 'Cooking Oil', 'litre', 16500, 7, 8],
      ['p_tea', 'Tata Tea Gold (250g)', 'टाटा चाय पत्ती', 'chai,chai patti,tea,tata tea,चाय', 'Beverages', 'packet', 14500, 14, 5],
      ['p_salt', 'Tata Salt', 'टाटा नमक', 'namak,salt,tata salt,नमक', 'Staples', 'packet', 2800, 35, 10],
      ['p_ghee', 'Amul Pure Desi Ghee', 'देसी घी', 'ghee,desi ghee,amul ghee,घी', 'Dairy', '500ml jar', 31500, 4, 5],
      ['p_poha', 'Thick Poha', 'पोहा', 'poha,chivda,पोहा', 'Breakfast', 'kg', 5800, 18, 6],
      ['p_haldi', 'Everest Haldi Powder (200g)', 'हल्दी पाउडर', 'haldi,turmeric,हल्दी', 'Spices', 'packet', 6400, 20, 6],
      ['p_paneer', 'Fresh Malai Paneer (200g)', 'पनीर', 'paneer,malai paneer,पनीर', 'Dairy', 'packet', 9200, 5, 6],
      ['p_biscuit', 'Parle-G Family Pack', 'पारले-जी बिस्कुट', 'biscuit,parle,parle g,बिस्कुट', 'Snacks', 'packet', 2500, 32, 10],
      ['p_besan', 'Rajdhani Besan (500g)', 'बेसन', 'besan,gram flour,बेसन', 'Flours', 'packet', 5500, 15, 5],
      ['p_surf', 'Surf Excel Quick Wash (1kg)', 'सर्फ एक्सेल', 'surf,detergent,washing powder,सर्फ', 'Household', 'packet', 13800, 9, 5],
    ];

    const insertProd = db.prepare(`
      INSERT INTO products (id, shop_id, name, local_name, aliases, category, unit, price_paise, stock_quantity, reserved_quantity, low_stock_threshold, is_available, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    for (const [id, name, localName, aliases, cat, unit, price, stock, low] of baseProducts) {
      // Reserve quantities matching active demo orders in Sharma Kirana (ord_demo_1 & ord_demo_2)
      let reserved = 0;
      if (id === 'p_rice') reserved = 2;
      if (id === 'p_milk') reserved = 2;
      if (id === 'p_poha') reserved = 1;
      if (id === 'p_haldi') reserved = 1;
      if (id === 'p_atta') reserved = 5;
      if (id === 'p_tea') reserved = 1;
      if (id === 'p_biscuit') reserved = 4;

      insertProd.run(id, 'store_sharma', name, localName, aliases, cat, unit, price, stock, reserved, low, nowIso, nowIso);
      const guptaPrice = price + (price > 10000 ? -200 : 100);
      insertProd.run(`g_${id}`, 'store_gupta', name, localName, aliases, cat, unit, guptaPrice, stock + 4, 0, low, nowIso, nowIso);
      const patelPrice = price + (price > 10000 ? 200 : 0);
      insertProd.run(`pt_${id}`, 'store_patel', name, localName, aliases, cat, unit, patelPrice, stock + 2, 0, low, nowIso, nowIso);
    }

    const insertOrder = db.prepare(`
      INSERT INTO orders (id, order_number, shop_id, shop_name, customer_id, customer_name, customer_phone, delivery_address, status, fulfillment_type, payment_method, payment_status, customer_note, source, subtotal_paise, total_paise, estimated_prep_minutes, stock_reserved, stock_deducted, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertItem = db.prepare(`
      INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertHist = db.prepare(`
      INSERT INTO order_status_history (order_id, previous_status, new_status, changed_by, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const seedOrders: Array<{
      id: string;
      num: string;
      customerId: string;
      customerName: string;
      phone: string;
      addr: string;
      status: OrderStatus;
      fulfillment: FulfillmentType;
      payMethod: string;
      payStatus: string;
      source: OrderSource;
      note: string;
      ts: number;
      reserved: number;
      deducted: number;
      items: Array<[string, string, string, number, number]>;
    }> = [
      {
        id: 'ord_demo_1',
        num: 'BK-1041',
        customerId: 'cust_ananya',
        customerName: 'Ananya Verma',
        phone: '+91 98105 77112 (Demo)',
        addr: 'Flat 302, Green Park Residency',
        status: 'READY_FOR_PICKUP',
        fulfillment: 'PICKUP',
        payMethod: 'Pay at Pickup (Demo)',
        payStatus: 'Pay at Pickup (Demo)',
        source: 'VOICE',
        note: 'Doodh fresh packet dena',
        ts: now - 2 * hour,
        reserved: 1,
        deducted: 0,
        items: [
          ['p_rice', 'Basmati Rice', 'kg', 2, 7500],
          ['p_milk', 'Amul Taaza Milk (500ml)', 'packet', 2, 2800],
          ['p_poha', 'Thick Poha', 'kg', 1, 5800],
          ['p_haldi', 'Everest Haldi Powder (200g)', 'packet', 1, 6400],
        ],
      },
      {
        id: 'ord_demo_2',
        num: 'BK-1042',
        customerId: 'cust_amitabh',
        customerName: 'Amitabh Joshi (Demo)',
        phone: '+91 98201 33490 (Demo)',
        addr: 'House 18, Shastri Nagar',
        status: 'PREPARING',
        fulfillment: 'PICKUP',
        payMethod: 'UPI Marked Paid (Demo)',
        payStatus: 'Paid via UPI (Demo)',
        source: 'TEXT',
        note: '',
        ts: now - 1 * hour,
        reserved: 1,
        deducted: 0,
        items: [
          ['p_atta', 'Aashirvaad Whole Wheat Atta', 'kg', 5, 4800],
          ['p_tea', 'Tata Tea Gold (250g)', 'packet', 1, 14500],
          ['p_biscuit', 'Parle-G Family Pack', 'packet', 4, 2500],
        ],
      },
      {
        id: 'ord_demo_3',
        num: 'BK-1043',
        customerId: 'cust_sunita',
        customerName: 'Sunita Devi (Demo)',
        phone: '+91 99102 88412 (Demo)',
        addr: 'B-14, Shastri Nagar',
        status: 'PENDING',
        fulfillment: 'DELIVERY',
        payMethod: 'Cash on Delivery (Demo)',
        payStatus: 'Cash on Delivery (Demo)',
        source: 'VOICE',
        note: 'Gate par call kar dena',
        ts: now - 20 * 60_000,
        reserved: 0,
        deducted: 0,
        items: [
          ['p_sugar', 'Refined Sugar', 'kg', 2, 4600],
          ['p_dal', 'Toor Dal (Arhar)', 'kg', 1, 15000],
        ],
      },
      {
        id: 'ord_demo_4',
        num: 'BK-1038',
        customerId: 'cust_ananya',
        customerName: 'Ananya Verma',
        phone: '+91 98105 77112 (Demo)',
        addr: 'Flat 302, Green Park Residency',
        status: 'COMPLETED',
        fulfillment: 'PICKUP',
        payMethod: 'UPI Marked Paid (Demo)',
        payStatus: 'Paid via UPI (Demo)',
        source: 'VOICE',
        note: '',
        ts: now - 1 * day,
        reserved: 0,
        deducted: 1,
        items: [
          ['p_rice', 'Basmati Rice', 'kg', 5, 7500],
          ['p_oil', 'Fortune Mustard Oil', 'litre', 2, 16500],
          ['p_ghee', 'Amul Pure Desi Ghee', '500ml jar', 1, 31500],
          ['p_maggi', 'Maggi Masala Noodles', 'packet', 8, 1400],
        ],
      },
      {
        id: 'ord_demo_5',
        num: 'BK-1035',
        customerId: 'cust_vikram',
        customerName: 'Vikram Mehta (Demo)',
        phone: '+91 98991 55421 (Demo)',
        addr: 'C-9, Model Town',
        status: 'COMPLETED',
        fulfillment: 'PICKUP',
        payMethod: 'Cash Paid (Demo)',
        payStatus: 'Paid via Cash (Demo)',
        source: 'MANUAL',
        note: '',
        ts: now - 2 * day,
        reserved: 0,
        deducted: 1,
        items: [
          ['p_atta', 'Aashirvaad Whole Wheat Atta', 'kg', 10, 4800],
          ['p_dal', 'Toor Dal (Arhar)', 'kg', 2, 15000],
          ['p_besan', 'Rajdhani Besan (500g)', 'packet', 2, 5500],
        ],
      },
      {
        id: 'ord_demo_6',
        num: 'BK-1031',
        customerId: 'cust_ananya',
        customerName: 'Ananya Verma',
        phone: '+91 98105 77112 (Demo)',
        addr: 'Flat 302, Green Park Residency',
        status: 'COMPLETED',
        fulfillment: 'PICKUP',
        payMethod: 'UPI Marked Paid (Demo)',
        payStatus: 'Paid via UPI (Demo)',
        source: 'RATION',
        note: 'Monthly ration approved',
        ts: now - 4 * day,
        reserved: 0,
        deducted: 1,
        items: [
          ['p_rice', 'Basmati Rice', 'kg', 10, 7500],
          ['p_sugar', 'Refined Sugar', 'kg', 5, 4600],
          ['p_surf', 'Surf Excel Quick Wash (1kg)', 'packet', 2, 13800],
          ['p_paneer', 'Fresh Malai Paneer (200g)', 'packet', 4, 9200],
        ],
      },
    ];

    for (const o of seedOrders) {
      const subtotal = o.items.reduce((acc, [, , , q, p]) => acc + computeLineTotalPaise(q, p), 0);
      const tsIso = iso(o.ts);
      insertOrder.run(
        o.id,
        o.num,
        'store_sharma',
        'Sharma Kirana & General Store',
        o.customerId,
        o.customerName,
        o.phone,
        o.addr,
        o.status,
        o.fulfillment,
        o.payMethod,
        o.payStatus,
        o.note,
        o.source,
        subtotal,
        subtotal,
        12,
        o.reserved,
        o.deducted,
        tsIso,
        tsIso
      );
      for (const [pid, pname, unit, qty, price] of o.items) {
        insertItem.run(o.id, pid, pname, unit, qty, price, computeLineTotalPaise(qty, price));
      }
      insertHist.run(o.id, 'PENDING', o.status, 'DEMO_SEED', 'Seeded demo order', tsIso);
    }

    // Ration Plan for Ananya
    db.prepare(`
      INSERT INTO ration_plans (id, customer_id, shop_id, schedule_day, fulfillment_type, is_paused, requires_approval, next_run_label, created_at, updated_at)
      VALUES ('rp_ananya', 'cust_ananya', 'store_sharma', 5, 'PICKUP', 0, 1, '5 Dec 2026', ?, ?)
    `).run(nowIso, nowIso);

    const insertRationItem = db.prepare(`
      INSERT INTO ration_plan_items (ration_plan_id, product_id, quantity, unit, is_included)
      VALUES ('rp_ananya', ?, ?, ?, 1)
    `);
    const defaultRation: Array<[string, number, string]> = [
      ['p_atta', 10, 'kg'],
      ['p_rice', 5, 'kg'],
      ['p_dal', 2, 'kg'],
      ['p_sugar', 3, 'kg'],
      ['p_oil', 2, 'litre'],
      ['p_tea', 1, 'packet'],
      ['p_salt', 2, 'packet'],
    ];
    for (const [pid, qty, unit] of defaultRation) {
      insertRationItem.run(pid, qty, unit);
    }

    // Budget for Ananya
    db.prepare(`
      INSERT INTO customer_budgets (customer_id, month, budget_limit_paise, previous_month_spent_paise, created_at, updated_at)
      VALUES ('cust_ananya', ?, 600000, 524000, ?, ?)
    `).run(currentMonth, nowIso, nowIso);

    // Vendors
    const insertVendor = db.prepare(`
      INSERT INTO vendors (id, shop_id, name, category, contact_name, phone, market_note, created_at)
      VALUES (?, 'store_sharma', ?, ?, ?, ?, ?, ?)
    `);
    insertVendor.run('v_agrawal', 'Agrawal Grain Mandi', 'Grains, Rice & Pulses', 'Mohan Agrawal', '+91 98110 22334 (Demo)', 'Naya Bazar Wholesale', nowIso);
    insertVendor.run('v_amul', 'Amul Dairy Distributor', 'Dairy & Ghee', 'Rajesh Yadav', '+91 98711 44556 (Demo)', 'Sector 2 Depot', nowIso);
    insertVendor.run('v_fmcg', 'Bharat FMCG Agency', 'Packaged Foods & Soaps', 'Vikash Jain', '+91 99100 66778 (Demo)', 'Okhla Phase 1', nowIso);

    // Expenses
    const insertExpense = db.prepare(`
      INSERT INTO expenses (shop_id, vendor_id, vendor_name, type, category, description, amount_paise, notes, expense_date, created_at)
      VALUES ('store_sharma', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertExpense.run('v_agrawal', 'Agrawal Grain Mandi', 'VENDOR_PURCHASE', 'Inventory Restock', '50kg Basmati Rice & Dal Stock', 420000, 'Invoice #AG-402 paid via NEFT (Demo)', iso(now - 2 * day), iso(now - 2 * day));
    insertExpense.run('v_amul', 'Amul Dairy Distributor', 'VENDOR_PURCHASE', 'Dairy Supply', 'Daily Amul Milk & Paneer Crate', 135000, 'Morning crate delivery (Demo)', iso(now - 5 * hour), iso(now - 5 * hour));
    insertExpense.run(null, null, 'OPERATIONAL_EXPENSE', 'Utilities', 'Shop Electricity & Cold Storage', 68000, 'Monthly meter reading (Demo)', iso(now - 3 * day), iso(now - 3 * day));
  });
}

function ensureMarathiAliasesAndUdhaarSeed(db: DatabaseSync): void {
  const marathiAliasMap: Record<string, string> = {
    p_rice: 'तांदूळ,tandul,tandool,bhat',
    p_sugar: 'साखर,sakhar',
    p_dal: 'तूर डाळ,tur dal,toor daal,डाळ',
    p_maggi: 'मॅगी,maggi',
    p_milk: 'दूध,doodh,dudh',
    p_atta: 'गहू पीठ,पीठ,pith,peeth,kanik,कणिक',
    p_oil: 'मोहरी तेल,तेल,mohri tel,tel',
    p_tea: 'चहा,चहा पावडर,chaha,chaha powder',
    p_salt: 'मीठ,mith,meeth',
    p_ghee: 'तूप,tup,toop,sajuk tup',
    p_poha: 'पोहे,pohe',
    p_haldi: 'हळद,halad',
    p_paneer: 'पनीर,paneer',
    p_biscuit: 'बिस्कीट,biskit',
    p_besan: 'बेसन,besan',
    p_surf: 'सर्फ,धुण्याची पावडर,surf',
  };

  runInTransaction(db, () => {
    const products = db.prepare('SELECT id, aliases FROM products').all() as Array<{ id: string; aliases: string }>;
    const upd = db.prepare('UPDATE products SET aliases = ? WHERE id = ?');
    for (const p of products) {
      const baseKey = p.id.replace(/^(g_|pt_)/, '');
      const extra = marathiAliasMap[baseKey];
      if (extra && !p.aliases.includes(extra.split(',')[0])) {
        upd.run(`${p.aliases},${extra}`, p.id);
      }
    }

    const udhaarCount = (db.prepare('SELECT COUNT(*) as c FROM udhaar_ledger').get() as { c: number }).c;
    if (udhaarCount === 0) {
      const now = Date.now();
      const day = 86_400_000;
      const ins = db.prepare(`
        INSERT INTO udhaar_ledger (shop_id, customer_id, customer_name, entry_type, amount_paise, related_order_id, note, created_at)
        VALUES ('store_sharma', ?, ?, ?, ?, NULL, ?, ?)
      `);
      ins.run('cust_ananya', 'Ananya Verma', 'CHARGE', 42000, 'Weekly staples on khata (Demo)', new Date(now - 5 * day).toISOString());
      ins.run('cust_ananya', 'Ananya Verma', 'PAYMENT', 20000, 'Partial cash repayment at counter (Demo)', new Date(now - 2 * day).toISOString());
      ins.run('cust_sunita', 'Sunita Devi (Demo)', 'CHARGE', 18500, 'Milk & sugar monthly khata (Demo)', new Date(now - 3 * day).toISOString());
    }
  });
}
