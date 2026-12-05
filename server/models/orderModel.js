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

    const shippingCost = shippingType === 'express' ? 30000 : subtotal >= 500000 ? 0 : 25000;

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

    const { rows } = await client.query(
      `INSERT INTO orders (
         id, code, customer, phone, email, account_email, address, city, date_str,
         subtotal, shipping_cost, discount, total, status, payment_method, items, applied_voucher_code
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'Đang xử lý', $14, $15::jsonb, $16)
       RETURNING *`,
      [
        id, orderCode, fullName, String(phone || '').trim(), normalizedEmail, accountEmail,
        fullAddress, String(city || '').trim(), dateStr,
        subtotal, shippingCost, discount, total, paymentMethod === 'BANK' ? 'BANK' : 'COD',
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

async function listOrders({ page = 1, limit = 8 } = {}) {
  const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 8));
  const safePage = Math.max(1, parseInt(page, 10) || 1);

  const countRes = await query('SELECT COUNT(*)::int AS total FROM orders');
  const total = countRes.rows[0]?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const clampedPage = Math.min(safePage, totalPages);
  const offset = (clampedPage - 1) * safeLimit;

  const { rows } = await query(
    'SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT $1 OFFSET $2',
    [safeLimit, offset]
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
  const { rows } = await query('SELECT code, date_str, total, status, items FROM orders ORDER BY created_at DESC');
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
  const allowed = ['Đang xử lý', 'Đang giao hàng', 'Đã hoàn thành', 'Đã hủy'];
  if (!allowed.includes(newStatus)) {
    const err = new Error('Trạng thái đơn hàng không hợp lệ.');
    err.status = 400;
    throw err;
  }

  return withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM orders WHERE code = $1 OR id = $1 FOR UPDATE', [code]);
    if (!rows[0]) return null;

    const order = mapOrder(rows[0]);
    const oldStatus = order.status;

    await client.query('UPDATE orders SET status = $2 WHERE id = $1', [order.id, newStatus]);

    let voucherRefunded = false;
    if (newStatus === 'Đã hủy' && oldStatus !== 'Đã hủy') {
      await restoreStockForOrder(client, order);
      if (order.appliedVoucherCode) {
        const targetEmail = order.accountEmail || order.email;
        voucherRefunded = await userModel.setCustomerVoucherUsed(client, targetEmail, order.appliedVoucherCode, false);
      }
    }

    return {
      order: { ...order, status: newStatus },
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
};
