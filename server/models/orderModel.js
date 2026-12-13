const { query, withTransaction } = require('../db');
const voucherModel = require('./voucherModel');
const userModel = require('./userModel');

function safeJson(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapOrder(row) {
  if (!row) return null;
  const products = safeJson(row.items, []);
  const computedSubtotal = products.reduce((sum, item) => sum + (item.price || 0) * (item.qty || 1), 0);
  return {
    id: row.id,
    code: row.code,
    customer: row.customer || '',
    phone: row.phone || '',
    email: row.email || '',
    accountEmail: row.account_email || null,
    address: row.address || '',
    city: row.city || '',
    date: row.date_str || '',
    subtotal: row.subtotal || computedSubtotal,
    shippingCost: row.shipping_cost || 0,
    discount: row.discount || 0,
    total: row.total || 0,
    status: row.status || 'Đang xử lý',
    paymentMethod: row.payment_method || 'COD',
    paymentStatus: row.payment_status || (row.payment_method === 'SEPAY' ? 'PENDING' : 'COD'),
    paymentExpiresAt: row.payment_expires_at || null,
    products,
    appliedVoucherCode: row.applied_voucher_code || null,
    createdAt: row.created_at,
  };
}

async function restoreStockForOrder(client, order) {
  for (const item of order.products || []) {
    if (!item.productId) continue;
    const { rows } = await client.query('SELECT id, stock, sales FROM products WHERE id = $1 FOR UPDATE', [
      item.productId,
    ]);
    if (!rows[0]) continue;

    const stock = safeJson(rows[0].stock, {});
    if (item.size && stock[item.size] !== undefined) {
      stock[item.size] = (parseInt(stock[item.size], 10) || 0) + (item.qty || 1);
    }
    const sizes = Object.entries(stock)
      .filter(([, q]) => q > 0)
      .map(([s]) => s);
    const sales = Math.max(0, (rows[0].sales || 0) - (item.qty || 1));

    await client.query(
      'UPDATE products SET stock = $2::jsonb, sizes = $3::jsonb, sales = $4 WHERE id = $1',
      [rows[0].id, JSON.stringify(stock), JSON.stringify(sizes), sales]
    );
  }
}

async function createOrder({
  firstName,
  lastName,
  email,
  phone,
  city,
  address,
  shippingType = 'standard',
  paymentMethod = 'COD',
  couponCode = null,
  items = [],
  user = null,
  preferredCode = null,
}) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('Giỏ hàng của bạn đang trống.');
    err.status = 400;
    throw err;
  }

  return withTransaction(async (client) => {
    const verifiedItems = [];
    let subtotal = 0;

    for (const rawItem of items) {
      const productId = rawItem.productId || rawItem.id;
      const size = String(rawItem.size || '').trim();
      const qty = Math.max(1, parseInt(rawItem.qty, 10) || 1);

      const { rows } = await client.query('SELECT * FROM products WHERE id = $1 FOR UPDATE', [productId]);
      const prod = rows[0];
      if (!prod) {
        const err = new Error(`Sản phẩm không tồn tại hoặc đã ngừng bán.`);
        err.status = 400;
        throw err;
      }

      const stock = safeJson(prod.stock, {});
      const avail = parseInt(stock[size], 10) || 0;
      if (avail < qty) {
        const err = new Error(`Sản phẩm "${prod.name}" size ${size} chỉ còn ${avail} chiếc trong kho.`);
        err.status = 400;
        throw err;
      }

      const unitPrice = prod.is_sale && prod.sale_price && prod.sale_price < prod.price ? prod.sale_price : prod.price;
      subtotal += unitPrice * qty;

      // Deduct stock
      stock[size] = avail - qty;
      const remainingSizes = Object.entries(stock)
        .filter(([, q]) => q > 0)
        .map(([s]) => s);
      const nextSales = (prod.sales || 0) + qty;

      await client.query(
        'UPDATE products SET stock = $2::jsonb, sizes = $3::jsonb, sales = $4 WHERE id = $1',
        [prod.id, JSON.stringify(stock), JSON.stringify(remainingSizes), nextSales]
      );

      verifiedItems.push({
        productId: prod.id,
        name: prod.name,
        price: unitPrice,
        size,
        qty,
      });
    }

    // Standard shipping temporarily set to 0 VND for low-value QR testing (restore `subtotal >= 500000 ? 0 : 25000` when needed)
    const shippingCost = shippingType === 'express' ? 30000 : 0;

    let discount = 0;
    let appliedVoucherCode = null;
    if (couponCode && String(couponCode).trim()) {
      const check = await voucherModel.validateVoucherForCheckout({
        code: couponCode,
        subtotal,
        user,
      });
      if (!check.valid) {
        const err = new Error(check.message);
        err.status = 400;
        throw err;
      }
      discount = check.discountValue;
      appliedVoucherCode = check.voucher.code;
    }

    const total = Math.max(0, subtotal + shippingCost - discount);
    const orderCode =
      preferredCode && /^DVT\d{6}$/.test(String(preferredCode).trim())
        ? String(preferredCode).trim()
        : `DVT${Math.floor(100000 + Math.random() * 900000)}`;
    const id = `ord-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const dateStr = new Date().toISOString().split('T')[0];
    const fullName = `${String(firstName || '').trim()} ${String(lastName || '').trim()}`.trim();
    const fullAddress = `${String(address || '').trim()}, ${String(city || '').trim()}`.replace(/^,\s*|,\s*$/g, '');
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const accountEmail = user ? user.email.toLowerCase() : null;

    const normalizedMethod = String(paymentMethod || '').toUpperCase() === 'SEPAY' ? 'SEPAY' : 'COD';
    const isOnline = normalizedMethod === 'SEPAY';
    const initialStatus = isOnline ? 'Chờ thanh toán' : 'Đang xử lý';
    const initialPaymentStatus = isOnline ? 'PENDING' : 'COD';
    const paymentExpiresAt = isOnline ? new Date(Date.now() + 15 * 60 * 1000) : null;

    const { rows } = await client.query(
      `INSERT INTO orders (
         id, code, customer, phone, email, account_email, address, city, date_str,
         subtotal, shipping_cost, discount, total, status, payment_method, payment_status, payment_expires_at,
         items, applied_voucher_code
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::jsonb, $19)
       RETURNING *`,
      [
        id, orderCode, fullName, String(phone || '').trim(), normalizedEmail, accountEmail,
        fullAddress, String(city || '').trim(), dateStr,
        subtotal, shippingCost, discount, total, initialStatus, normalizedMethod,
        initialPaymentStatus, paymentExpiresAt,
        JSON.stringify(verifiedItems), appliedVoucherCode,
      ]
    );

    if (appliedVoucherCode) {
      const targetEmail = accountEmail || normalizedEmail;
      await userModel.setCustomerVoucherUsed(client, targetEmail, appliedVoucherCode, true, orderCode);
    }

    return mapOrder(rows[0]);
  });
}

async function listOrders({ page = 1, limit = 8, search = '', status = 'ALL' } = {}) {
  const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 8));
  const safePage = Math.max(1, parseInt(page, 10) || 1);

  const conditions = [];
  const params = [];

  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    const idx = params.length;
    conditions.push(`(code ILIKE $${idx} OR customer ILIKE $${idx} OR phone ILIKE $${idx} OR email ILIKE $${idx})`);
  }

  if (status && status !== 'ALL') {
    if (status === 'Đã hủy') {
      conditions.push(`status ILIKE 'Đã hủy%'`);
    } else {
      params.push(String(status).trim());
      conditions.push(`status = $${params.length}`);
    }
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countRes = await query(`SELECT COUNT(*)::int AS total FROM orders ${whereClause}`, params);
  const total = countRes.rows[0]?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const clampedPage = Math.min(safePage, totalPages);
  const offset = (clampedPage - 1) * safeLimit;

  const { rows } = await query(
    `SELECT * FROM orders ${whereClause} ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, safeLimit, offset]
  );

  return {
    orders: rows.map(mapOrder),
    total,
    page: clampedPage,
    limit: safeLimit,
    totalPages,
  };
}

