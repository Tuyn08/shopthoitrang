const { query, withTransaction } = require('../db');
const userModel = require('./userModel');

function isVoucherExpired(voucher) {
  if (!voucher || !voucher.expiryDate) return false;
  const todayStr = new Date().toISOString().split('T')[0];
  return voucher.expiryDate < todayStr;
}

function mapVoucher(row) {
  if (!row) return null;
  const voucher = {
    id: row.id,
    code: row.code,
    discount: row.discount_percent,
    discountPercent: row.discount_percent,
    minOrder: row.min_order || 0,
    expiryDate: row.expiry_date || '',
    desc: row.desc_text || `Mã giảm giá ${row.code} (${row.discount_percent}%)`,
    isUsed: Boolean(row.is_used),
    isActive: row.is_active !== false,
  };
  voucher.isExpired = isVoucherExpired(voucher);
  return voucher;
}

async function listVouchers() {
  const { rows } = await query('SELECT * FROM vouchers ORDER BY created_at DESC');
  return rows.map(mapVoucher);
}

async function findByCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) return null;
  const { rows } = await query('SELECT * FROM vouchers WHERE UPPER(code) = $1 LIMIT 1', [normalized]);
  return mapVoucher(rows[0]);
}

async function validateVoucherForCheckout({ code, subtotal = 0, user = null }) {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized) {
    return { valid: false, message: 'Vui lòng nhập mã giảm giá.' };
  }

  const voucher = await findByCode(normalized);
  if (!voucher || !voucher.isActive) {
    return { valid: false, message: 'Mã giảm giá không tồn tại hoặc đã ngừng áp dụng.' };
  }

  if (voucher.isExpired) {
    return {
      valid: false,
      message: `Mã giảm giá ${voucher.code} đã hết hạn sử dụng! (Hạn dùng: ${voucher.expiryDate})`,
    };
  }

  if (voucher.minOrder > 0 && subtotal < voucher.minOrder) {
    return {
      valid: false,
      message: `Mã ${voucher.code} yêu cầu đơn tối thiểu ${new Intl.NumberFormat('vi-VN').format(voucher.minOrder)} đ.`,
    };
  }

  if (user && user.role === 'customer') {
    const freshUser = await userModel.findById(user.id);
    const walletItem = (freshUser?.vouchers || []).find((v) => v.code === voucher.code);
    if (!walletItem) {
      return { valid: false, message: 'Tài khoản của bạn chưa nhận được mã giảm giá này.' };
    }
    if (walletItem.used) {
      return { valid: false, message: `Mã giảm giá ${voucher.code} đã được bạn sử dụng cho đơn hàng trước.` };
    }
  }

  const discountValue = Math.round(subtotal * (voucher.discount / 100));
  return {
    valid: true,
    voucher,
    discountValue,
    message: `Áp dụng thành công mã ${voucher.code} giảm giá ${voucher.discount}%!`,
  };
}

async function createVoucher({ holiday = '', code, discount, minOrder = 0, expiryDate = '', desc = '' }) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  const discountPercent = Math.max(1, Math.min(95, parseInt(discount, 10) || 0));
  const safeMinOrder = Math.max(0, parseInt(minOrder, 10) || 0);
  const fullDesc = holiday ? `Ví Voucher ${holiday.trim()}: ${String(desc || '').trim()}` : String(desc || '').trim();
  const id = `vouch-${normalizedCode}`;

  return withTransaction(async (client) => {
    const existing = await client.query('SELECT id FROM vouchers WHERE UPPER(code) = $1 LIMIT 1', [normalizedCode]);
    if (existing.rows.length > 0) {
      const err = new Error('Mã code voucher này đã tồn tại trên hệ thống!');
      err.status = 409;
      throw err;
    }

    const { rows } = await client.query(
      `INSERT INTO vouchers (id, code, discount_percent, min_order, expiry_date, desc_text, is_used, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, false, true)
       RETURNING *`,
      [id, normalizedCode, discountPercent, safeMinOrder, expiryDate, fullDesc]
    );

    const created = mapVoucher(rows[0]);

    await userModel.addVoucherToAllCustomers(client, {
      id: created.id,
      code: created.code,
      discount: created.discount,
      discountPercent: created.discountPercent,
      minOrder: created.minOrder,
      expiryDate: created.expiryDate,
      desc: created.desc,
      used: false,
    });

    return created;
  });
}

async function deleteVoucher(idOrCode) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      'DELETE FROM vouchers WHERE id = $1 OR UPPER(code) = UPPER($1) RETURNING code',
      [idOrCode]
    );
    if (rows.length === 0) return false;
    await userModel.removeVoucherFromAllCustomers(client, rows[0].code);
    return true;
  });
}

module.exports = {
  isVoucherExpired,
  mapVoucher,
  listVouchers,
  findByCode,
  validateVoucherForCheckout,
  createVoucher,
  deleteVoucher,
};
