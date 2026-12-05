const { query } = require('../db');
const { hashPassword } = require('../utils/password');

function safeJson(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || '',
    address: row.address || '',
    role: row.role || 'customer',
    date: row.date_str || '',
    avatar: row.avatar || '',
    isBlocked: Boolean(row.is_blocked),
    vouchers: safeJson(row.vouchers, []),
  };
}

async function findByEmailWithPassword(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const { rows } = await query('SELECT * FROM users WHERE LOWER(email) = $1 LIMIT 1', [normalized]);
  return rows[0] || null;
}

async function findById(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
  return sanitizeUser(rows[0]);
}

async function findByIdWithPassword(id) {
  const { rows } = await query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
  return rows[0] || null;
}

async function listCustomers() {
  const { rows } = await query("SELECT * FROM users WHERE role = 'customer' ORDER BY created_at DESC");
  return rows.map(sanitizeUser);
}

async function countCustomers() {
  const { rows } = await query("SELECT COUNT(*)::int AS total FROM users WHERE role = 'customer'");
  return rows[0]?.total || 0;
}

async function createCustomer({ name, email, phone = '', address = '', password }) {
  const id = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const dateStr = new Date().toISOString().split('T')[0];

  const { rows } = await query(
    `INSERT INTO users (id, name, email, phone, address, password, role, date_str, vouchers)
     VALUES ($1, $2, $3, $4, $5, $6, 'customer', $7, '[]'::jsonb)
     RETURNING *`,
    [
      id,
      String(name || '').trim(),
      normalizedEmail,
      String(phone || '').trim(),
      String(address || '').trim(),
      hashPassword(password),
      dateStr,
    ]
  );

  return sanitizeUser(rows[0]);
}

async function updateProfile(id, { name, phone, address }) {
  const { rows } = await query(
    `UPDATE users
     SET name = $2, phone = $3, address = $4
     WHERE id = $1
     RETURNING *`,
    [id, String(name || '').trim(), String(phone || '').trim(), String(address || '').trim()]
  );

  return sanitizeUser(rows[0]);
}

async function updatePassword(id, newPlainPassword) {
  await query('UPDATE users SET password = $2 WHERE id = $1', [id, hashPassword(newPlainPassword)]);
}

async function resetPasswordByEmailAndPhone(email, phone, newPlainPassword) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const normalizedPhone = String(phone || '').trim();
  if (!normalizedEmail || !normalizedPhone) return false;

  const { rows } = await query(
    `SELECT id, phone FROM users WHERE LOWER(email) = $1 LIMIT 1`,
    [normalizedEmail]
  );

  const user = rows[0];
  if (!user || !user.phone || user.phone.trim() !== normalizedPhone) {
    return false;
  }

  await updatePassword(user.id, newPlainPassword);
  return true;
}

async function addVoucherToAllCustomers(client, voucherEntry) {
  const runner = client || { query };
  const { rows } = await runner.query("SELECT id, vouchers FROM users WHERE role = 'customer'");

  for (const row of rows) {
    const current = safeJson(row.vouchers, []);
    if (!current.some((v) => v.code === voucherEntry.code)) {
      current.push(voucherEntry);
      await runner.query('UPDATE users SET vouchers = $2::jsonb WHERE id = $1', [
        row.id,
        JSON.stringify(current),
      ]);
    }
  }
}

async function removeVoucherFromAllCustomers(client, code) {
  const runner = client || { query };
  const { rows } = await runner.query("SELECT id, vouchers FROM users WHERE role = 'customer'");

  for (const row of rows) {
    const current = safeJson(row.vouchers, []);
    const filtered = current.filter((v) => v.code !== code);
    if (filtered.length !== current.length) {
      await runner.query('UPDATE users SET vouchers = $2::jsonb WHERE id = $1', [
        row.id,
        JSON.stringify(filtered),
      ]);
    }
  }
}

async function setCustomerVoucherUsed(client, userEmail, code, used, orderCode = null) {
  if (!userEmail || !code) return false;
  const runner = client || { query };
  const { rows } = await runner.query('SELECT id, vouchers FROM users WHERE LOWER(email) = $1 LIMIT 1', [
    userEmail.trim().toLowerCase(),
  ]);
  const user = rows[0];
  if (!user) return false;

  const vouchers = safeJson(user.vouchers, []);
  const target = vouchers.find((v) => v.code === code);
  if (!target) return false;

  if (used) {
    target.used = true;
    target.usedOrderCode = orderCode;
  } else {
    if (!target.used) return false;
    target.used = false;
    delete target.usedOrderCode;
  }

  await runner.query('UPDATE users SET vouchers = $2::jsonb WHERE id = $1', [
    user.id,
    JSON.stringify(vouchers),
  ]);
  return true;
}

module.exports = {
  sanitizeUser,
  findByEmailWithPassword,
  findById,
  findByIdWithPassword,
  listCustomers,
  countCustomers,
  createCustomer,
  updateProfile,
  updatePassword,
  resetPasswordByEmailAndPhone,
  addVoucherToAllCustomers,
  removeVoucherFromAllCustomers,
  setCustomerVoucherUsed,
};