async function listAllForStats() {
  const { rows } = await query('SELECT code, date_str, total, status, payment_method, payment_status, items FROM orders ORDER BY created_at DESC');
  return rows.map(mapOrder);
}

async function findOrdersForUser(user) {
  if (!user) return [];
  const email = (user.email || '').trim().toLowerCase();
  const phone = (user.phone || '').trim();

  const { rows } = await query(
    `SELECT * FROM orders
     WHERE LOWER(COALESCE(account_email, '')) = $1
        OR (COALESCE(account_email, '') = '' AND (LOWER(COALESCE(email, '')) = $1 OR ($2 <> '' AND TRIM(COALESCE(phone, '')) = $2)))
     ORDER BY created_at DESC`,
    [email, phone]
  );

  return rows.map(mapOrder);
}

async function trackOrders({ code = '', contact = '' }) {
  const cleanCode = String(code || '').trim().replace(/^#/, '').toUpperCase();
  const cleanContact = String(contact || '').trim();

  if (!cleanCode && !cleanContact) {
    return [];
  }

  // Case 1: Both code and contact provided (exact match)
  if (cleanCode && cleanContact) {
    const { rows } = await query(
      `SELECT * FROM orders
       WHERE UPPER(code) = $1
         AND (LOWER(TRIM(COALESCE(email, ''))) = LOWER($2) OR TRIM(COALESCE(phone, '')) = $2)
       ORDER BY created_at DESC`,
      [cleanCode, cleanContact]
    );
    return rows.map(mapOrder);
  }

  // Case 2: Only order code provided
  if (cleanCode) {
    const { rows } = await query('SELECT * FROM orders WHERE UPPER(code) = $1 ORDER BY created_at DESC', [cleanCode]);
    return rows.map(mapOrder);
  }

  // Case 3: Lookup guest history by phone or email
  const { rows } = await query(
    `SELECT * FROM orders
     WHERE LOWER(TRIM(COALESCE(email, ''))) = LOWER($1)
        OR TRIM(COALESCE(phone, '')) = $1
     ORDER BY created_at DESC`,
    [cleanContact]
  );
  return rows.map(mapOrder);
}

async function cancelOrder({ code, user = null, contact = '' }) {
  const cleanCode = String(code || '').trim().replace(/^#/, '').toUpperCase();

  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM orders WHERE UPPER(code) = $1 FOR UPDATE', [cleanCode]);
    if (!rows[0]) {
      const err = new Error('Không tìm thấy đơn hàng.');
      err.status = 404;
      throw err;
    }

    const order = mapOrder(rows[0]);

    // Verify permission: owner (logged in) or matching contact (guest)
    let authorized = false;
    if (user && user.role === 'admin') {
      authorized = true;
    } else if (user) {
      const meEmail = (user.email || '').toLowerCase();
      const mePhone = (user.phone || '').trim();
      if (
        (order.accountEmail && order.accountEmail.toLowerCase() === meEmail) ||
        (!order.accountEmail && order.email.toLowerCase() === meEmail) ||
        (!order.accountEmail && mePhone && order.phone.trim() === mePhone)
      ) {
        authorized = true;
      }
    } else if (contact) {
      const cleanContact = contact.trim().toLowerCase();
      if (order.email.toLowerCase() === cleanContact || order.phone.trim().toLowerCase() === cleanContact) {
        authorized = true;
      }
    }

    if (!authorized) {
      const err = new Error('Bạn không có quyền hủy đơn hàng này. Vui lòng nhập đúng SĐT hoặc Email đặt hàng.');
      err.status = 403;
      throw err;
    }

    if (order.status !== 'Đang xử lý') {
      const err = new Error(`Không thể hủy đơn ở trạng thái "${order.status}".`);
      err.status = 400;
      throw err;
    }

    await client.query("UPDATE orders SET status = 'Đã hủy' WHERE id = $1", [order.id]);
    await restoreStockForOrder(client, order);

    let voucherRefunded = false;
    if (order.appliedVoucherCode) {
      const targetEmail = order.accountEmail || order.email;
      voucherRefunded = await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
    }

    return {
      order: { ...order, status: 'Đã hủy' },
      voucherRefunded,
    };
  });
}

