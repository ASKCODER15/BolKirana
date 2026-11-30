import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  createDatabase,
  runInTransaction,
  computeLineTotalPaise,
  canTransitionOrderStatus,
  inrToPaise,
  DEMO_PAYMENT_METHODS,
  type FulfillmentType,
  type OrderSource,
  type OrderStatus,
  type UserRole,
} from './db.js';
import {
  interpretGroceryOrder,
  interpretStockCommandOffline,
  interpretExpenseCommandOffline,
  interpretShopkeeperOrderCommand,
  interpretShopkeeperVoiceCommand,
  buildSmartBudgetAutoPlan,
  answerShopkeeperAssistantOffline,
  MAX_TRANSCRIPT_LENGTH,
  type ProductRow,
  type VendorRow,
  type ShopInsightsSnapshot,
} from './nlp.js';
import { registerProductRoutes } from './productRoutes.js';
import { summarizeCompletedRevenue } from './revenue.js';

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'https://bolkirana-market-2026.web.app',
  'https://bolkirana-market-2026.firebaseapp.com',
];

const ALLOWED_PAYMENT_STATUSES = new Set([
  'Pay at Pickup (Demo)',
  'Cash on Delivery (Demo)',
  'UPI Marked Paid (Demo)',
  'Cash Paid (Demo)',
  'Udhaar / Khata (Demo)',
  'Paid via UPI (Demo)',
  'Paid via Cash (Demo)',
]);

const MAX_NOTE_LENGTH = 300;
const MAX_DESCRIPTION_LENGTH = 200;

export function createBoundedRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
  message: string;
}) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const maxKeys = options.maxKeys ?? 1000;

  function prune(now: number): void {
    for (const [key, entry] of hits) {
      if (now > entry.resetAt) hits.delete(key);
    }
    // Hard cap to prevent unbounded memory growth under distributed IP churn
    if (hits.size > maxKeys) {
      const overflow = hits.size - maxKeys;
      let removed = 0;
      for (const key of hits.keys()) {
        hits.delete(key);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  }

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    const ip = req.ip || 'local';
    const now = Date.now();
    if (hits.size >= maxKeys) prune(now);

    const entry = hits.get(ip);
    if (!entry || now > entry.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (entry.count >= options.maxRequests) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: options.message });
      return;
    }
    entry.count += 1;
    next();
  };
}

function buildAllowedOriginsSet(): Set<string> {
  const configured = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function isOriginApproved(origin: string, hostHeader: string | undefined, allowed: Set<string>): boolean {
  if (allowed.has(origin)) return true;
  if (!hostHeader) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === hostHeader.toLowerCase();
  } catch {
    return false;
  }
}

export interface DemoSession {
  role: UserRole;
  customerId: string;
  shopId: string;
}

