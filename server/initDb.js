const { pool } = require('./db');
const { hashPassword, isHashed } = require('./utils/password');

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(100) PRIMARY KEY,
    name TEXT NOT NULL,
    price INT NOT NULL DEFAULT 0,
    sku VARCHAR(100),
    category VARCHAR(100),
    images JSONB DEFAULT '[]'::jsonb,
    desc_text TEXT,
    sizes JSONB DEFAULT '[]'::jsonb,
    stock JSONB DEFAULT '{}'::jsonb,
    is_sale BOOLEAN DEFAULT false,
    sale_price INT,
    sales INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS posts (
    id VARCHAR(100) PRIMARY KEY,
    title TEXT,
    excerpt TEXT,
    author VARCHAR(200),
    author_avatar TEXT,
    date_str VARCHAR(50),
    time_str VARCHAR(50),
    content TEXT,
    image TEXT,
    likes INT DEFAULT 0,
    comments INT DEFAULT 0,
    shares INT DEFAULT 0,
    category VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    email VARCHAR(200) UNIQUE NOT NULL,
    phone VARCHAR(50) DEFAULT '',
    address TEXT DEFAULT '',
    password VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'customer',
    date_str VARCHAR(50),
    avatar TEXT,
    is_blocked BOOLEAN DEFAULT false,
    vouchers JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS vouchers (
    id VARCHAR(100) PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    discount_percent INT DEFAULT 0,
    min_order INT DEFAULT 0,
    expiry_date VARCHAR(50),
    desc_text TEXT,
    is_used BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(100) PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    customer VARCHAR(200),
    phone VARCHAR(50),
    email VARCHAR(200),
    account_email VARCHAR(200),
    address TEXT,
    city VARCHAR(120),
    date_str VARCHAR(50),
    subtotal INT DEFAULT 0,
    shipping_cost INT DEFAULT 0,
    discount INT DEFAULT 0,
    total INT DEFAULT 0,
    status VARCHAR(100) DEFAULT 'Đang xử lý',
    payment_method VARCHAR(100),
    payment_status VARCHAR(50) DEFAULT 'PENDING',
    payment_expires_at TIMESTAMP,
    items JSONB DEFAULT '[]'::jsonb,
    applied_voucher_code VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Safe migrations for existing databases
  ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(50) DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '';
  ALTER TABLE users ADD COLUMN IF NOT EXISTS vouchers JSONB DEFAULT '[]'::jsonb;
  ALTER TABLE users ALTER COLUMN password TYPE VARCHAR(255);

  ALTER TABLE posts ADD COLUMN IF NOT EXISTS title TEXT;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS excerpt TEXT;

  ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS desc_text TEXT;

  ALTER TABLE orders ADD COLUMN IF NOT EXISTS account_email VARCHAR(200);
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS city VARCHAR(120);
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal INT DEFAULT 0;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping_cost INT DEFAULT 0;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount INT DEFAULT 0;
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(50) DEFAULT 'PENDING';
  ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMP;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_code ON orders (code);
`;

async function initDb() {
  const client = await pool.connect();
  try {
    await client.query(SCHEMA_SQL);

    // Ensure at least one admin exists
    const { rows } = await client.query("SELECT id, password FROM users WHERE role = 'admin' LIMIT 1");
    if (rows.length === 0) {
      const adminEmail = process.env.ADMIN_EMAIL || 'admin@depvathom.vn';
      const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
      await client.query(
        `INSERT INTO users (id, name, email, phone, address, password, role, date_str, vouchers)
         VALUES ($1, $2, $3, $4, $5, $6, 'admin', $7, '[]'::jsonb)
         ON CONFLICT (email) DO NOTHING`,
        [
          'admin-1',
          'Admin Đẹp và Thơm',
          adminEmail,
          '02836222206',
          '2 Trần Doãn Khanh, Đa Kao, Quận 1, TP. HCM',
          hashPassword(adminPass),
          new Date().toISOString().split('T')[0],
        ]
      );
      console.log(`Seeded default admin (${adminEmail})`);
    } else if (!isHashed(rows[0].password)) {
      // Upgrade legacy plaintext admin password to scrypt hash
      await client.query('UPDATE users SET password = $1 WHERE id = $2', [
        hashPassword(rows[0].password),
        rows[0].id,
      ]);
    }

    console.log('PostgreSQL connected & schema ready.');
    return true;
  } finally {
    client.release();
  }
}

module.exports = { initDb };