async function updateOrderStatus(code, newStatus) {
  const allowed = ['Chờ thanh toán', 'Đã thanh toán', 'Đang xử lý', 'Đang giao hàng', 'Đã hoàn thành', 'Đã hủy'];
  if (!allowed.includes(newStatus)) {
    const err = new Error('Trạng thái đơn hàng không hợp lệ.');
    err.status = 400;
    throw err;
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM orders WHERE code = $1 OR id = $1 FOR UPDATE', [code]);
    if (!rows[0]) return null;

    const order = mapOrder(rows[0]);
    const oldStatus = order.status || '';
    const wasCancelled = oldStatus.includes('Đã hủy');

    let nextPaymentStatus = order.paymentStatus;
    if (newStatus === 'Đã thanh toán' || (newStatus === 'Đã hoàn thành' && order.paymentStatus === 'PENDING')) {
      nextPaymentStatus = 'PAID';
    } else if (newStatus === 'Đã hủy' && order.paymentStatus === 'PENDING') {
      nextPaymentStatus = 'CANCELLED';
    }

    await client.query('UPDATE orders SET status = $2, payment_status = $3 WHERE id = $1', [
      order.id,
      newStatus,
      nextPaymentStatus,
    ]);

    let voucherRefunded = false;
    if (newStatus === 'Đã hủy' && !wasCancelled) {
      await restoreStockForOrder(client, order);
      if (order.appliedVoucherCode) {
        const targetEmail = order.accountEmail || order.email;
        voucherRefunded = await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
      }
    }

    return {
      order: { ...order, status: newStatus, paymentStatus: nextPaymentStatus },
      voucherRefunded,
    };
  });
}

