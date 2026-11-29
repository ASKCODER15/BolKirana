import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  runInTransaction,
  computeLineTotalPaise,
  canTransitionOrderStatus,
  type FulfillmentType,
  type OrderStatus,
  type UserRole,
  type PaymentMethodType,
  type CustomerResponseType,
} from './db.js';
import type { ProductRow } from './nlp.js';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserRole;
  storeId: string;
  preferredLanguage: string;
  deliveryAddress: string;
  accountStatus: string;
}

const VALID_PAYMENT_METHODS = new Set<PaymentMethodType>([
  'CASH_ON_DELIVERY',
  'PAY_AT_PICKUP',
  'UPI',
  'UDHAAR',
]);

const VALID_RESPONSES = new Set<CustomerResponseType>([
  'CONFIRM_ORDER',
  'ACCEPT_PROPOSED_CHANGES',
  'REQUEST_CHANGES',
  'CANCEL_ORDER',
]);

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createOrderNumber(db: DatabaseSync): string {
  const count = (db.prepare('SELECT COUNT(*) as c FROM orders').get() as { c: number }).c;
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `BK-${2001 + count}-${suffix}`;
}

export function registerProductRoutes(app: Express, db: DatabaseSync): void {
  // Real-time Server-Sent Events (SSE) clients for local/Docker live sync
  const sseClients = new Set<Response>();

  function broadcastEvent(type: string, payload: Record<string, unknown>): void {
    const data = `event: ${type}\ndata: ${JSON.stringify({ ...payload, ts: new Date().toISOString() })}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(data);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function authenticateRequest(req: Request): AuthUser | null {
    const header = req.header('authorization') || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (!match) return null;
    const tokenHash = hashToken(match[1].trim());
    const row = db
      .prepare(`
        SELECT s.user_id, s.expires_at, u.email, u.display_name, u.phone, u.role, u.store_id,
               u.preferred_language, u.delivery_address, u.account_status
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
      `)
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (String(row.expires_at) < new Date().toISOString()) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return {
      id: String(row.user_id),
      email: String(row.email || ''),
      displayName: String(row.display_name || ''),
      phone: String(row.phone || ''),
      role: String(row.role) as UserRole,
      storeId: String(row.store_id || ''),
      preferredLanguage: String(row.preferred_language || 'HINGLISH'),
      deliveryAddress: String(row.delivery_address || ''),
      accountStatus: String(row.account_status || 'ACTIVE'),
    };
  }

  function requireAuth(req: Request, res: Response): AuthUser | null {
    const user = authenticateRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return null;
    }
    return user;
  }

  function hydrateV2Order(orderId: string) {
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) return null;
    const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC').all(orderId);
    const events = db.prepare('SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC').all(orderId);
    const rawReceipts = db
      .prepare('SELECT * FROM receipts WHERE order_id = ? ORDER BY revision DESC, id DESC')
      .all(orderId) as Array<Record<string, unknown>>;
    const receipts = rawReceipts.map((r) => ({
      ...r,
      items: (() => {
        try {
          return JSON.parse(String(r.items_snapshot_json || '[]'));
        } catch {
          return [];
        }
      })(),
    }));
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId) ?? null;
    const responses = db
      .prepare('SELECT * FROM customer_responses WHERE order_id = ? ORDER BY id DESC')
      .all(orderId);
    return {
      ...order,
      items,
      events,
      receipts,
      latestReceipt: receipts[0] ?? null,
      payment,
      responses,
    };
  }

  function createNotification(params: {
    recipientUserId?: string;
    recipientShopId?: string;
    orderId?: string;
    title: string;
    body: string;
    type?: string;
  }) {
    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO notifications (recipient_user_id, recipient_shop_id, order_id, title, body, type, is_read, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      params.recipientUserId || '',
      params.recipientShopId || '',
      params.orderId || '',
      params.title,
      params.body,
      params.type || 'ORDER',
      nowIso
    );
  }

  // ==================== REAL AUTHENTICATION ====================
  app.post('/api/auth/register', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim();
    const phone = String(req.body?.phone || '').trim();
    const role = String(req.body?.role || 'CUSTOMER').toUpperCase() as UserRole;
    const deliveryAddress = String(req.body?.deliveryAddress || '').trim();
    const storeName = String(req.body?.storeName || '').trim();
    const storeAddress = String(req.body?.storeAddress || '').trim();
    const upiId = String(req.body?.upiId || '').trim();

    if (!email || !email.includes('@') || email.length > 120) {
      res.status(400).json({ error: 'A valid email address is required.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }
    if (!displayName || displayName.length > 80) {
      res.status(400).json({ error: 'Display name is required (max 80 chars).' });
      return;
    }
    if (role !== 'CUSTOMER' && role !== 'SHOPKEEPER') {
      res.status(400).json({ error: 'Role must be CUSTOMER or SHOPKEEPER.' });
      return;
    }
    if (role === 'SHOPKEEPER' && !storeName) {
      res.status(400).json({ error: 'Store name is required for shopkeeper accounts.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const userId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const storeId = role === 'SHOPKEEPER' ? `store_${crypto.randomBytes(5).toString('hex')}` : '';
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();

    runInTransaction(db, () => {
      if (role === 'SHOPKEEPER') {
        db.prepare(`
          INSERT INTO shops (id, name, owner_name, owner_id, description, address, service_area, distance_text, prep_time_minutes, phone, upi_id, opening_hours, rating, pickup_enabled, delivery_enabled, active)
          VALUES (?, ?, ?, ?, ?, ?, ?, '150 m', 15, ?, ?, '7:00 AM - 10:00 PM', 4.8, 1, 1, 1)
        `).run(
          storeId,
          storeName,
          displayName,
          userId,
          'Neighbourhood kirana & fresh daily staples',
          storeAddress || 'Local Market Lane',
          'Within 2 km',
          phone || '+91 98000 00000',
          upiId
        );

        // Seed starter staples so a brand-new shopkeeper can immediately test live orders
        const starterProducts = [
          ['Chakki Fresh Atta', 'गेहूँ आटा', 'atta,flour,aata,wheat', 'Staples', 'kg', 4900, 40],
          ['Basmati Rice', 'बासमती चावल', 'rice,chawal,tandul,arisi,biyyam', 'Staples', 'kg', 9800, 30],
          ['Refined Sugar', 'चीनी', 'sugar,chini,sakhar,sarkkarai,chakkera', 'Staples', 'kg', 4800, 25],
          ['Fresh Toned Milk', 'ताज़ा दूध', 'milk,doodh,dudh,paal,haalu', 'Dairy', 'packet', 3400, 30],
          ['Toor Dal', 'तूर दाल', 'dal,daal,tur dal,toor dal', 'Pulses', 'kg', 16500, 20],
          ['Assam Tea Powder', 'चाय पत्ती', 'tea,chai,chaha,tea powder', 'Beverages', 'packet', 15000, 18],
        ] as const;

        for (const [name, localName, aliases, category, unit, pricePaise, stockQty] of starterProducts) {
          db.prepare(`
            INSERT INTO products (id, shop_id, name, local_name, aliases, category, unit, price_paise, stock_quantity, reserved_quantity, low_stock_threshold, is_available, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 5, 1, ?, ?)
          `).run(
            `prod_${crypto.randomBytes(5).toString('hex')}`,
            storeId,
            name,
            localName,
            aliases,
            category,
            unit,
            pricePaise,
            stockQty,
            nowIso,
            nowIso
          );
        }
      }

      db.prepare(`
        INSERT INTO users (id, role, display_name, email, password_hash, phone, preferred_language, preferred_shop_id, store_id, delivery_address, account_status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'HINGLISH', ?, ?, ?, 'ACTIVE', ?)
      `).run(
        userId,
        role,
        displayName,
        email,
        hashPassword(password),
        phone,
        storeId || 'store_sharma',
        storeId,
        deliveryAddress,
        nowIso
      );

      db.prepare(`
        INSERT INTO auth_sessions (token_hash, user_id, role, store_id, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(hashToken(token), userId, role, storeId, expiresAt, nowIso);
    });

    const store = storeId ? db.prepare('SELECT * FROM shops WHERE id = ?').get(storeId) : null;
    res.status(201).json({
      token,
      user: {
        id: userId,
        email,
        displayName,
        phone,
        role,
        storeId,
        preferredLanguage: 'HINGLISH',
        deliveryAddress,
        accountStatus: 'ACTIVE',
      },
      store,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
      .get(email) as Record<string, unknown> | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash || ''))) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    db.prepare(`
      INSERT INTO auth_sessions (token_hash, user_id, role, store_id, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(hashToken(token), String(row.id), String(row.role), String(row.store_id || ''), expiresAt, nowIso);

    const storeId = String(row.store_id || '');
    const store = storeId ? db.prepare('SELECT * FROM shops WHERE id = ?').get(storeId) : null;
    res.json({
      token,
      user: {
        id: String(row.id),
        email: String(row.email || ''),
        displayName: String(row.display_name || ''),
        phone: String(row.phone || ''),
        role: String(row.role) as UserRole,
        storeId,
        preferredLanguage: String(row.preferred_language || 'HINGLISH'),
        deliveryAddress: String(row.delivery_address || ''),
        accountStatus: String(row.account_status || 'ACTIVE'),
      },
      store,
    });
  });

  app.get('/api/auth/me', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const store = user.storeId ? db.prepare('SELECT * FROM shops WHERE id = ?').get(user.storeId) : null;
    res.json({ user, store });
  });

  app.post('/api/auth/logout', (req, res) => {
    const header = req.header('authorization') || '';
    const match = header.match(/^Bearer\s+(.+)$/i);
    if (match) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(hashToken(match[1].trim()));
    }
    res.json({ ok: true });
  });

  // ==================== REAL-TIME SSE STREAM ====================
  app.get('/api/v2/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // ==================== STORE PAYMENT & PROFILE SETTINGS ====================
  app.patch('/api/v2/store/payment-settings', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.role !== 'SHOPKEEPER' || !user.storeId) {
      res.status(403).json({ error: 'Only shopkeepers can update store payment settings.' });
      return;
    }
    const upiId = String(req.body?.upiId ?? '').trim();
    const openingHours = String(req.body?.openingHours ?? '').trim();
    const serviceArea = String(req.body?.serviceArea ?? '').trim();
    if (upiId.length > 80 || openingHours.length > 80 || serviceArea.length > 120) {
      res.status(400).json({ error: 'Input length exceeds allowed limit.' });
      return;
    }
    db.prepare(`
      UPDATE shops
      SET upi_id = CASE WHEN ? != '' THEN ? ELSE upi_id END,
          opening_hours = CASE WHEN ? != '' THEN ? ELSE opening_hours END,
          service_area = CASE WHEN ? != '' THEN ? ELSE service_area END
      WHERE id = ?
    `).run(upiId, upiId, openingHours, openingHours, serviceArea, serviceArea, user.storeId);
    const store = db.prepare('SELECT * FROM shops WHERE id = ?').get(user.storeId);
    res.json({ store });
  });

  // ==================== V2 ORDERS: PENDING_STORE_REVIEW -> PROPOSAL -> REPLY -> PAYMENT ====================
  app.post('/api/v2/orders', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.role !== 'CUSTOMER') {
      res.status(403).json({ error: 'Only customer accounts can place grocery orders.' });
      return;
    }

    const {
      shopId,
      items,
      fulfillmentType = 'PICKUP',
      paymentMethod = 'CASH_ON_DELIVERY',
      customerNote = '',
      deliveryAddress,
      source = 'MANUAL',
      idempotencyKey,
    } = req.body ?? {};

    if (!VALID_PAYMENT_METHODS.has(paymentMethod as PaymentMethodType)) {
      res.status(400).json({ error: 'Unsupported payment method.' });
      return;
    }

    if (typeof idempotencyKey === 'string' && idempotencyKey.trim()) {
      const existing = db
        .prepare('SELECT id, customer_id FROM orders WHERE idempotency_key = ?')
        .get(idempotencyKey.trim()) as { id: string; customer_id: string } | undefined;
      if (existing) {
        if (existing.customer_id !== user.id) {
          res.status(403).json({ error: 'Forbidden idempotency key.' });
          return;
        }
        res.status(200).json({ order: hydrateV2Order(existing.id), deduplicated: true });
        return;
      }
    }

    const shop = db
      .prepare('SELECT * FROM shops WHERE id = ? AND active = 1')
      .get(String(shopId || '')) as Record<string, unknown> | undefined;
    if (!shop) {
      res.status(404).json({ error: 'Selected store not found.' });
      return;
    }

    const fulfillment = String(fulfillmentType).toUpperCase() as FulfillmentType;
    if (fulfillment !== 'PICKUP' && fulfillment !== 'DELIVERY') {
      res.status(400).json({ error: 'fulfillmentType must be PICKUP or DELIVERY.' });
      return;
    }
    const resolvedAddress = String(deliveryAddress ?? user.deliveryAddress ?? '').trim();
    if (fulfillment === 'DELIVERY' && !resolvedAddress) {
      res.status(400).json({ error: 'Delivery address is required for Home Delivery.' });
      return;
    }
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Order must contain at least one item.' });
      return;
    }

    try {
      const orderId = runInTransaction(db, () => {
        const resolvedLines: Array<{ product: ProductRow; quantity: number; lineTotalPaise: number }> = [];
        for (const raw of items) {
          const pid = String(raw?.productId || '');
          const qty = Number(raw?.quantity);
          if (!pid || !Number.isFinite(qty) || qty <= 0 || qty > 500) {
            throw new Error('Each item must have a valid productId and positive quantity.');
          }
          const prod = db
            .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
            .get(pid, String(shop.id)) as unknown as ProductRow | undefined;
          if (!prod) throw new Error(`Product ${pid} does not belong to ${shop.name}.`);
          if (!prod.is_available) throw new Error(`${prod.name} is currently unavailable.`);
          const available = Math.max(0, prod.stock_quantity - prod.reserved_quantity);
          if (qty > available) {
            throw new Error(`Insufficient stock for ${prod.name}. Available: ${available} ${prod.unit}.`);
          }
          resolvedLines.push({
            product: prod,
            quantity: qty,
            lineTotalPaise: computeLineTotalPaise(qty, prod.price_paise),
          });
        }

        const subtotalPaise = resolvedLines.reduce((sum, l) => sum + l.lineTotalPaise, 0);
        const deliveryChargePaise = fulfillment === 'DELIVERY' ? 2000 : 0; // ₹20 standard neighbourhood delivery
        const totalPaise = subtotalPaise + deliveryChargePaise;
        const newOrderId = `ord_${crypto.randomBytes(6).toString('hex')}`;
        const orderNumber = createOrderNumber(db);
        const nowIso = new Date().toISOString();

        db.prepare(`
          INSERT INTO orders (
            id, order_number, shop_id, shop_name, customer_id, customer_name, customer_phone,
            delivery_address, status, fulfillment_type, payment_method, payment_status,
            customer_note, source, subtotal_paise, delivery_charge_paise, total_paise,
            estimated_prep_minutes, stock_reserved, stock_deducted, idempotency_key,
            is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_STORE_REVIEW', ?, ?, 'UNPAID', ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, ?)
        `).run(
          newOrderId,
          orderNumber,
          String(shop.id),
          String(shop.name),
          user.id,
          user.displayName,
          user.phone,
          resolvedAddress,
          fulfillment,
          String(paymentMethod),
          String(customerNote || '').trim().slice(0, 300),
          String(source || 'MANUAL'),
          subtotalPaise,
          deliveryChargePaise,
          totalPaise,
          Number(shop.prep_time_minutes || 15),
          typeof idempotencyKey === 'string' && idempotencyKey.trim() ? idempotencyKey.trim() : null,
          nowIso,
          nowIso
        );

        for (const line of resolvedLines) {
          db.prepare(`
            INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            newOrderId,
            line.product.id,
            line.product.name,
            line.product.unit,
            line.quantity,
            line.product.price_paise,
            line.lineTotalPaise
          );
        }

        const paymentId = `pay_${crypto.randomBytes(6).toString('hex')}`;
        db.prepare(`
          INSERT INTO payments (
            id, order_id, customer_id, shop_id, payment_method, expected_amount_paise,
            payment_status, upi_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?, ?)
        `).run(
          paymentId,
          newOrderId,
          user.id,
          String(shop.id),
          String(paymentMethod),
          totalPaise,
          String(shop.upi_id || ''),
          nowIso,
          nowIso
        );

        db.prepare(`
          INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
          VALUES (?, 'ORDER_CREATED', ?, 'CUSTOMER', ?, ?)
        `).run(newOrderId, user.id, `Order ${orderNumber} sent for store review.`, nowIso);

        createNotification({
          recipientShopId: String(shop.id),
          recipientUserId: String(shop.owner_id || ''),
          orderId: newOrderId,
          title: `New order ${orderNumber}`,
          body: `${user.displayName} requested ${resolvedLines.length} item(s). Review and send receipt.`,
          type: 'NEW_ORDER',
        });

        return newOrderId;
      });

      const hydrated = hydrateV2Order(orderId);
      broadcastEvent('order_updated', { orderId, shopId: String(shop.id), customerId: user.id });
      res.status(201).json({ order: hydrated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create order.' });
    }
  });

  app.get('/api/v2/orders', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const rows =
      user.role === 'SHOPKEEPER'
        ? (db
            .prepare('SELECT id FROM orders WHERE shop_id = ? ORDER BY created_at DESC LIMIT 50')
            .all(user.storeId) as Array<{ id: string }>)
        : (db
            .prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50')
            .all(user.id) as Array<{ id: string }>);
    res.json({ orders: rows.map((r) => hydrateV2Order(r.id)).filter(Boolean) });
  });

  app.get('/api/v2/orders/:orderId', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const order = hydrateV2Order(req.params.orderId) as Record<string, unknown> | null;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const isCustomerOwner = user.role === 'CUSTOMER' && String(order.customer_id) === user.id;
    const isShopOwner = user.role === 'SHOPKEEPER' && String(order.shop_id) === user.storeId;
    if (!isCustomerOwner && !isShopOwner) {
      res.status(403).json({ error: 'Forbidden: you do not have access to this order.' });
      return;
    }
    res.json({ order });
  });

  // Shopkeeper reviews order -> accepts as requested OR proposes item/qty/price changes -> generates immutable Receipt
  app.post('/api/v2/orders/:orderId/propose', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (user.role !== 'SHOPKEEPER' || String(order.shop_id) !== user.storeId) {
      res.status(403).json({ error: 'Forbidden: only the store owner can review or revise this order.' });
      return;
    }
    const currentStatus = String(order.status) as OrderStatus;
    if (currentStatus !== 'PENDING_STORE_REVIEW' && currentStatus !== 'PROPOSAL_SENT' && currentStatus !== 'AWAITING_CUSTOMER_CONFIRMATION') {
      res.status(409).json({ error: `Cannot send proposal when order status is ${currentStatus}.` });
      return;
    }

    const mode = String(req.body?.mode || 'ACCEPT_AS_REQUESTED').toUpperCase();
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const revisedItemsInput = Array.isArray(req.body?.items) ? req.body.items : null;
    const nextDeliveryCharge =
      typeof req.body?.deliveryChargePaise === 'number' && req.body.deliveryChargePaise >= 0
        ? Math.round(req.body.deliveryChargePaise)
        : Number(order.delivery_charge_paise || 0);

    try {
      runInTransaction(db, () => {
        const nowIso = new Date().toISOString();
        const shop = db.prepare('SELECT * FROM shops WHERE id = ?').get(String(order.shop_id)) as Record<string, unknown>;
        let snapshotItems: Array<{
          product_id: string;
          product_name_snapshot: string;
          unit_snapshot: string;
          quantity: number;
          unit_price_paise_snapshot: number;
          line_total_paise: number;
        }>;

        if (revisedItemsInput && revisedItemsInput.length > 0) {
          snapshotItems = [];
          for (const raw of revisedItemsInput) {
            const pid = String(raw?.productId || '');
            const qty = Number(raw?.quantity);
            if (!pid || !Number.isFinite(qty) || qty <= 0 || qty > 500) {
              throw new Error('Each revised item must have a valid productId and positive quantity.');
            }
            const prod = db
              .prepare('SELECT * FROM products WHERE id = ? AND shop_id = ?')
              .get(pid, user.storeId) as unknown as ProductRow | undefined;
            if (!prod) throw new Error(`Product ${pid} not found in your store.`);
            const avail = Math.max(0, prod.stock_quantity - prod.reserved_quantity);
            if (qty > avail) {
              throw new Error(`Insufficient stock for ${prod.name}. Available: ${avail} ${prod.unit}.`);
            }
            const unitPricePaise =
              typeof raw?.unitPricePaise === 'number' && Number.isFinite(raw.unitPricePaise) && raw.unitPricePaise > 0
                ? Math.round(raw.unitPricePaise)
                : prod.price_paise;
            snapshotItems.push({
              product_id: prod.id,
              product_name_snapshot: prod.name,
              unit_snapshot: prod.unit,
              quantity: qty,
              unit_price_paise_snapshot: unitPricePaise,
              line_total_paise: computeLineTotalPaise(qty, unitPricePaise),
            });
          }

          db.prepare('DELETE FROM order_items WHERE order_id = ?').run(orderId);
          for (const it of snapshotItems) {
            db.prepare(`
              INSERT INTO order_items (order_id, product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
              orderId,
              it.product_id,
              it.product_name_snapshot,
              it.unit_snapshot,
              it.quantity,
              it.unit_price_paise_snapshot,
              it.line_total_paise
            );
          }
        } else {
          snapshotItems = db
            .prepare('SELECT product_id, product_name_snapshot, unit_snapshot, quantity, unit_price_paise_snapshot, line_total_paise FROM order_items WHERE order_id = ? ORDER BY id ASC')
            .all(orderId) as typeof snapshotItems;
        }

        const subtotalPaise = snapshotItems.reduce((sum, i) => sum + i.line_total_paise, 0);
        const finalAmountPaise = subtotalPaise + nextDeliveryCharge;
        const nextStatus: OrderStatus = mode === 'REVISE' ? 'PROPOSAL_SENT' : 'AWAITING_CUSTOMER_CONFIRMATION';
        const nextRevision = Number(order.revision_count || 0) + 1;

        db.prepare(`
          UPDATE orders
          SET status = ?, subtotal_paise = ?, delivery_charge_paise = ?, total_paise = ?,
              proposal_note = ?, revision_count = ?, updated_at = ?
          WHERE id = ?
        `).run(nextStatus, subtotalPaise, nextDeliveryCharge, finalAmountPaise, note, nextRevision, nowIso, orderId);

        db.prepare(`
          UPDATE payments
          SET expected_amount_paise = ?, updated_at = ?
          WHERE order_id = ? AND payment_status = 'UNPAID'
        `).run(finalAmountPaise, nowIso, orderId);

        const receiptId = `rcpt_${crypto.randomBytes(6).toString('hex')}`;
        db.prepare(`
          INSERT INTO receipts (
            id, order_id, order_number, revision, shop_name, shop_address, shop_phone,
            customer_name, items_snapshot_json, subtotal_paise, delivery_charge_paise,
            final_amount_paise, payment_method, status, note, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          receiptId,
          orderId,
          String(order.order_number),
          nextRevision,
          String(shop.name),
          String(shop.address || ''),
          String(shop.phone || ''),
          String(order.customer_name),
          JSON.stringify(snapshotItems),
          subtotalPaise,
          nextDeliveryCharge,
          finalAmountPaise,
          String(order.payment_method),
          nextStatus,
          note,
          nowIso
        );

        db.prepare(`
          INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
          VALUES (?, ?, ?, 'SHOPKEEPER', ?, ?)
        `).run(
          orderId,
          mode === 'REVISE' ? 'ITEMS_CHANGED' : 'SHOPKEEPER_ACCEPTED',
          user.id,
          note || (mode === 'REVISE' ? 'Shopkeeper sent a revised order proposal and receipt.' : 'Shopkeeper accepted the order and generated receipt for confirmation.'),
          nowIso
        );

        createNotification({
          recipientUserId: String(order.customer_id),
          orderId,
          title: mode === 'REVISE' ? `Revised proposal for ${order.order_number}` : `Receipt ready for ${order.order_number}`,
          body: note || `${shop.name} sent a receipt for your confirmation.`,
          type: 'RECEIPT_PROPOSAL',
        });
      });

      const hydrated = hydrateV2Order(orderId);
      broadcastEvent('order_updated', { orderId, shopId: user.storeId, customerId: String(order.customer_id) });
      res.json({ order: hydrated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send proposal.' });
    }
  });

  // Shopkeeper rejects order with reason
  app.post('/api/v2/orders/:orderId/reject', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (user.role !== 'SHOPKEEPER' || String(order.shop_id) !== user.storeId) {
      res.status(403).json({ error: 'Forbidden: only the store owner can reject this order.' });
      return;
    }
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (!reason) {
      res.status(400).json({ error: 'Please provide a rejection reason.' });
      return;
    }
    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      db.prepare(`UPDATE orders SET status = 'REJECTED', rejection_reason = ?, updated_at = ? WHERE id = ?`).run(
        reason,
        nowIso,
        orderId
      );
      db.prepare(`
        INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
        VALUES (?, 'SHOPKEEPER_REJECTED', ?, 'SHOPKEEPER', ?, ?)
      `).run(orderId, user.id, reason, nowIso);
      createNotification({
        recipientUserId: String(order.customer_id),
        orderId,
        title: `Order ${order.order_number} rejected`,
        body: reason,
        type: 'ORDER_REJECTED',
      });
    });
    broadcastEvent('order_updated', { orderId, shopId: user.storeId, customerId: String(order.customer_id) });
    res.json({ order: hydrateV2Order(orderId) });
  });

  // Customer responds to Receipt / Proposal (Viewing alone NEVER confirms!)
  app.post('/api/v2/orders/:orderId/respond', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (user.role !== 'CUSTOMER' || String(order.customer_id) !== user.id) {
      res.status(403).json({ error: 'Forbidden: only the customer who placed this order can respond.' });
      return;
    }

    const responseType = String(req.body?.responseType || '').toUpperCase() as CustomerResponseType;
    const note = String(req.body?.note || '').trim().slice(0, 300);
    if (!VALID_RESPONSES.has(responseType)) {
      res.status(400).json({ error: 'Invalid responseType.' });
      return;
    }

    const currentStatus = String(order.status) as OrderStatus;
    try {
      runInTransaction(db, () => {
        const nowIso = new Date().toISOString();
        const latestReceipt = db
          .prepare('SELECT id FROM receipts WHERE order_id = ? ORDER BY revision DESC LIMIT 1')
          .get(orderId) as { id: string } | undefined;
        const shop = db.prepare('SELECT owner_id FROM shops WHERE id = ?').get(String(order.shop_id)) as
          | { owner_id?: string }
          | undefined;

        let nextStatus: OrderStatus;
        let eventType: string;

        if (responseType === 'CONFIRM_ORDER' || responseType === 'ACCEPT_PROPOSED_CHANGES') {
          if (currentStatus !== 'AWAITING_CUSTOMER_CONFIRMATION' && currentStatus !== 'PROPOSAL_SENT') {
            throw new Error(`Order cannot be confirmed from status ${currentStatus}.`);
          }
          const items = db
            .prepare('SELECT product_id, product_name_snapshot, quantity FROM order_items WHERE order_id = ?')
            .all(orderId) as Array<{ product_id: string; product_name_snapshot: string; quantity: number }>;

          if (!Number(order.stock_reserved)) {
            for (const it of items) {
              const prod = db
                .prepare('SELECT stock_quantity, reserved_quantity, unit FROM products WHERE id = ?')
                .get(it.product_id) as { stock_quantity: number; reserved_quantity: number; unit: string } | undefined;
              if (!prod) throw new Error(`Product ${it.product_name_snapshot} no longer exists.`);
              const avail = Math.max(0, prod.stock_quantity - prod.reserved_quantity);
              if (it.quantity > avail) {
                throw new Error(`Insufficient stock to confirm ${it.product_name_snapshot} (available: ${avail} ${prod.unit}).`);
              }
              db.prepare('UPDATE products SET reserved_quantity = reserved_quantity + ?, updated_at = ? WHERE id = ?').run(
                it.quantity,
                nowIso,
                it.product_id
              );
            }
          }
          nextStatus = 'CONFIRMED';
          eventType = responseType === 'ACCEPT_PROPOSED_CHANGES' ? 'CUSTOMER_ACCEPTED_CHANGES' : 'CUSTOMER_CONFIRMED';
          db.prepare('UPDATE orders SET status = ?, stock_reserved = 1, updated_at = ? WHERE id = ?').run(
            nextStatus,
            nowIso,
            orderId
          );
        } else if (responseType === 'REQUEST_CHANGES') {
          if (currentStatus !== 'AWAITING_CUSTOMER_CONFIRMATION' && currentStatus !== 'PROPOSAL_SENT') {
            throw new Error(`Cannot request changes from status ${currentStatus}.`);
          }
          nextStatus = 'PENDING_STORE_REVIEW';
          eventType = 'CUSTOMER_REQUESTED_CHANGES';
          db.prepare('UPDATE orders SET status = ?, customer_note = ?, updated_at = ? WHERE id = ?').run(
            nextStatus,
            note || String(order.customer_note || ''),
            nowIso,
            orderId
          );
        } else {
          // CANCEL_ORDER
          if (currentStatus === 'COMPLETED' || currentStatus === 'REJECTED' || currentStatus === 'CANCELLED') {
            throw new Error(`Cannot cancel order in status ${currentStatus}.`);
          }
          if (Number(order.stock_reserved) && !Number(order.stock_deducted)) {
            const items = db
              .prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?')
              .all(orderId) as Array<{ product_id: string; quantity: number }>;
            for (const it of items) {
              db.prepare(
                'UPDATE products SET reserved_quantity = MAX(0, reserved_quantity - ?), updated_at = ? WHERE id = ?'
              ).run(it.quantity, nowIso, it.product_id);
            }
          }
          nextStatus = 'CANCELLED';
          eventType = 'ORDER_CANCELLED';
          db.prepare('UPDATE orders SET status = ?, stock_reserved = 0, updated_at = ? WHERE id = ?').run(
            nextStatus,
            nowIso,
            orderId
          );
        }

        db.prepare(`
          INSERT INTO customer_responses (order_id, receipt_id, customer_id, response_type, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(orderId, latestReceipt?.id || '', user.id, responseType, note, nowIso);

        db.prepare(`
          INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
          VALUES (?, ?, ?, 'CUSTOMER', ?, ?)
        `).run(orderId, eventType, user.id, note || `Customer responded: ${responseType}`, nowIso);

        createNotification({
          recipientShopId: String(order.shop_id),
          recipientUserId: String(shop?.owner_id || ''),
          orderId,
          title: `Customer response on ${order.order_number}`,
          body: `${user.displayName}: ${responseType.replace(/_/g, ' ')}${note ? ` — ${note}` : ''}`,
          type: 'CUSTOMER_RESPONSE',
        });
      });

      broadcastEvent('order_updated', { orderId, shopId: String(order.shop_id), customerId: user.id });
      res.json({ order: hydrateV2Order(orderId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not record response.' });
    }
  });

  // Shopkeeper advances fulfillment after customer confirmation (CONFIRMED -> PREPARING -> READY -> OUT -> COMPLETED)
  app.patch('/api/v2/orders/:orderId/fulfillment', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (user.role !== 'SHOPKEEPER' || String(order.shop_id) !== user.storeId) {
      res.status(403).json({ error: 'Forbidden: only the store owner can update fulfillment.' });
      return;
    }
    const nextStatus = String(req.body?.status || '').toUpperCase() as OrderStatus;
    const currentStatus = String(order.status) as OrderStatus;
    const fulfillment = String(order.fulfillment_type) as FulfillmentType;
    if (!canTransitionOrderStatus(currentStatus, nextStatus, fulfillment)) {
      res.status(409).json({ error: `Invalid transition from ${currentStatus} to ${nextStatus}.` });
      return;
    }
    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      if (nextStatus === 'COMPLETED' && !Number(order.stock_deducted)) {
        const items = db
          .prepare('SELECT product_id, product_name_snapshot, quantity FROM order_items WHERE order_id = ?')
          .all(orderId) as Array<{ product_id: string; product_name_snapshot: string; quantity: number }>;
        for (const it of items) {
          db.prepare(`
            UPDATE products
            SET stock_quantity = MAX(0, stock_quantity - ?),
                reserved_quantity = MAX(0, reserved_quantity - ?),
                updated_at = ?
            WHERE id = ?
          `).run(it.quantity, Number(order.stock_reserved) ? it.quantity : 0, nowIso, it.product_id);
        }
        db.prepare('UPDATE orders SET status = ?, stock_reserved = 0, stock_deducted = 1, updated_at = ? WHERE id = ?').run(
          nextStatus,
          nowIso,
          orderId
        );
      } else {
        db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, nowIso, orderId);
      }
      db.prepare(`
        INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
        VALUES (?, ?, ?, 'SHOPKEEPER', ?, ?)
      `).run(orderId, nextStatus === 'COMPLETED' ? 'ORDER_COMPLETED' : 'STATUS_UPDATED', user.id, `Status changed to ${nextStatus}`, nowIso);

      createNotification({
        recipientUserId: String(order.customer_id),
        orderId,
        title: `Order ${order.order_number}: ${nextStatus.replace(/_/g, ' ')}`,
        body: `Your order at ${order.shop_name} is now ${nextStatus.replace(/_/g, ' ').toLowerCase()}.`,
        type: 'ORDER_STATUS',
      });
    });
    broadcastEvent('order_updated', { orderId, shopId: user.storeId, customerId: String(order.customer_id) });
    res.json({ order: hydrateV2Order(orderId) });
  });

  // Customer marks UPI payment sent (NEVER marks VERIFIED_PAID — only PENDING_VERIFICATION)
  app.post('/api/v2/orders/:orderId/payment/mark-sent', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!payment) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (user.role !== 'CUSTOMER' || String(payment.customer_id) !== user.id) {
      res.status(403).json({ error: 'Forbidden: only the order customer can mark UPI payment sent.' });
      return;
    }
    if (String(payment.payment_status) !== 'UNPAID') {
      res.status(409).json({ error: `Payment is already ${payment.payment_status}.` });
      return;
    }
    const reference = String(req.body?.gatewayReference || '').trim().slice(0, 80);
    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      db.prepare(`
        UPDATE payments
        SET payment_status = 'PENDING_VERIFICATION', gateway_reference = ?, customer_marked_sent_at = ?, updated_at = ?
        WHERE order_id = ?
      `).run(reference, nowIso, nowIso, orderId);
      db.prepare(`UPDATE orders SET payment_status = 'PENDING_VERIFICATION', updated_at = ? WHERE id = ?`).run(nowIso, orderId);
      db.prepare(`
        INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
        VALUES (?, 'PAYMENT_STATUS_CHANGED', ?, 'CUSTOMER', ?, ?)
      `).run(orderId, user.id, `Customer reported UPI sent (pending shopkeeper verification).${reference ? ` Ref: ${reference}` : ''}`, nowIso);

      const shop = db.prepare('SELECT owner_id FROM shops WHERE id = ?').get(String(payment.shop_id)) as { owner_id?: string } | undefined;
      createNotification({
        recipientShopId: String(payment.shop_id),
        recipientUserId: String(shop?.owner_id || ''),
        orderId,
        title: 'UPI verification requested',
        body: `${user.displayName} reported UPI payment sent. Please verify in your bank/UPI app before marking paid.`,
        type: 'PAYMENT',
      });
    });
    broadcastEvent('payment_updated', { orderId, shopId: String(payment.shop_id), customerId: user.id });
    res.json({ order: hydrateV2Order(orderId) });
  });

  // Shopkeeper verifies payment (Cash collected OR UPI verified in bank app)
  app.post('/api/v2/orders/:orderId/payment/verify', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { orderId } = req.params;
    const payment = db.prepare('SELECT * FROM payments WHERE order_id = ?').get(orderId) as Record<string, unknown> | undefined;
    if (!payment) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    if (user.role !== 'SHOPKEEPER' || String(payment.shop_id) !== user.storeId) {
      res.status(403).json({ error: 'Forbidden: only the store owner can verify payment collection.' });
      return;
    }
    if (String(payment.payment_status) === 'VERIFIED_PAID') {
      res.status(409).json({ error: 'Payment is already verified as paid.' });
      return;
    }
    const reference = String(req.body?.gatewayReference || payment.gateway_reference || '').trim().slice(0, 80);
    const nowIso = new Date().toISOString();
    runInTransaction(db, () => {
      db.prepare(`
        UPDATE payments
        SET payment_status = 'VERIFIED_PAID', gateway_reference = ?, verified_by = ?, verified_at = ?, updated_at = ?
        WHERE order_id = ?
      `).run(reference, user.id, nowIso, nowIso, orderId);
      db.prepare(`UPDATE orders SET payment_status = 'VERIFIED_PAID', updated_at = ? WHERE id = ?`).run(nowIso, orderId);
      db.prepare(`
        INSERT INTO order_events (order_id, event_type, actor_id, actor_role, note, created_at)
        VALUES (?, 'PAYMENT_STATUS_CHANGED', ?, 'SHOPKEEPER', ?, ?)
      `).run(orderId, user.id, `Shopkeeper verified payment (${payment.payment_method}).`, nowIso);

      createNotification({
        recipientUserId: String(payment.customer_id),
        orderId,
        title: 'Payment verified',
        body: `Your ${String(payment.payment_method).replace(/_/g, ' ')} payment was verified by the store.`,
        type: 'PAYMENT',
      });
    });
    broadcastEvent('payment_updated', { orderId, shopId: user.storeId, customerId: String(payment.customer_id) });
    res.json({ order: hydrateV2Order(orderId) });
  });

  // ==================== NOTIFICATIONS ====================
  app.get('/api/v2/notifications', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const rows =
      user.role === 'SHOPKEEPER'
        ? db
            .prepare(
              'SELECT * FROM notifications WHERE recipient_user_id = ? OR recipient_shop_id = ? ORDER BY id DESC LIMIT 40'
            )
            .all(user.id, user.storeId)
        : db
            .prepare('SELECT * FROM notifications WHERE recipient_user_id = ? ORDER BY id DESC LIMIT 40')
            .all(user.id);
    res.json({ notifications: rows });
  });

  app.patch('/api/v2/notifications/:id/read', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid notification ID.' });
      return;
    }
    db.prepare(
      'UPDATE notifications SET is_read = 1 WHERE id = ? AND (recipient_user_id = ? OR recipient_shop_id = ?)'
    ).run(id, user.id, user.storeId);
    res.json({ ok: true });
  });
}