export function createApp(db: DatabaseSync) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // HTTP Security Headers (M-2)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    next();
  });

  // Explicit CORS Origin Allowlist (H-3)
  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (!origin) {
      next();
      return;
    }
    const allowed = buildAllowedOriginsSet();
    if (isOriginApproved(origin, req.header('host'), allowed)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-demo-role');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }
    if (req.method === 'OPTIONS') {
      res.status(403).json({ error: 'CORS origin not allowed' });
      return;
    }
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  // Controlled Hackathon Demo Session (explicitly not production auth — C-1)
  let demoSession: DemoSession = {
    role: 'CUSTOMER',
    customerId: 'cust_ananya',
    shopId: 'store_sharma',
  };

  // Bounded rate limiters (M-4)
  const aiRateLimit = createBoundedRateLimiter({
    windowMs: 60_000,
    maxRequests: 60,
    maxKeys: 500,
    message: 'Too many voice/AI requests. Please wait a moment.',
  });

  const writeRateLimit = createBoundedRateLimiter({
    windowMs: 60_000,
    maxRequests: 40,
    maxKeys: 500,
    message: 'Too many write requests. Please wait a moment.',
  });

  function getActiveRole(req: Request): UserRole {
    const headerRole = req.header('x-demo-role')?.toUpperCase();
    if (headerRole === 'CUSTOMER' || headerRole === 'SHOPKEEPER') return headerRole;
    return demoSession.role;
  }

  function requireCustomerScope(req: Request, res: Response, customerId: string): boolean {
    if (customerId !== demoSession.customerId) {
      res.status(403).json({ error: 'Forbidden: cannot access another customer profile or orders.' });
      return false;
    }
    return true;
  }

  function requireShopkeeperScope(req: Request, res: Response, shopId: string): boolean {
    if (getActiveRole(req) !== 'SHOPKEEPER') {
      res.status(403).json({ error: 'Forbidden: switch to Shopkeeper demo mode to perform shop actions.' });
      return false;
    }
    if (shopId !== demoSession.shopId) {
      res.status(403).json({ error: 'Forbidden: cannot manage another shop.' });
      return false;
    }
    return true;
  }

  function hydrateOrder(orderId: string) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) return null;
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(orderId);
    const history = db.prepare('SELECT * FROM order_status_history WHERE order_id = ? ORDER BY id ASC').all(orderId);
    return { ...order, items, history };
  }

  function buildInsights(shopId: string): ShopInsightsSnapshot & {
    paidCompletedSalesPaise: number;
    pendingVerificationSalesPaise: number;
    unpaidCompletedSalesPaise: number;
    refundedCompletedSalesPaise: number;
    unclassifiedCompletedSalesPaise: number;
    grossSalesDisclaimer: string;
    totalCustomers: number;
  } {
    const now = new Date();
    const todayPrefix = now.toISOString().slice(0, 10);
    const monthPrefix = now.toISOString().slice(0, 7);

    const allOrders = db
      .prepare('SELECT * FROM orders WHERE shop_id = ?')
      .all(shopId) as Array<Record<string, unknown>>;

    const statusCounts: Record<string, number> = {};
    let todayOrdersCount = 0;
    let todayGrossSalesPaise = 0;
    const monthlyCompletedOrders: Array<{ status: string; created_at: string; total_paise: number; payment_status: string }> = [];
    const customerSet = new Set<string>();

    for (const o of allOrders) {
      const status = String(o.status);
      const createdAt = String(o.created_at);
      const totalPaise = Number(o.total_paise) || 0;
      const payStatus = String(o.payment_status).toLowerCase();
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
      customerSet.add(String(o.customer_id));

      if (createdAt.startsWith(todayPrefix)) {
        todayOrdersCount += 1;
      }
      if (status === 'COMPLETED') {
        if (createdAt.startsWith(todayPrefix)) todayGrossSalesPaise += totalPaise;
        if (createdAt.startsWith(monthPrefix)) {
          monthlyCompletedOrders.push({ status, created_at: createdAt, total_paise: totalPaise, payment_status: payStatus });
        }
      }
    }

    const expRow = db
      .prepare('SELECT COALESCE(SUM(amount_paise), 0) as total FROM expenses WHERE shop_id = ?')
      .get(shopId) as { total: number };

    const products = db
      .prepare('SELECT * FROM products WHERE shop_id = ? ORDER BY name ASC')
      .all(shopId) as unknown as ProductRow[];

    const lowStockProducts = products
      .filter((p) => Math.max(0, p.stock_quantity - p.reserved_quantity) <= p.low_stock_threshold)
      .map((p) => ({
        id: p.id,
        name: p.name,
        localName: p.local_name,
        available: Number(Math.max(0, p.stock_quantity - p.reserved_quantity).toFixed(2)),
        unit: p.unit,
        threshold: p.low_stock_threshold,
      }));

    const topRows = db
      .prepare(`
        SELECT oi.product_name_snapshot as name, oi.unit_snapshot as unit,
               SUM(oi.quantity) as unitsSold, SUM(oi.line_total_paise) as revenuePaise
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        WHERE o.shop_id = ? AND o.status = 'COMPLETED'
        GROUP BY oi.product_id, oi.product_name_snapshot, oi.unit_snapshot
        ORDER BY revenuePaise DESC
        LIMIT 8
      `)
      .all(shopId) as Array<{ name: string; unit: string; unitsSold: number; revenuePaise: number }>;

    const revenue = summarizeCompletedRevenue(monthlyCompletedOrders, monthPrefix);

    return {
      todayOrdersCount,
      statusCounts,
      todayGrossSalesPaise,
      monthlyGrossSalesPaise: revenue.gross,
      paidCompletedSalesPaise: revenue.verifiedPaid,
      pendingVerificationSalesPaise: revenue.pendingVerification,
      unpaidCompletedSalesPaise: revenue.unpaid,
      refundedCompletedSalesPaise: revenue.refunded,
      unclassifiedCompletedSalesPaise: revenue.unclassified,
      recordedOutflowPaise: Number(expRow.total) || 0,
      lowStockProducts,
      topProducts: topRows,
      totalCustomers: customerSet.size,
      grossSalesDisclaimer:
        'Gross sales count completed order value before refunds and include paid and unpaid orders. Verified paid sales count only shopkeeper-confirmed payments; gross sales are not net profit.',
    };
  }

  // ==================== HEALTH & DEMO SESSION ====================
  app.get('/api/health', (_req, res) => {
    const shopCount = (db.prepare('SELECT COUNT(*) as c FROM shops').get() as { c: number }).c;
    res.json({
      status: 'ok',
      app: 'BolKirana',
      version: '1.0.0',
      database: 'sqlite_ready',
      shopsSeeded: shopCount,
      aiProvider: process.env.GEMINI_API_KEY ? 'gemini_configured' : 'deterministic_offline_fallback',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/demo/session', (_req, res) => {
    const customer = db.prepare('SELECT * FROM users WHERE id = ?').get(demoSession.customerId);
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(demoSession.shopId);
    res.json({
      mode: 'HACKATHON_DEMO_MODE',
      note: 'Demo role switcher is for hackathon evaluation only; production requires real authentication.',
      session: demoSession,
      customer,
      shop,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/demo/switch-role', (req, res) => {
    const role = String(req.body?.role || '').toUpperCase();
    if (role !== 'CUSTOMER' && role !== 'SHOPKEEPER') {
      res.status(400).json({ error: 'role must be CUSTOMER or SHOPKEEPER' });
      return;
    }
    demoSession = { ...demoSession, role };
    res.json({ session: demoSession });
  });

  app.patch('/api/demo/profile', (req, res) => {
    const { display_name, phone, preferred_language, preferred_shop_id, delivery_address } = req.body ?? {};
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(demoSession.customerId) as Record<string, unknown>;
    if (!existing) {
      res.status(404).json({ error: 'Customer profile not found' });
      return;
    }
    const nextShopId = typeof preferred_shop_id === 'string' && preferred_shop_id.trim()
      ? preferred_shop_id.trim()
      : String(existing.preferred_shop_id);

    const shopExists = db.prepare('SELECT id FROM shops WHERE id = ? AND active = 1').get(nextShopId);
    if (!shopExists) {
      res.status(400).json({ error: 'Invalid preferred_shop_id' });
      return;
    }

    db.prepare(`
      UPDATE users
      SET display_name = ?, phone = ?, preferred_language = ?, preferred_shop_id = ?, delivery_address = ?
      WHERE id = ?
    `).run(
      typeof display_name === 'string' && display_name.trim() ? display_name.trim() : String(existing.display_name ?? ''),
      typeof phone === 'string' ? phone.trim() : String(existing.phone ?? ''),
      typeof preferred_language === 'string' && preferred_language.trim() ? preferred_language.trim() : String(existing.preferred_language ?? 'HINGLISH'),
      nextShopId,
      typeof delivery_address === 'string' ? delivery_address.trim() : String(existing.delivery_address ?? ''),
      demoSession.customerId
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(demoSession.customerId);
    res.json({ customer: updated });
  });

  // ==================== SHOPS & CATALOGUE ====================
  app.get('/api/shops', (_req, res) => {
    const shops = db.prepare('SELECT * FROM shops WHERE active = 1 ORDER BY id ASC').all();
    res.json({ shops });
  });

  app.patch('/api/shops/:shopId', writeRateLimit, (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const existing = db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Shop not found' });
      return;
    }
    const body = req.body ?? {};
    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : String(existing.name);
    const nextPhone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim().slice(0, 40) : String(existing.phone);
    const nextAddress = typeof body.address === 'string' && body.address.trim() ? body.address.trim().slice(0, 200) : String(existing.address);
    const nextDesc = typeof body.description === 'string' ? body.description.trim().slice(0, 240) : String(existing.description);
    const nextPrep = typeof body.prep_time_minutes === 'number' && Number.isFinite(body.prep_time_minutes) && body.prep_time_minutes >= 5 && body.prep_time_minutes <= 120
      ? Math.round(body.prep_time_minutes)
      : Number(existing.prep_time_minutes);
    const nextDelivery = typeof body.delivery_enabled === 'boolean'
      ? (body.delivery_enabled ? 1 : 0)
      : Number(existing.delivery_enabled);

    db.prepare(`
      UPDATE shops
      SET name = ?, phone = ?, address = ?, description = ?, prep_time_minutes = ?, delivery_enabled = ?
      WHERE id = ?
    `).run(nextName, nextPhone, nextAddress, nextDesc, nextPrep, nextDelivery, shopId);

    const updated = db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId);
    res.json({ shop: updated });
  });

  app.get('/api/shops/:shopId/products', (req, res) => {
    const { shopId } = req.params;
    const search = String(req.query.search || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim();
    const onlyAvailable = req.query.available === 'true';

    let rows = db
      .prepare('SELECT * FROM products WHERE shop_id = ? ORDER BY category ASC, name ASC')
      .all(shopId) as unknown as ProductRow[];

    if (onlyAvailable) rows = rows.filter((p) => p.is_available === 1);
    if (category && category !== 'All') rows = rows.filter((p) => p.category === category);
    if (search) {
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(search) ||
          p.local_name.toLowerCase().includes(search) ||
          p.aliases.toLowerCase().includes(search) ||
          p.category.toLowerCase().includes(search)
      );
    }

    const enriched = rows.map((p) => ({
      ...p,
      available_quantity: Number(Math.max(0, p.stock_quantity - p.reserved_quantity).toFixed(2)),
      is_low_stock: Math.max(0, p.stock_quantity - p.reserved_quantity) <= p.low_stock_threshold,
    }));

    res.json({ products: enriched });
  });

  app.post('/api/shops/:shopId/products', (req, res) => {
    const { shopId } = req.params;
    if (!requireShopkeeperScope(req, res, shopId)) return;

    const { name, local_name, aliases, category, unit, price_inr, price_paise, stock_quantity, low_stock_threshold } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Product name is required' });
      return;
    }
    const resolvedPricePaise =
      typeof price_paise === 'number' && Number.isInteger(price_paise) && price_paise > 0
        ? price_paise
        : inrToPaise(Number(price_inr));

    if (resolvedPricePaise <= 0) {
      res.status(400).json({ error: 'Valid positive price is required' });
      return;
    }

    const stockQty = Math.max(0, Number(stock_quantity) || 0);
    const lowThresh = Math.max(0, Number(low_stock_threshold) || 5);
    const id = `p_${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();

    runInTransaction(db, () => {
      db.prepare(`
        INSERT INTO products (id, shop_id, name, local_name, aliases, category, unit, price_paise, stock_quantity, reserved_quantity, low_stock_threshold, is_available, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, ?)
      `).run(
        id,
        shopId,
        name.trim(),
        String(local_name || name).trim(),
        String(aliases || name.toLowerCase()).trim(),
        String(category || 'Staples').trim(),
        String(unit || 'kg').trim(),
        resolvedPricePaise,
        stockQty,
        lowThresh,
        nowIso,
        nowIso
      );

      if (stockQty > 0) {
        db.prepare(`
          INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, note, created_at)
          VALUES (?, ?, ?, ?, 'MANUAL_ADJUSTMENT', 'Initial stock added', ?)
        `).run(shopId, id, name.trim(), stockQty, nowIso);
      }
    });

    const created = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.status(201).json({ product: created });
  });

  app.patch('/api/products/:productId', (req, res) => {
    const { productId } = req.params;
    const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as unknown as ProductRow | undefined;
    if (!prod) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    if (!requireShopkeeperScope(req, res, prod.shop_id)) return;

    const body = req.body ?? {};
    const nextName = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : prod.name;
    const nextLocal = typeof body.local_name === 'string' ? body.local_name.trim() : prod.local_name;
    const nextUnit = typeof body.unit === 'string' && body.unit.trim() ? body.unit.trim() : prod.unit;
    const nextCategory = typeof body.category === 'string' && body.category.trim() ? body.category.trim() : prod.category;
    const nextPricePaise =
      typeof body.price_paise === 'number' && body.price_paise > 0
        ? Math.round(body.price_paise)
        : typeof body.price_inr === 'number' && body.price_inr > 0
          ? inrToPaise(body.price_inr)
          : prod.price_paise;
    const nextThreshold =
      typeof body.low_stock_threshold === 'number' && body.low_stock_threshold >= 0
        ? body.low_stock_threshold
        : prod.low_stock_threshold;
    const nextAvailable =
      typeof body.is_available === 'boolean'
        ? body.is_available ? 1 : 0
        : typeof body.is_available === 'number'
          ? body.is_available ? 1 : 0
          : prod.is_available;

    db.prepare(`
      UPDATE products
      SET name = ?, local_name = ?, unit = ?, category = ?, price_paise = ?, low_stock_threshold = ?, is_available = ?, updated_at = ?
      WHERE id = ?
    `).run(nextName, nextLocal, nextUnit, nextCategory, nextPricePaise, nextThreshold, nextAvailable, new Date().toISOString(), productId);

    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    res.json({ product: updated });
  });

  app.post('/api/products/:productId/stock-adjustments', (req, res) => {
    const { productId } = req.params;
    const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as unknown as ProductRow | undefined;
    if (!prod) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    if (!requireShopkeeperScope(req, res, prod.shop_id)) return;

    const action = String(req.body?.action || 'ADD').toUpperCase();
    const qty = Number(req.body?.quantity);
    const note = String(req.body?.note || 'Manual stock adjustment').trim();

    if (!Number.isFinite(qty) || qty < 0) {
      res.status(400).json({ error: 'Valid non-negative quantity required' });
      return;
    }

    let newStock = prod.stock_quantity;
    if (action === 'ADD') newStock = prod.stock_quantity + qty;
    else if (action === 'SUBTRACT') newStock = prod.stock_quantity - qty;
    else if (action === 'SET') newStock = qty;
    else {
      res.status(400).json({ error: 'action must be ADD, SUBTRACT, or SET' });
      return;
    }

    if (newStock < prod.reserved_quantity) {
      res.status(400).json({
        error: `Stock cannot fall below reserved quantity (${prod.reserved_quantity} ${prod.unit}).`,
      });
      return;
    }

    const delta = Number((newStock - prod.stock_quantity).toFixed(3));
    const nowIso = new Date().toISOString();

    runInTransaction(db, () => {
      db.prepare('UPDATE products SET stock_quantity = ?, updated_at = ? WHERE id = ?').run(newStock, nowIso, productId);
      db.prepare(`
        INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, note, created_at)
        VALUES (?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, ?)
      `).run(prod.shop_id, productId, prod.name, delta, note, nowIso);
    });

    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    res.json({ product: updated, delta });
  });

  app.get('/api/shops/:shopId/low-stock', (req, res) => {
    const { shopId } = req.params;
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const rows = db
      .prepare('SELECT * FROM products WHERE shop_id = ? AND (stock_quantity - reserved_quantity) <= low_stock_threshold ORDER BY (stock_quantity - reserved_quantity) ASC')
      .all(shopId);
    res.json({ products: rows });
  });

  app.get('/api/shops/:shopId/inventory-movements', (req, res) => {
    const { shopId } = req.params;
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const movements = db
      .prepare('SELECT * FROM inventory_movements WHERE shop_id = ? ORDER BY id DESC LIMIT 50')
      .all(shopId);
    res.json({ movements });
  });

  // ==================== ORDERS ====================
  app.post('/api/orders', writeRateLimit, (req, res) => {
    const {
      shopId,
      items,
      fulfillmentType = 'PICKUP',
      paymentMethod = DEMO_PAYMENT_METHODS[0],
      customerNote = '',
      source = 'MANUAL',
      deliveryAddress,
      idempotencyKey,
    } = req.body ?? {};

    const cleanNote = String(customerNote || '').trim();
    if (cleanNote.length > MAX_NOTE_LENGTH) {
      res.status(400).json({ error: `customerNote must be at most ${MAX_NOTE_LENGTH} characters.` });
      return;
    }
    if (typeof paymentMethod !== 'string' || !DEMO_PAYMENT_METHODS.includes(paymentMethod as (typeof DEMO_PAYMENT_METHODS)[number])) {
      res.status(400).json({ error: 'Unsupported paymentMethod value.' });
      return;
    }

    if (typeof idempotencyKey === 'string' && idempotencyKey.trim()) {
      const existing = db.prepare('SELECT id FROM orders WHERE idempotency_key = ?').get(idempotencyKey.trim()) as { id: string } | undefined;
      if (existing) {
        res.status(200).json({ order: hydrateOrder(existing.id), deduplicated: true });
        return;
      }
    }

    const shop = db.prepare('SELECT * FROM shops WHERE id = ? AND active = 1').get(shopId) as Record<string, unknown> | undefined;
    if (!shop) {
      res.status(400).json({ error: 'Selected shop not found' });
      return;
    }

    const fulfillment = String(fulfillmentType).toUpperCase() as FulfillmentType;
    if (fulfillment !== 'PICKUP' && fulfillment !== 'DELIVERY') {
      res.status(400).json({ error: 'fulfillmentType must be PICKUP or DELIVERY' });
      return;
    }
    if (fulfillment === 'DELIVERY' && !shop.delivery_enabled) {
      res.status(400).json({ error: `${shop.name} supports Self Pickup only; home delivery is not enabled.` });
      return;
    }

    const customer = db.prepare('SELECT * FROM users WHERE id = ?').get(demoSession.customerId) as Record<string, unknown>;
    const resolvedAddress = String(deliveryAddress ?? customer?.delivery_address ?? '').trim();
    if (fulfillment === 'DELIVERY' && !resolvedAddress) {
      res.status(400).json({ error: 'Delivery address is required for Home Delivery.' });
      return;
    }

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Cart must contain at least one item.' });
      return;
    }

    try {
      const createdId = runInTransaction(db, () => {
        // Validate items strictly against server catalogue prices & availability
        const resolvedLines: Array<{
          product: ProductRow;
          quantity: number;
          lineTotalPaise: number;
        }> = [];

        for (const raw of items) {
          const pid = String(raw?.productId || '');
          const qty = Number(raw?.quantity);
          if (!pid || !Number.isFinite(qty) || qty <= 0) {
            throw new Error('Each order item must specify a valid productId and positive quantity.');
          }
          const prod = db
            .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
            .get(pid, shopId) as unknown as ProductRow | undefined;
          if (!prod) {
            throw new Error(`Product ${pid} does not belong to ${shop.name}.`);
          }
          if (!prod.is_available) {
            throw new Error(`${prod.name} is currently marked unavailable.`);
          }
          const avail = Math.max(0, prod.stock_quantity - prod.reserved_quantity);
          if (qty > avail) {
            throw new Error(`Insufficient stock for ${prod.name}. Available: ${avail} ${prod.unit}.`);
          }
          resolvedLines.push({
            product: prod,
            quantity: qty,
            lineTotalPaise: computeLineTotalPaise(qty, prod.price_paise),
          });
        }

        const subtotalPaise = resolvedLines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
        const orderId = `ord_${crypto.randomBytes(5).toString('hex')}`;
        const countRow = db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number };
        const orderNumber = `BK-${1044 + countRow.c}`;
        const nowIso = new Date().toISOString();
        const safeSource: OrderSource = ['VOICE', 'TEXT', 'MANUAL', 'RATION'].includes(String(source).toUpperCase())
          ? (String(source).toUpperCase() as OrderSource)
          : 'MANUAL';

        const payLabel = String(paymentMethod || DEMO_PAYMENT_METHODS[0]);
        const payStatus = payLabel.toLowerCase().includes('paid') ? payLabel : `${payLabel}`;

        db.prepare(`
          INSERT INTO orders (id, order_number, shop_id, shop_name, customer_id, customer_name, customer_phone, delivery_address, status, fulfillment_type, payment_method, payment_status, customer_note, source, subtotal_paise, total_paise, estimated_prep_minutes, stock_reserved, stock_deducted, idempotency_key, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
        `).run(
          orderId,
          orderNumber,
          shopId,
          String(shop.name),
          demoSession.customerId,
          String(customer?.display_name || 'Ananya Verma'),
          String(customer?.phone || ''),
          resolvedAddress,
          fulfillment,
          payLabel,
          payStatus,
          String(customerNote || '').trim(),
          safeSource,
          subtotalPaise,
          subtotalPaise,
          Number(shop.prep_time_minutes) || 15,
          typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : null,
          nowIso,
          nowIso
        );

        const insItem = db.prepare(`
          INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const line of resolvedLines) {
          insItem.run(
            orderId,
            line.product.id,
            line.product.name,
            line.product.unit,
            line.quantity,
            line.product.price_paise,
            line.lineTotalPaise
          );
        }

        db.prepare(`
          INSERT INTO order_status_history (order_id, previous_status, new_status, changed_by, note, created_at)
          VALUES (?, 'NEW', 'PENDING', ?, ?, ?)
        `).run(orderId, demoSession.customerId, `Order placed via ${safeSource}`, nowIso);

        return orderId;
      });

      res.status(201).json({ order: hydrateOrder(createdId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create order' });
    }
  });

  app.get('/api/orders/:orderId', (req, res) => {
    const order = hydrateOrder(req.params.orderId) as Record<string, unknown> | null;
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const role = getActiveRole(req);
    if (role === 'CUSTOMER' && order.customer_id !== demoSession.customerId) {
      res.status(403).json({ error: 'Forbidden: cannot view another customer order.' });
      return;
    }
    if (role === 'SHOPKEEPER' && order.shop_id !== demoSession.shopId) {
      res.status(403).json({ error: 'Forbidden: cannot view another shop order.' });
      return;
    }
    res.json({ order });
  });

  app.get('/api/customers/:customerId/orders', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const rows = db
      .prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY created_at DESC')
      .all(req.params.customerId) as Array<{ id: string }>;
    res.json({ orders: rows.map((r) => hydrateOrder(r.id)) });
  });

  app.get('/api/shops/:shopId/orders', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const statusFilter = String(req.query.status || '').toUpperCase();
    const rows = statusFilter && statusFilter !== 'ALL'
      ? (db
          .prepare('SELECT id FROM orders WHERE shop_id = ? AND status = ? ORDER BY created_at DESC')
          .all(req.params.shopId, statusFilter) as Array<{ id: string }>)
      : (db
          .prepare('SELECT id FROM orders WHERE shop_id = ? ORDER BY created_at DESC')
          .all(req.params.shopId) as Array<{ id: string }>);
    res.json({ orders: rows.map((r) => hydrateOrder(r.id)) });
  });

  app.patch('/api/orders/:orderId/status', (req, res) => {
    const { orderId } = req.params;
    const nextStatus = String(req.body?.status || '').toUpperCase() as OrderStatus;
    const note = String(req.body?.note || '').trim();

    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }

    const role = getActiveRole(req);
    const currentStatus = String(order.status) as OrderStatus;
    const fulfillment = String(order.fulfillment_type) as FulfillmentType;

    // Customer can only cancel their own PENDING order
    if (role === 'CUSTOMER') {
      if (order.customer_id !== demoSession.customerId || nextStatus !== 'CANCELLED' || currentStatus !== 'PENDING') {
        res.status(403).json({ error: 'Customers can only cancel their own pending orders.' });
        return;
      }
    } else if (order.shop_id !== demoSession.shopId) {
      res.status(403).json({ error: 'Forbidden: cannot update another shop order.' });
      return;
    }

    // Idempotent repeat of same status
    if (currentStatus === nextStatus) {
      res.json({ order: hydrateOrder(orderId), idempotent: true });
      return;
    }

    if (!canTransitionOrderStatus(currentStatus, nextStatus, fulfillment)) {
      res.status(400).json({ error: `Illegal status transition from ${currentStatus} to ${nextStatus}.` });
      return;
    }

    try {
      runInTransaction(db, () => {
        const items = db
          .prepare('SELECT * FROM order_items WHERE order_id = ?')
          .all(orderId) as Array<{ product_id: string; product_name_snapshot: string; quantity: number }>;
        const nowIso = new Date().toISOString();

        let stockReserved = Number(order.stock_reserved);
        let stockDeducted = Number(order.stock_deducted);

        // 1. Reserve stock on ACCEPTED
        if (nextStatus === 'ACCEPTED' && !stockReserved) {
          for (const item of items) {
            const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id) as unknown as ProductRow | undefined;
            if (!prod) continue;
            const avail = prod.stock_quantity - prod.reserved_quantity;
            if (avail < item.quantity) {
              throw new Error(`Cannot accept order: insufficient stock for ${prod.name} (available ${avail} ${prod.unit}).`);
            }
          }
          for (const item of items) {
            db.prepare('UPDATE products SET reserved_quantity = reserved_quantity + ?, updated_at = ? WHERE id = ?').run(
              item.quantity,
              nowIso,
              item.product_id
            );
            db.prepare(`
              INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, related_order_id, note, created_at)
              VALUES (?, ?, ?, ?, 'ORDER_RESERVED', ?, ?, ?)
            `).run(String(order.shop_id), item.product_id, item.product_name_snapshot, -item.quantity, orderId, `Reserved for ${String(order.order_number)}`, nowIso);
          }
          stockReserved = 1;
        }

        // 2. Release reserved stock on REJECTED / CANCELLED
        if ((nextStatus === 'REJECTED' || nextStatus === 'CANCELLED') && stockReserved && !stockDeducted) {
          for (const item of items) {
            db.prepare('UPDATE products SET reserved_quantity = MAX(0, reserved_quantity - ?), updated_at = ? WHERE id = ?').run(
              item.quantity,
              nowIso,
              item.product_id
            );
            db.prepare(`
              INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, related_order_id, note, created_at)
              VALUES (?, ?, ?, ?, 'ORDER_RELEASED', ?, ?, ?)
            `).run(String(order.shop_id), item.product_id, item.product_name_snapshot, item.quantity, orderId, `Released from ${String(order.order_number)}`, nowIso);
          }
          stockReserved = 0;
        }

        // 3. Deduct stock exactly once on COMPLETED
        if (nextStatus === 'COMPLETED' && !stockDeducted) {
          for (const item of items) {
            db.prepare(`
              UPDATE products
              SET stock_quantity = MAX(0, stock_quantity - ?),
                  reserved_quantity = CASE WHEN ? = 1 THEN MAX(0, reserved_quantity - ?) ELSE reserved_quantity END,
                  updated_at = ?
              WHERE id = ?
            `).run(item.quantity, stockReserved, item.quantity, nowIso, item.product_id);

            db.prepare(`
              INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, related_order_id, note, created_at)
              VALUES (?, ?, ?, ?, 'ORDER_COMPLETED', ?, ?, ?)
            `).run(String(order.shop_id), item.product_id, item.product_name_snapshot, -item.quantity, orderId, `Sold in ${String(order.order_number)}`, nowIso);
          }
          stockReserved = 0;
          stockDeducted = 1;

          // If payment method is Udhaar / Khata, record transactional Udhaar charge exactly once
          if (String(order.payment_method).toLowerCase().includes('udhaar')) {
            const existingCharge = db
              .prepare('SELECT id FROM udhaar_ledger WHERE related_order_id = ?')
              .get(orderId);
            if (!existingCharge && Number(order.total_paise) > 0) {
              db.prepare(`
                INSERT INTO udhaar_ledger (shop_id, customer_id, customer_name, entry_type, amount_paise, related_order_id, note, created_at)
                VALUES (?, ?, ?, 'CHARGE', ?, ?, ?, ?)
              `).run(
                String(order.shop_id),
                String(order.customer_id),
                String(order.customer_name),
                Number(order.total_paise),
                orderId,
                `Order ${String(order.order_number)} billed to Udhaar Khata`,
                nowIso
              );
            }
          }
        }

        db.prepare(`
          UPDATE orders SET status = ?, stock_reserved = ?, stock_deducted = ?, updated_at = ? WHERE id = ?
        `).run(nextStatus, stockReserved, stockDeducted, nowIso, orderId);

        db.prepare(`
          INSERT INTO order_status_history (order_id, previous_status, new_status, changed_by, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(orderId, currentStatus, nextStatus, role, note || `Moved to ${nextStatus}`, nowIso);
      });

      res.json({ order: hydrateOrder(orderId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Status update failed' });
    }
  });

  app.post('/api/orders/:orderId/payment-status', (req, res) => {
    const { orderId } = req.params;
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    if (!requireShopkeeperScope(req, res, String(order.shop_id))) return;

    const paymentStatus = String(req.body?.paymentStatus || 'Paid via Cash (Demo)').trim();
    if (!ALLOWED_PAYMENT_STATUSES.has(paymentStatus)) {
      res.status(400).json({ error: 'Invalid paymentStatus value.' });
      return;
    }
    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      db.prepare('UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?').run(paymentStatus, nowIso, orderId);
      db.prepare(`
        INSERT INTO order_status_history (order_id, previous_status, new_status, changed_by, note, created_at)
        VALUES (?, ?, ?, 'SHOPKEEPER', ?, ?)
      `).run(orderId, String(order.status), String(order.status), `Payment marked: ${paymentStatus}`, nowIso);
    });
    res.json({ order: hydrateOrder(orderId) });
  });

  app.get('/api/orders/:orderId/receipt', (req, res) => {
    const order = hydrateOrder(req.params.orderId) as Record<string, unknown> | null;
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    const role = getActiveRole(req);
    if (role === 'CUSTOMER' && order.customer_id !== demoSession.customerId) {
      res.status(403).json({ error: 'Forbidden: cannot view another customer receipt.' });
      return;
    }
    if (role === 'SHOPKEEPER' && order.shop_id !== demoSession.shopId) {
      res.status(403).json({ error: 'Forbidden: cannot view another shop receipt.' });
      return;
    }
    const shop = db.prepare('SELECT name, address, phone FROM shops WHERE id = ?').get(String(order.shop_id));
    res.json({
      receipt: {
        orderNumber: order.order_number,
        createdAt: order.created_at,
        status: order.status,
        fulfillmentType: order.fulfillment_type,
        paymentMethod: order.payment_method,
        paymentStatus: order.payment_status,
        paymentNotice: 'Prototype demo payment marker — no live payment gateway was charged.',
        shop,
        customerName: order.customer_name,
        deliveryAddress: order.delivery_address,
        items: order.items,
        subtotalPaise: order.subtotal_paise,
        totalPaise: order.total_paise,
      },
    });
  });

  // ==================== VOICE & AI (PROPOSAL ONLY) ====================
  app.post('/api/voice/interpret-order', aiRateLimit, async (req, res) => {
    const transcript = String(req.body?.transcript || '').trim();
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!transcript) {
      res.status(400).json({ error: 'transcript is required' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `transcript must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }
    const catalogue = db
      .prepare('SELECT * FROM products WHERE shop_id = ?')
      .all(shopId) as unknown as ProductRow[];
    const result = await interpretGroceryOrder(transcript, catalogue);
    res.json(result);
  });

  app.post('/api/voice/auto-plan', aiRateLimit, (req, res) => {
    const goalText = String(req.body?.goalText || '').trim().slice(0, MAX_TRANSCRIPT_LENGTH);
    const budgetInr = Number(req.body?.budgetInr);
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!Number.isFinite(budgetInr) || budgetInr < 50 || budgetInr > 100000) {
      res.status(400).json({ error: 'budgetInr must be between ₹50 and ₹1,00,000.' });
      return;
    }
    const catalogue = db
      .prepare('SELECT * FROM products WHERE shop_id = ?')
      .all(shopId) as unknown as ProductRow[];
    const plan = buildSmartBudgetAutoPlan(goalText, budgetInr, catalogue);
    res.json(plan);
  });

  app.post('/api/voice/interpret-stock-update', aiRateLimit, (req, res) => {
    const transcript = String(req.body?.transcript || '').trim();
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    if (!transcript) {
      res.status(400).json({ error: 'transcript is required' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `transcript must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }
    const catalogue = db
      .prepare('SELECT * FROM products WHERE shop_id = ?')
      .all(shopId) as unknown as ProductRow[];
    const proposal = interpretStockCommandOffline(transcript, catalogue);
    res.json(proposal);
  });

  app.post('/api/voice/interpret-expense', aiRateLimit, (req, res) => {
    const transcript = String(req.body?.transcript || '').trim();
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    if (!transcript) {
      res.status(400).json({ error: 'transcript is required' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `transcript must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }
    const vendors = db.prepare('SELECT * FROM vendors WHERE shop_id = ?').all(shopId) as unknown as VendorRow[];
    res.json(interpretExpenseCommandOffline(transcript, vendors));
  });

  app.post('/api/voice/interpret-order-command', aiRateLimit, (req, res) => {
    const transcript = String(req.body?.transcript || '').trim();
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    if (!transcript) {
      res.status(400).json({ error: 'transcript is required' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `transcript must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }
    const orders = db
      .prepare('SELECT id, order_number, customer_name, status, fulfillment_type FROM orders WHERE shop_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(shopId) as Array<{
        id: string;
        order_number: string;
        customer_name: string;
        status: string;
        fulfillment_type: string;
      }>;
    res.json(interpretShopkeeperOrderCommand(transcript, orders));
  });

  app.post('/api/voice/interpret-shopkeeper-command', aiRateLimit, (req, res) => {
    const transcript = String(req.body?.transcript || '').trim();
    const shopId = String(req.body?.shopId || demoSession.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    if (!transcript) {
      res.status(400).json({ error: 'transcript is required' });
      return;
    }
    if (transcript.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `transcript must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }

    const shop = db.prepare('SELECT id, name, phone, address FROM shops WHERE id = ?').get(shopId) as
      | { id: string; name: string; phone: string; address: string }
      | undefined;
    if (!shop) {
      res.status(404).json({ error: 'Shop not found' });
      return;
    }

    const catalogue = db.prepare('SELECT * FROM products WHERE shop_id = ?').all(shopId) as unknown as ProductRow[];
    const orderRows = db
      .prepare('SELECT id, order_number, customer_name, status, fulfillment_type, total_paise FROM orders WHERE shop_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(shopId) as Array<{
        id: string;
        order_number: string;
        customer_name: string;
        status: string;
        fulfillment_type: string;
        total_paise: number;
      }>;
    const hydratedOrders = orderRows.map((o) => ({
      ...o,
      items: db
        .prepare('SELECT product_name_snapshot, quantity, unit_snapshot FROM order_items WHERE order_id = ?')
        .all(o.id) as Array<{ product_name_snapshot: string; quantity: number; unit_snapshot: string }>,
    }));
    const udhaarBalances = db
      .prepare(`
        SELECT customer_id, customer_name,
               SUM(CASE WHEN entry_type = 'CHARGE' THEN amount_paise ELSE -amount_paise END) as balance_paise
        FROM udhaar_ledger
        WHERE shop_id = ?
        GROUP BY customer_id, customer_name
      `)
      .all(shopId) as Array<{ customer_id: string; customer_name: string; balance_paise: number }>;

    const proposal = interpretShopkeeperVoiceCommand(transcript, {
      shop,
      catalogue,
      orders: hydratedOrders,
      udhaarBalances,
      insights: buildInsights(shopId),
    });
    res.json(proposal);
  });

  // ==================== MONTHLY RATION & BUDGET ====================
  function getRationPreviewData(customerId: string) {
    const plan = db.prepare('SELECT * FROM ration_plans WHERE customer_id = ?').get(customerId) as Record<string, unknown> | undefined;
    if (!plan) return null;
    const rawItems = db
      .prepare('SELECT * FROM ration_plan_items WHERE ration_plan_id = ? ORDER BY id ASC')
      .all(String(plan.id)) as Array<Record<string, unknown>>;

    const items = rawItems.map((ri) => {
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(String(ri.product_id)) as unknown as ProductRow | undefined;
      const unitPricePaise = prod?.price_paise ?? 0;
      const qty = Number(ri.quantity) || 1;
      const available = prod ? Math.max(0, prod.stock_quantity - prod.reserved_quantity) : 0;
      const isAvailable = Boolean(prod && prod.is_available && available >= qty);
      return {
        id: ri.id,
        productId: ri.product_id,
        productName: prod?.name ?? String(ri.product_id),
        localName: prod?.local_name ?? '',
        unit: prod?.unit ?? String(ri.unit),
        quantity: qty,
        unitPricePaise,
        lineTotalPaise: computeLineTotalPaise(qty, unitPricePaise),
        isIncluded: Boolean(ri.is_included),
        isAvailable,
      };
    });

    const included = items.filter((i) => i.isIncluded && i.isAvailable);
    const estimatedTotalPaise = included.reduce((sum, i) => sum + i.lineTotalPaise, 0);
    return { plan, items, estimatedTotalPaise };
  }

  app.get('/api/customers/:customerId/ration-plan', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const preview = getRationPreviewData(req.params.customerId);
    res.json(preview);
  });

  app.put('/api/customers/:customerId/ration-plan', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const { schedule_day, fulfillment_type, requires_approval, is_paused, items } = req.body ?? {};
    const plan = db.prepare('SELECT * FROM ration_plans WHERE customer_id = ?').get(req.params.customerId) as Record<string, unknown> | undefined;
    if (!plan) {
      res.status(404).json({ error: 'Ration plan not found' });
      return;
    }

    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      const dayNum = Math.min(28, Math.max(1, Number(schedule_day ?? plan.schedule_day) || 5));
      db.prepare(`
        UPDATE ration_plans
        SET schedule_day = ?, fulfillment_type = ?, requires_approval = ?, is_paused = ?, next_run_label = ?, updated_at = ?
        WHERE id = ?
      `).run(
        dayNum,
        fulfillment_type === 'DELIVERY' ? 'DELIVERY' : 'PICKUP',
        requires_approval === false ? 0 : 1,
        is_paused ? 1 : 0,
        `${dayNum} Dec 2026`,
        nowIso,
        String(plan.id)
      );

      if (Array.isArray(items)) {
        db.prepare('DELETE FROM ration_plan_items WHERE ration_plan_id = ?').run(String(plan.id));
        const ins = db.prepare(`
          INSERT INTO ration_plan_items (ration_plan_id, product_id, quantity, unit, is_included)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const it of items) {
          if (!it?.productId || Number(it.quantity) <= 0) continue;
          ins.run(String(plan.id), String(it.productId), Number(it.quantity), String(it.unit || 'kg'), it.isIncluded === false ? 0 : 1);
        }
      }
    });

    res.json(getRationPreviewData(req.params.customerId));
  });

  app.get('/api/customers/:customerId/ration-plan/preview', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    res.json(getRationPreviewData(req.params.customerId));
  });

  app.post('/api/customers/:customerId/ration-plan/pause', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const paused = req.body?.paused === false ? 0 : 1;
    db.prepare('UPDATE ration_plans SET is_paused = ?, updated_at = ? WHERE customer_id = ?').run(
      paused,
      new Date().toISOString(),
      req.params.customerId
    );
    res.json(getRationPreviewData(req.params.customerId));
  });

  app.post('/api/customers/:customerId/ration-plan/approve', writeRateLimit, (req, res) => {
    const customerId = String(req.params.customerId);
    if (!requireCustomerScope(req, res, customerId)) return;
    const preview = getRationPreviewData(customerId);
    if (!preview) {
      res.status(404).json({ error: 'Ration plan not found' });
      return;
    }
    if (preview.plan.is_paused) {
      res.status(400).json({ error: 'Ration plan is paused. Resume it before approving an order.' });
      return;
    }
    const activeItems = preview.items.filter((i) => i.isIncluded && i.isAvailable);
    if (activeItems.length === 0) {
      res.status(400).json({ error: 'No available staples selected in your ration plan.' });
      return;
    }

    const idempotencyKey = typeof req.body?.idempotencyKey === 'string' && req.body.idempotencyKey.trim()
      ? req.body.idempotencyKey.trim()
      : null;
    if (idempotencyKey) {
      const existing = db.prepare('SELECT id FROM orders WHERE idempotency_key = ?').get(idempotencyKey) as { id: string } | undefined;
      if (existing) {
        res.json({ order: hydrateOrder(existing.id), deduplicated: true });
        return;
      }
    }

    const shopId = String(preview.plan.shop_id);
    const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId) as Record<string, unknown>;
    const customer = db.prepare('SELECT * FROM users WHERE id = ?').get(customerId) as Record<string, unknown>;
    const fulfillment = (req.body?.fulfillmentType || preview.plan.fulfillment_type) === 'DELIVERY' && shop.delivery_enabled
      ? 'DELIVERY'
      : 'PICKUP';

    const orderId = runInTransaction(db, () => {
      const id = `ord_${crypto.randomBytes(5).toString('hex')}`;
      const countRow = db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number };
      const orderNumber = `BK-${1044 + countRow.c}`;
      const nowIso = new Date().toISOString();
      const totalPaise = activeItems.reduce((sum, i) => sum + i.lineTotalPaise, 0);

      db.prepare(`
        INSERT INTO orders (id, order_number, shop_id, shop_name, customer_id, customer_name, customer_phone, delivery_address, status, fulfillment_type, payment_method, payment_status, customer_note, source, subtotal_paise, total_paise, estimated_prep_minutes, stock_reserved, stock_deducted, idempotency_key, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, 'Pay at Pickup (Demo)', 'Pay at Pickup (Demo)', 'Approved Monthly Ration', 'RATION', ?, ?, ?, 0, 0, ?, ?, ?)
      `).run(
        id,
        orderNumber,
        shopId,
        String(shop.name),
        String(req.params.customerId),
        String(customer?.display_name || 'Ananya Verma'),
        String(customer?.phone || ''),
        String(customer?.delivery_address || ''),
        fulfillment,
        totalPaise,
        totalPaise,
        Number(shop.prep_time_minutes) || 15,
        idempotencyKey,
        nowIso,
        nowIso
      );

      const insItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const it of activeItems) {
        insItem.run(id, String(it.productId), it.productName, it.unit, it.quantity, it.unitPricePaise, it.lineTotalPaise);
      }

      db.prepare(`
        INSERT INTO order_status_history (order_id, previous_status, new_status, changed_by, note, created_at)
        VALUES (?, 'NEW', 'PENDING', ?, 'Customer approved Monthly Ration order', ?)
      `).run(id, String(req.params.customerId), nowIso);

      return id;
    });

    res.status(201).json({ order: hydrateOrder(orderId) });
  });

  app.get('/api/customers/:customerId/budget', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    let row = db
      .prepare('SELECT * FROM customer_budgets WHERE customer_id = ? AND month = ?')
      .get(req.params.customerId, month) as Record<string, unknown> | undefined;
    if (!row) {
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO customer_budgets (customer_id, month, budget_limit_paise, previous_month_spent_paise, created_at, updated_at)
        VALUES (?, ?, 600000, 524000, ?, ?)
      `).run(req.params.customerId, month, nowIso, nowIso);
      row = db.prepare('SELECT * FROM customer_budgets WHERE customer_id = ? AND month = ?').get(req.params.customerId, month) as Record<string, unknown>;
    }
    res.json({ budget: row });
  });

  app.put('/api/customers/:customerId/budget', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const month = String(req.body?.month || new Date().toISOString().slice(0, 7));
    const limitPaise =
      typeof req.body?.budget_limit_paise === 'number' && req.body.budget_limit_paise >= 0
        ? Math.round(req.body.budget_limit_paise)
        : inrToPaise(Number(req.body?.budget_limit_inr));
    if (limitPaise <= 0) {
      res.status(400).json({ error: 'Positive budget limit required' });
      return;
    }
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO customer_budgets (customer_id, month, budget_limit_paise, previous_month_spent_paise, created_at, updated_at)
      VALUES (?, ?, ?, 524000, ?, ?)
      ON CONFLICT(customer_id, month) DO UPDATE SET budget_limit_paise = excluded.budget_limit_paise, updated_at = excluded.updated_at
    `).run(req.params.customerId, month, limitPaise, nowIso, nowIso);

    const updated = db.prepare('SELECT * FROM customer_budgets WHERE customer_id = ? AND month = ?').get(req.params.customerId, month);
    res.json({ budget: updated });
  });

  app.get('/api/customers/:customerId/spending', (req, res) => {
    if (!requireCustomerScope(req, res, req.params.customerId)) return;
    const month = String(req.query.month || new Date().toISOString().slice(0, 7));
    const budget = db
      .prepare('SELECT * FROM customer_budgets WHERE customer_id = ? AND month = ?')
      .get(req.params.customerId, month) as Record<string, unknown> | undefined;

    const completedOrders = db
      .prepare(`
        SELECT id, order_number, shop_name, total_paise, source, created_at
        FROM orders
        WHERE customer_id = ? AND status = 'COMPLETED' AND substr(created_at, 1, 7) = ?
        ORDER BY created_at DESC
      `)
      .all(req.params.customerId, month) as Array<Record<string, unknown>>;

    const orderSpendingPaise = completedOrders.reduce((sum, o) => sum + (Number(o.total_paise) || 0), 0);
    const budgetLimitPaise = Number(budget?.budget_limit_paise ?? 600000);
    const previousMonthSpentPaise = Number(budget?.previous_month_spent_paise ?? 524000);

    res.json({
      month,
      metricLabel: 'Completed order spending',
      budgetLimitPaise,
      orderSpendingPaise,
      remainingPaise: budgetLimitPaise - orderSpendingPaise,
      previousMonthSpentPaise,
      completedOrders,
    });
  });

  // ==================== SHOPKEEPER OPS ====================
  app.get('/api/shops/:shopId/vendors', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const vendors = db.prepare('SELECT * FROM vendors WHERE shop_id = ? ORDER BY name ASC').all(req.params.shopId);
    res.json({ vendors });
  });

  app.post('/api/shops/:shopId/vendors', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const { name, category, contact_name, phone, market_note } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Vendor name is required' });
      return;
    }
    const id = `v_${crypto.randomBytes(4).toString('hex')}`;
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO vendors (id, shop_id, name, category, contact_name, phone, market_note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      req.params.shopId,
      name.trim(),
      String(category || 'Wholesale').trim(),
      String(contact_name || 'Contact').trim(),
      String(phone || '+91 98000 00000 (Demo)').trim(),
      String(market_note || '').trim(),
      nowIso
    );
    const vendor = db.prepare('SELECT * FROM vendors WHERE id = ?').get(id);
    res.status(201).json({ vendor });
  });

  app.get('/api/shops/:shopId/expenses', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const expenses = db.prepare('SELECT * FROM expenses WHERE shop_id = ? ORDER BY created_at DESC').all(req.params.shopId);
    res.json({ expenses });
  });

  app.post('/api/shops/:shopId/expenses', writeRateLimit, (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const { description, category, amount_inr, amount_paise, notes } = req.body ?? {};
    const cleanDesc = String(description || '').trim();
    const cleanNotes = String(notes || '').trim();
    const paise = typeof amount_paise === 'number' && amount_paise > 0 ? Math.round(amount_paise) : inrToPaise(Number(amount_inr));
    if (!cleanDesc || paise <= 0) {
      res.status(400).json({ error: 'Description and positive amount are required.' });
      return;
    }
    if (cleanDesc.length > MAX_DESCRIPTION_LENGTH || cleanNotes.length > MAX_NOTE_LENGTH) {
      res.status(400).json({ error: 'Description or notes exceed maximum allowed length.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const info = db.prepare(`
      INSERT INTO expenses (shop_id, vendor_id, vendor_name, type, category, description, amount_paise, notes, expense_date, created_at)
      VALUES (?, NULL, NULL, 'OPERATIONAL_EXPENSE', ?, ?, ?, ?, ?, ?)
    `).run(shopId, String(category || 'Shop Expense').trim(), cleanDesc, paise, cleanNotes, nowIso, nowIso);
    const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ expense });
  });

  app.post('/api/shops/:shopId/vendor-purchases', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const { vendor_id, description, category, amount_inr, amount_paise, notes, restockProductId, restockQuantity } = req.body ?? {};
    const paise = typeof amount_paise === 'number' && amount_paise > 0 ? Math.round(amount_paise) : inrToPaise(Number(amount_inr));
    if (!description || paise <= 0) {
      res.status(400).json({ error: 'Description and positive amount are required.' });
      return;
    }

    const vendor = vendor_id
      ? (db.prepare('SELECT * FROM vendors WHERE id = ? AND shop_id = ?').get(String(vendor_id), req.params.shopId) as Record<string, unknown> | undefined)
      : undefined;

    const nowIso = new Date().toISOString();
    const result = runInTransaction(db, () => {
      const info = db.prepare(`
        INSERT INTO expenses (shop_id, vendor_id, vendor_name, type, category, description, amount_paise, notes, expense_date, created_at)
        VALUES (?, ?, ?, 'VENDOR_PURCHASE', ?, ?, ?, ?, ?, ?)
      `).run(
        req.params.shopId,
        vendor ? String(vendor.id) : null,
        vendor ? String(vendor.name) : null,
        String(category || 'Inventory Restock').trim(),
        String(description).trim(),
        paise,
        String(notes || '').trim(),
        nowIso,
        nowIso
      );
      const purchaseId = Number(info.lastInsertRowid);

      let restockedProduct: Record<string, unknown> | undefined;
      if (restockProductId && Number(restockQuantity) > 0) {
        const qty = Number(restockQuantity);
        const prod = db
          .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
          .get(String(restockProductId), req.params.shopId) as unknown as ProductRow | undefined;
        if (prod) {
          db.prepare('UPDATE products SET stock_quantity = stock_quantity + ?, updated_at = ? WHERE id = ?').run(qty, nowIso, prod.id);
          db.prepare(`
            INSERT INTO inventory_movements (shop_id, product_id, product_name, change_quantity, reason, vendor_purchase_id, note, created_at)
            VALUES (?, ?, ?, ?, 'VENDOR_PURCHASE', ?, ?, ?)
          `).run(req.params.shopId, prod.id, prod.name, qty, purchaseId, `Restocked via ${vendor ? vendor.name : 'supplier'}`, nowIso);
          restockedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(prod.id) as Record<string, unknown>;
        }
      }

      return {
        expense: db.prepare('SELECT * FROM expenses WHERE id = ?').get(purchaseId),
        restockedProduct,
      };
    });

    res.status(201).json(result);
  });

  app.get('/api/shops/:shopId/customers', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    const rows = db
      .prepare(`
        SELECT customer_id, customer_name, customer_phone,
               COUNT(*) as order_count,
               SUM(CASE WHEN status = 'COMPLETED' THEN total_paise ELSE 0 END) as completed_total_paise,
               MAX(created_at) as last_order_at
        FROM orders
        WHERE shop_id = ?
        GROUP BY customer_id, customer_name, customer_phone
        ORDER BY completed_total_paise DESC
      `)
      .all(req.params.shopId);
    res.json({ customers: rows });
  });

  app.get('/api/shops/:shopId/insights', (req, res) => {
    if (!requireShopkeeperScope(req, res, req.params.shopId)) return;
    res.json(buildInsights(req.params.shopId));
  });

  app.post('/api/shops/:shopId/assistant', aiRateLimit, (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const question = String(req.body?.question || '').trim();
    if (!question) {
      res.status(400).json({ error: 'question is required' });
      return;
    }
    if (question.length > MAX_TRANSCRIPT_LENGTH) {
      res.status(400).json({ error: `question must be at most ${MAX_TRANSCRIPT_LENGTH} characters.` });
      return;
    }
    const snapshot = buildInsights(shopId);
    const reply = answerShopkeeperAssistantOffline(question, snapshot);
    const nowIso = new Date().toISOString();
    db.prepare('INSERT INTO assistant_messages (shop_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(
      shopId,
      'user',
      question,
      nowIso
    );
    db.prepare('INSERT INTO assistant_messages (shop_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(
      shopId,
      'assistant',
      reply,
      nowIso
    );
    res.json({
      reply,
      usedFallback: !process.env.GEMINI_API_KEY?.trim(),
      groundedInDatabase: true,
    });
  });

  // ==================== UDHAAR KHATA (TRANSACTIONAL CREDIT LEDGER) ====================
  app.get('/api/shops/:shopId/udhaar', (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;

    const balances = db
      .prepare(`
        SELECT customer_id, customer_name,
               SUM(CASE WHEN entry_type = 'CHARGE' THEN amount_paise ELSE 0 END) as total_charged_paise,
               SUM(CASE WHEN entry_type = 'PAYMENT' THEN amount_paise ELSE 0 END) as total_paid_paise,
               SUM(CASE WHEN entry_type = 'CHARGE' THEN amount_paise ELSE -amount_paise END) as balance_paise,
               MAX(created_at) as last_entry_at
        FROM udhaar_ledger
        WHERE shop_id = ?
        GROUP BY customer_id, customer_name
        ORDER BY balance_paise DESC
      `)
      .all(shopId) as Array<Record<string, unknown>>;

    const entries = db
      .prepare('SELECT * FROM udhaar_ledger WHERE shop_id = ? ORDER BY id DESC LIMIT 60')
      .all(shopId);

    const totalOutstandingPaise = balances.reduce(
      (sum, b) => sum + Math.max(0, Number(b.balance_paise) || 0),
      0
    );

    res.json({ totalOutstandingPaise, balances, entries });
  });

  app.post('/api/shops/:shopId/udhaar/charge', writeRateLimit, (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const { customerId, customerName, amount_inr, amount_paise, note } = req.body ?? {};
    const cleanNote = String(note || 'Manual khata entry').trim();
    const paise =
      typeof amount_paise === 'number' && amount_paise > 0
        ? Math.round(amount_paise)
        : inrToPaise(Number(amount_inr));
    if (!customerName || paise <= 0) {
      res.status(400).json({ error: 'customerName and positive amount are required.' });
      return;
    }
    if (cleanNote.length > MAX_NOTE_LENGTH) {
      res.status(400).json({ error: `note must be at most ${MAX_NOTE_LENGTH} characters.` });
      return;
    }
    const custId = String(customerId || `cust_${String(customerName).toLowerCase().replace(/[^a-z0-9]+/g, '_')}`);
    const nowIso = new Date().toISOString();
    const entry = runInTransaction(db, () => {
      const info = db
        .prepare(`
          INSERT INTO udhaar_ledger (shop_id, customer_id, customer_name, entry_type, amount_paise, related_order_id, note, created_at)
          VALUES (?, ?, ?, 'CHARGE', ?, NULL, ?, ?)
        `)
        .run(shopId, custId, String(customerName).trim(), paise, String(note || 'Manual khata entry').trim(), nowIso);
      return db.prepare('SELECT * FROM udhaar_ledger WHERE id = ?').get(Number(info.lastInsertRowid));
    });
    res.status(201).json({ entry });
  });

  app.post('/api/shops/:shopId/udhaar/payment', writeRateLimit, (req, res) => {
    const shopId = String(req.params.shopId);
    if (!requireShopkeeperScope(req, res, shopId)) return;
    const { customerId, customerName, amount_inr, amount_paise, note } = req.body ?? {};
    const cleanNote = String(note || 'Udhaar payment received (Demo)').trim();
    const paise =
      typeof amount_paise === 'number' && amount_paise > 0
        ? Math.round(amount_paise)
        : inrToPaise(Number(amount_inr));
    if (!customerId || paise <= 0) {
      res.status(400).json({ error: 'customerId and positive repayment amount are required.' });
      return;
    }
    if (cleanNote.length > MAX_NOTE_LENGTH) {
      res.status(400).json({ error: `note must be at most ${MAX_NOTE_LENGTH} characters.` });
      return;
    }
    const nowIso = new Date().toISOString();
    const entry = runInTransaction(db, () => {
      const info = db
        .prepare(`
          INSERT INTO udhaar_ledger (shop_id, customer_id, customer_name, entry_type, amount_paise, related_order_id, note, created_at)
          VALUES (?, ?, ?, 'PAYMENT', ?, NULL, ?, ?)
        `)
        .run(
          shopId,
          String(customerId),
          String(customerName || customerId).trim(),
          paise,
          String(note || 'Udhaar payment received (Demo)').trim(),
          nowIso
        );
      return db.prepare('SELECT * FROM udhaar_ledger WHERE id = ?').get(Number(info.lastInsertRowid));
    });
    res.status(201).json({ entry });
  });

  app.get('/api/customers/:customerId/udhaar', (req, res) => {
    const customerId = String(req.params.customerId);
    if (!requireCustomerScope(req, res, customerId)) return;

    const summary = db
      .prepare(`
        SELECT u.shop_id, s.name as shop_name,
               SUM(CASE WHEN u.entry_type = 'CHARGE' THEN u.amount_paise ELSE 0 END) as total_charged_paise,
               SUM(CASE WHEN u.entry_type = 'PAYMENT' THEN u.amount_paise ELSE 0 END) as total_paid_paise,
               SUM(CASE WHEN u.entry_type = 'CHARGE' THEN u.amount_paise ELSE -u.amount_paise END) as balance_paise
        FROM udhaar_ledger u
        JOIN shops s ON s.id = u.shop_id
        WHERE u.customer_id = ?
        GROUP BY u.shop_id, s.name
      `)
      .all(customerId) as Array<Record<string, unknown>>;

    const entries = db
      .prepare('SELECT * FROM udhaar_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 40')
      .all(customerId);

    const totalBalancePaise = summary.reduce((sum, s) => sum + Math.max(0, Number(s.balance_paise) || 0), 0);
    res.json({ totalBalancePaise, summary, entries });
  });

  // ==================== FULL PRODUCT AUTH, PROPOSALS, RECEIPTS, PAYMENTS & SSE ====================
  registerProductRoutes(app, db);

  // ==================== SERVE BUILT FRONTEND ====================
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

// Direct server start
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const db = createDatabase();
  const app = createApp(db);
  app.listen(port, host, () => {
    console.log(`BolKirana server listening on http://${host}:${port}`);
  });
}