async function deleteOrder(code) {
  return withTransaction(async (client) => {
    const { rows } = await client.query('DELETE FROM orders WHERE code = $1 OR id = $1 RETURNING *', [code]);
    if (!rows[0]) return null;

    const order = mapOrder(rows[0]);
    let voucherRefunded = false;
    if (order.appliedVoucherCode) {
      const targetEmail = order.accountEmail || order.email;
      voucherRefunded = await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
    }

    return { order, voucherRefunded };
  });
}

async function getOrderByCode(code) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return null;
  const { rows } = await query('SELECT * FROM orders WHERE UPPER(code) = $1', [cleanCode]);
  return rows[0] ? mapOrder(rows[0]) : null;
}

async function expireOrderIfNeeded(client, row) {
  if (
    row.payment_status === 'PENDING' &&
    row.payment_expires_at &&
    new Date(row.payment_expires_at).getTime() <= Date.now()
  ) {
    const order = mapOrder(row);
    await restoreStockForOrder(client, order);
    if (order.appliedVoucherCode) {
      const targetEmail = order.accountEmail || order.email;
      await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
    }
    const { rows: updated } = await client.query(
      `UPDATE orders
       SET payment_status = 'CANCELLED', status = 'Đã hủy (Hết hạn thanh toán)'
       WHERE id = $1
       RETURNING *`,
      [row.id]
    );
    return mapOrder(updated[0]);
  }
  return mapOrder(row);
}

async function getOrderPaymentStatus(code) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) return null;

  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM orders WHERE UPPER(code) = $1 FOR UPDATE', [cleanCode]);
    if (!rows[0]) return null;

    const order = await expireOrderIfNeeded(client, rows[0]);
    return {
      code: order.code,
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      total: order.total,
      paymentExpiresAt: order.paymentExpiresAt,
      phone: order.phone,
    };
  });
}

async function markOrderPaidByGateway({ orderCode, amount, gatewayName = 'SePay' }) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  const numericAmount = Math.round(Number(amount) || 0);

  if (!cleanCode) {
    const err = new Error('Thiếu mã đơn hàng.');
    err.status = 400;
    throw err;
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM orders WHERE UPPER(code) = $1 FOR UPDATE', [cleanCode]);
    if (!rows[0]) {
      const err = new Error(`Không tìm thấy đơn hàng ${cleanCode}.`);
      err.status = 404;
      throw err;
    }

    const currentOrder = await expireOrderIfNeeded(client, rows[0]);

    if (currentOrder.paymentStatus === 'PAID') {
      return {
        idempotent: true,
        paid: true,
        message: 'Đơn hàng đã được thanh toán trước đó.',
        order: currentOrder,
      };
    }

    if (currentOrder.paymentStatus === 'CANCELLED' || currentOrder.status.includes('hủy')) {
      const err = new Error('Đơn hàng đã bị hủy hoặc hết hạn thanh toán.');
      err.status = 400;
      throw err;
    }

    if (numericAmount < currentOrder.total) {
      const err = new Error(`Số tiền thanh toán ${gatewayName} nhỏ hơn tổng đơn hàng.`);
      err.status = 400;
      throw err;
    }

    const { rows: updated } = await client.query(
      `UPDATE orders
       SET payment_status = 'PAID', status = 'Đã thanh toán'
       WHERE id = $1
       RETURNING *`,
      [currentOrder.id]
    );

    return {
      idempotent: false,
      paid: true,
      message: `Thanh toán ${gatewayName} thành công!`,
      order: mapOrder(updated[0]),
    };
  });
}

async function releaseExpiredPendingOrders() {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM orders
       WHERE payment_status = 'PENDING'
         AND payment_expires_at IS NOT NULL
         AND payment_expires_at <= NOW()
       FOR UPDATE SKIP LOCKED`
    );

    let releasedCount = 0;
    for (const row of rows) {
      const order = mapOrder(row);
      await restoreStockForOrder(client, order);
      if (order.appliedVoucherCode) {
        const targetEmail = order.accountEmail || order.email;
        await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
      }
      await client.query(
        `UPDATE orders
         SET payment_status = 'CANCELLED', status = 'Đã hủy (Hết hạn thanh toán)'
         WHERE id = $1`,
        [row.id]
      );
      releasedCount += 1;
    }
    return releasedCount;
  });
}

module.exports = {
  mapOrder,
  createOrder,
  listOrders,
  listAllForStats,
  findOrdersForUser,
  trackOrders,
  cancelOrder,
  updateOrderStatus,
  deleteOrder,
  getOrderByCode,
  getOrderPaymentStatus,
  markOrderPaidByGateway,
  releaseExpiredPendingOrders,
};
