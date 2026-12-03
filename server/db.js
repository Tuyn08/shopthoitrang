require('dotenv').config();
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const DB_FILE = path.join(__dirname, 'data', 'db.json');

// Read JSON database helper (Stubbed out for pure PostgreSQL mode)
function readJSONDB() {
  return { products: [], posts: [], users: [], vouchers: [], orders: [] };
}

// Write JSON database helper (Stubbed out for pure PostgreSQL mode)
function writeJSONDB(data) {
  return true;
}

// PostgreSQL configuration
const rawConnectionString = process.env.DATABASE_URL;
const pgHost = process.env.PGHOST || 'localhost';
const isSupabasePooler = pgHost.includes('pooler.supabase.com');
const rawPort = parseInt(process.env.PGPORT || '5432', 10);
// On Vercel Serverless with Supabase Pooler, prefer Transaction Mode (6543) over Session Mode (5432, limited to 15 clients)
const pgPort = (process.env.VERCEL && isSupabasePooler && rawPort === 5432) ? 6543 : rawPort;
const isCloudOrSupabase = (rawConnectionString && (rawConnectionString.includes('supabase') || rawConnectionString.includes('sslmode='))) ||
  pgHost.includes('supabase') ||
  process.env.DB_SSL === 'true';

const poolConfig = rawConnectionString
  ? { connectionString: rawConnectionString }
  : {
      host: pgHost,
      port: pgPort,
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || 'postgres',
      database: process.env.PGDATABASE || 'depvathom',
    };

const pool = new Pool({
  ...poolConfig,
  max: process.env.VERCEL ? 1 : 2,
  idleTimeoutMillis: 5000,
  allowExitOnIdle: true,
  connectionTimeoutMillis: 10000, // 10 seconds timeout for remote cloud DB
  ...(isCloudOrSupabase ? { ssl: { rejectUnauthorized: false } } : {}),
});

pool.on('error', (err) => {
  console.error('PostgreSQL pool notice:', err.message);
});

let isPostgresConnected = false;
let inFlightInit = null;
let cachedAllData = null;
let lastCacheTime = 0;
let inFlightGetAllData = null;
const CACHE_TTL_MS = 30000;

function invalidateCache() {
  cachedAllData = null;
  lastCacheTime = 0;
}

// Initialize PostgreSQL Tables
async function initPostgres() {
  if (isPostgresConnected) return true;
  if (inFlightInit) return inFlightInit;

  inFlightInit = (async () => {
    let client = null;
    try {
      client = await pool.connect();
      isPostgresConnected = true;
      console.log('✅ PostgreSQL connected successfully (Pure PostgreSQL Mode)!');

      // Create tables
      await client.query(`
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
        password VARCHAR(200) NOT NULL,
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
        code VARCHAR(100) NOT NULL,
        customer VARCHAR(200),
        phone VARCHAR(50),
        email VARCHAR(200),
        address TEXT,
        date_str VARCHAR(50),
        total INT DEFAULT 0,
        status VARCHAR(100) DEFAULT 'Đang xử lý',
        payment_method VARCHAR(100),
        items JSONB DEFAULT '[]'::jsonb,
        applied_voucher_code VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      ALTER TABLE users ADD COLUMN IF NOT EXISTS vouchers JSONB DEFAULT '[]'::jsonb;
      ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS desc_text TEXT;
    `);

    // Ensure default admin user exists
    const resUser = await client.query('SELECT COUNT(*) FROM users');
    if (parseInt(resUser.rows[0].count) === 0) {
      console.log('Seeding PostgreSQL with default admin user...');
      await seedUsers(client, [
        {
          id: 'admin-1',
          name: 'Admin Đẹp và Thơm',
          email: 'admin@depvathom.vn',
          password: 'admin123',
          role: 'admin',
          date: '2026-01-01'
        }
      ]);
    }

      return true;
    } catch (err) {
      isPostgresConnected = false;
      console.warn('⚠️ PostgreSQL connection notice:', err.message);
      return false;
    } finally {
      if (client) client.release();
      inFlightInit = null;
    }
  })();

  return inFlightInit;
}

async function ensureConnected() {
  if (isPostgresConnected) return true;
  return initPostgres();
}

// Seed Helpers
async function seedProducts(client, products) {
  for (const p of products) {
    const prodId = p.id || ('prod-' + Date.now() + Math.random().toString(36).substr(2, 4));
    p.id = prodId;
    const price = parseInt(p.price) || 0;
    const salePrice = (p.salePrice !== null && p.salePrice !== undefined && !isNaN(parseInt(p.salePrice)) && p.salePrice !== '') ? parseInt(p.salePrice) : null;
    const sales = parseInt(p.sales) || 0;
    const imagesJson = typeof p.images === 'string' ? p.images : JSON.stringify(p.images || []);
    const sizesJson = typeof p.sizes === 'string' ? p.sizes : JSON.stringify(p.sizes || []);
    const stockJson = typeof p.stock === 'string' ? p.stock : JSON.stringify(p.stock || {});

    await client.query(
      `INSERT INTO products (id, name, price, sku, category, images, desc_text, sizes, stock, is_sale, sale_price, sales)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         price = EXCLUDED.price,
         sku = EXCLUDED.sku,
         category = EXCLUDED.category,
         images = EXCLUDED.images,
         desc_text = EXCLUDED.desc_text,
         sizes = EXCLUDED.sizes,
         stock = EXCLUDED.stock,
         is_sale = EXCLUDED.is_sale,
         sale_price = EXCLUDED.sale_price,
         sales = EXCLUDED.sales`,
      [
        prodId, p.name || '', price, p.sku || '', p.category || '',
        imagesJson, p.desc || '', sizesJson,
        stockJson, Boolean(p.isSale), salePrice, sales
      ]
    );
  }
}

async function seedPosts(client, posts) {
  for (const p of posts) {
    const postId = p.id || ('post-' + Date.now() + Math.random().toString(36).substr(2, 4));
    p.id = postId;
    const likes = parseInt(p.likes) || 0;
    const comments = parseInt(p.comments) || 0;
    const shares = parseInt(p.shares) || 0;

    await client.query(
      `INSERT INTO posts (id, author, author_avatar, date_str, time_str, content, image, likes, comments, shares, category)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO UPDATE SET
         author = EXCLUDED.author,
         author_avatar = EXCLUDED.author_avatar,
         date_str = EXCLUDED.date_str,
         time_str = EXCLUDED.time_str,
         content = EXCLUDED.content,
         image = EXCLUDED.image,
         likes = EXCLUDED.likes,
         comments = EXCLUDED.comments,
         shares = EXCLUDED.shares,
         category = EXCLUDED.category`,
      [
        postId, p.author || '', p.authorAvatar || '', p.date || '', p.time || '',
        p.content || '', p.image || '', likes, comments, shares, p.category || ''
      ]
    );
  }
}

async function seedUsers(client, users) {
  for (const u of users) {
    const userId = u.id || u.email || ('u-' + Date.now() + Math.random().toString(36).substr(2, 4));
    u.id = userId;
    const vouchersJson = typeof u.vouchers === 'string' ? u.vouchers : JSON.stringify(u.vouchers || []);

    await client.query(
      `INSERT INTO users (id, name, email, password, role, date_str, avatar, is_blocked, vouchers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         password = EXCLUDED.password,
         role = EXCLUDED.role,
         date_str = EXCLUDED.date_str,
         avatar = EXCLUDED.avatar,
         is_blocked = EXCLUDED.is_blocked,
         vouchers = EXCLUDED.vouchers`,
      [
        userId, u.name || '', u.email || '', u.password || '', u.role || 'customer',
        u.date || '', u.avatar || '', Boolean(u.isBlocked), vouchersJson
      ]
    );
  }
}

async function seedVouchers(client, vouchers) {
  for (const v of vouchers) {
    const voucherId = v.id || (v.code ? ('vouch-' + v.code) : ('vouch-' + Date.now() + Math.random().toString(36).substr(2, 4)));
    v.id = voucherId;
    const discountPercent = parseInt(v.discountPercent !== undefined ? v.discountPercent : v.discount) || 0;
    const minOrder = parseInt(v.minOrder) || 0;
    const descText = v.desc || '';

    await client.query(
      `INSERT INTO vouchers (id, code, discount_percent, min_order, expiry_date, desc_text, is_used, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         discount_percent = EXCLUDED.discount_percent,
         min_order = EXCLUDED.min_order,
         expiry_date = EXCLUDED.expiry_date,
         desc_text = EXCLUDED.desc_text,
         is_used = EXCLUDED.is_used,
         is_active = EXCLUDED.is_active`,
      [
        voucherId, v.code || '', discountPercent, minOrder,
        v.expiryDate || '', descText, Boolean(v.isUsed), v.isActive !== undefined ? Boolean(v.isActive) : true
      ]
    );
  }
}

async function seedOrders(client, orders) {
  for (const o of orders) {
    const orderId = o.id || o.code || ('ord-' + Date.now() + Math.random().toString(36).substr(2, 4));
    o.id = orderId;
    const total = parseInt(o.total) || 0;
    const itemsJson = typeof o.products === 'string' ? o.products : JSON.stringify(o.products || o.items || []);

    await client.query(
      `INSERT INTO orders (id, code, customer, phone, email, address, date_str, total, status, payment_method, items, applied_voucher_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         customer = EXCLUDED.customer,
         phone = EXCLUDED.phone,
         email = EXCLUDED.email,
         address = EXCLUDED.address,
         date_str = EXCLUDED.date_str,
         total = EXCLUDED.total,
         status = EXCLUDED.status,
         payment_method = EXCLUDED.payment_method,
         items = EXCLUDED.items,
         applied_voucher_code = EXCLUDED.applied_voucher_code`,
      [
        orderId, o.code || '', o.customer || '', o.phone || '', o.email || '',
        o.address || '', o.date || '', total, o.status || 'Đang xử lý',
        o.paymentMethod || '', itemsJson, o.appliedVoucherCode || null
      ]
    );
  }
}

function safeParseJson(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapProductRow(r) {
  return {
    id: r.id,
    name: r.name,
    price: r.price,
    sku: r.sku,
    category: r.category,
    images: safeParseJson(r.images, []),
    desc: r.desc_text,
    sizes: safeParseJson(r.sizes, []),
    stock: safeParseJson(r.stock, {}),
    isSale: r.is_sale,
    salePrice: r.sale_price,
    sales: r.sales
  };
}

function mapPostRow(r) {
  return {
    id: r.id,
    author: r.author,
    authorAvatar: r.author_avatar,
    date: r.date_str,
    time: r.time_str,
    content: r.content,
    image: r.image,
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    category: r.category
  };
}

function mapUserRow(r) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    password: r.password,
    role: r.role,
    date: r.date_str,
    avatar: r.avatar,
    isBlocked: r.is_blocked,
    vouchers: safeParseJson(r.vouchers, [])
  };
}

function mapVoucherRow(r) {
  return {
    id: r.id,
    code: r.code,
    discount: r.discount_percent,
    discountPercent: r.discount_percent,
    minOrder: r.min_order,
    expiryDate: r.expiry_date,
    desc: r.desc_text || `Mã giảm giá ${r.code} (${r.discount_percent}%)`,
    isUsed: r.is_used,
    isActive: r.is_active
  };
}

function mapOrderRow(r) {
  return {
    id: r.id,
    code: r.code,
    customer: r.customer,
    phone: r.phone,
    email: r.email,
    address: r.address,
    date: r.date_str,
    total: r.total,
    status: r.status,
    paymentMethod: r.payment_method,
    products: safeParseJson(r.items, []),
    appliedVoucherCode: r.applied_voucher_code
  };
}

async function getBootstrapData() {
  if (!(await ensureConnected())) {
    return { posts: [], users: [], vouchers: [], orders: [], productsTotal: 0 };
  }

  const [postsRes, usersRes, vouchersRes, ordersRes, countRes] = await Promise.all([
    pool.query('SELECT * FROM posts ORDER BY created_at DESC'),
    pool.query('SELECT * FROM users ORDER BY created_at ASC'),
    pool.query('SELECT * FROM vouchers ORDER BY created_at DESC'),
    pool.query('SELECT * FROM orders ORDER BY created_at DESC'),
    pool.query('SELECT COUNT(*)::int AS total FROM products')
  ]);

  return {
    posts: postsRes.rows.map(mapPostRow),
    users: usersRes.rows.map(mapUserRow),
    vouchers: vouchersRes.rows.map(mapVoucherRow),
    orders: ordersRes.rows.map(mapOrderRow),
    productsTotal: countRes.rows[0]?.total || 0
  };
}

async function getProductsPage(limit = 8, offset = 0) {
  if (!(await ensureConnected())) {
    return { products: [], total: 0 };
  }

  const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 8));
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);

  const [rowsRes, countRes] = await Promise.all([
    pool.query('SELECT * FROM products ORDER BY created_at DESC, id ASC LIMIT $1 OFFSET $2', [safeLimit, safeOffset]),
    pool.query('SELECT COUNT(*)::int AS total FROM products')
  ]);

  return {
    products: rowsRes.rows.map(mapProductRow),
    total: countRes.rows[0]?.total || 0
  };
}

async function getProductById(id) {
  if (!(await ensureConnected())) return null;
  const res = await pool.query('SELECT * FROM products WHERE id = $1 LIMIT 1', [id]);
  return res.rows[0] ? mapProductRow(res.rows[0]) : null;
}

async function fetchFreshAllData() {
  if (inFlightGetAllData) {
    return inFlightGetAllData;
  }

  inFlightGetAllData = (async () => {
    try {
      const [productsRes, postsRes, usersRes, vouchersRes, ordersRes] = await Promise.all([
        pool.query('SELECT * FROM products ORDER BY created_at DESC, id ASC'),
        pool.query('SELECT * FROM posts ORDER BY created_at DESC'),
        pool.query('SELECT * FROM users ORDER BY created_at ASC'),
        pool.query('SELECT * FROM vouchers ORDER BY created_at DESC'),
        pool.query('SELECT * FROM orders ORDER BY created_at DESC')
      ]);

      const products = productsRes.rows.map(mapProductRow);
      const posts = postsRes.rows.map(mapPostRow);
      const users = usersRes.rows.map(mapUserRow);
      const vouchers = vouchersRes.rows.map(mapVoucherRow);
      const orders = ordersRes.rows.map(mapOrderRow);

      cachedAllData = { products, posts, users, vouchers, orders };
      lastCacheTime = Date.now();
      return cachedAllData;
    } finally {
      inFlightGetAllData = null;
    }
  })();

  return inFlightGetAllData;
}

// Database API Interface
async function getAllData(forceRefresh = false) {
  if (!isPostgresConnected) {
    await initPostgres();
    if (!isPostgresConnected) {
      return readJSONDB();
    }
  }

  try {
    if (!forceRefresh && cachedAllData) {
      if (Date.now() - lastCacheTime >= CACHE_TTL_MS) {
        // Stale-while-revalidate: serve cache fast and refresh in background
        fetchFreshAllData().catch(err => console.error('Background refresh notice:', err.message));
      }
      return {
        products: [...cachedAllData.products],
        posts: [...cachedAllData.posts],
        users: [...cachedAllData.users],
        vouchers: [...cachedAllData.vouchers],
        orders: [...cachedAllData.orders]
      };
    }

    const fresh = await fetchFreshAllData();
    return {
      products: [...fresh.products],
      posts: [...fresh.posts],
      users: [...fresh.users],
      vouchers: [...fresh.vouchers],
      orders: [...fresh.orders]
    };
  } catch (err) {
    console.error('Error fetching PostgreSQL data:', err);
    if (cachedAllData) {
      return {
        products: [...cachedAllData.products],
        posts: [...cachedAllData.posts],
        users: [...cachedAllData.users],
        vouchers: [...cachedAllData.vouchers],
        orders: [...cachedAllData.orders]
      };
    }
    return readJSONDB();
  }
}

async function syncAllData({ products, posts, users, vouchers, orders }) {
  if (!isPostgresConnected) {
    const fullData = readJSONDB();
    if (products && Array.isArray(products)) fullData.products = products;
    if (posts && Array.isArray(posts)) fullData.posts = posts;
    if (users && Array.isArray(users)) fullData.users = users;
    if (vouchers && Array.isArray(vouchers)) fullData.vouchers = vouchers;
    if (orders && Array.isArray(orders)) fullData.orders = orders;
    writeJSONDB(fullData);
    return true;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (products && Array.isArray(products)) {
      if (products.length > 0) {
        const ids = products.map(p => p.id);
        await client.query('DELETE FROM products WHERE id NOT IN (' + ids.map((_, i) => '$' + (i + 1)).join(',') + ')', ids);
      } else {
        await client.query('DELETE FROM products');
      }
      await seedProducts(client, products);
    }
    if (posts && Array.isArray(posts)) {
      if (posts.length > 0) {
        const ids = posts.map(p => p.id);
        await client.query('DELETE FROM posts WHERE id NOT IN (' + ids.map((_, i) => '$' + (i + 1)).join(',') + ')', ids);
      } else {
        await client.query('DELETE FROM posts');
      }
      await seedPosts(client, posts);
    }
    if (users && Array.isArray(users)) {
      if (users.length > 0) {
        const ids = users.map(u => u.id || u.email);
        await client.query('DELETE FROM users WHERE id NOT IN (' + ids.map((_, i) => '$' + (i + 1)).join(',') + ')', ids);
      } else {
        await client.query('DELETE FROM users');
      }
      await seedUsers(client, users);
    }
    if (vouchers && Array.isArray(vouchers)) {
      if (vouchers.length > 0) {
        const ids = vouchers.map(v => v.id || ('vouch-' + (v.code || Date.now())));
        await client.query('DELETE FROM vouchers WHERE id NOT IN (' + ids.map((_, i) => '$' + (i + 1)).join(',') + ')', ids);
      } else {
        await client.query('DELETE FROM vouchers');
      }
      await seedVouchers(client, vouchers);
    }
    if (orders && Array.isArray(orders)) {
      if (orders.length > 0) {
        const ids = orders.map(o => o.id);
        await client.query('DELETE FROM orders WHERE id NOT IN (' + ids.map((_, i) => '$' + (i + 1)).join(',') + ')', ids);
      } else {
        await client.query('DELETE FROM orders');
      }
      await seedOrders(client, orders);
    }
    await client.query('COMMIT');
    if (cachedAllData) {
      if (products && Array.isArray(products)) cachedAllData.products = [...products];
      if (posts && Array.isArray(posts)) cachedAllData.posts = [...posts];
      if (users && Array.isArray(users)) cachedAllData.users = [...users];
      if (vouchers && Array.isArray(vouchers)) cachedAllData.vouchers = [...vouchers];
      if (orders && Array.isArray(orders)) cachedAllData.orders = [...orders];
      lastCacheTime = Date.now();
    }
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error syncing data to PostgreSQL:', err);
    return false;
  } finally {
    client.release();
  }
}

function upsertCachedItem(collectionKey, item, matchFn) {
  if (!cachedAllData) return;
  const list = cachedAllData[collectionKey] || [];
  const idx = list.findIndex(matchFn);
  if (idx >= 0) list[idx] = item;
  else list.unshift(item);
  cachedAllData[collectionKey] = list;
  lastCacheTime = Date.now();
}

function removeCachedItem(collectionKey, keepFn) {
  if (!cachedAllData) return;
  cachedAllData[collectionKey] = (cachedAllData[collectionKey] || []).filter(keepFn);
  lastCacheTime = Date.now();
}

// --- Thêm Sản Phẩm Mới Trực Tiếp ---
async function addProduct(product) {
  const id = product.id || ('prod_' + Date.now());
  const newProduct = { ...product, id };

  if (isPostgresConnected) {
    try {
      await pool.query(
        `INSERT INTO products (id, name, price, sku, category, images, desc_text, sizes, stock, is_sale, sale_price, sales)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           price = EXCLUDED.price,
           sku = EXCLUDED.sku,
           category = EXCLUDED.category,
           images = EXCLUDED.images,
           desc_text = EXCLUDED.desc_text,
           sizes = EXCLUDED.sizes,
           stock = EXCLUDED.stock,
           is_sale = EXCLUDED.is_sale,
           sale_price = EXCLUDED.sale_price,
           sales = EXCLUDED.sales;`,
        [
          newProduct.id,
          newProduct.name || '',
          parseInt(newProduct.price) || 0,
          newProduct.sku || '',
          newProduct.category || '',
          typeof newProduct.images === 'string' ? newProduct.images : JSON.stringify(newProduct.images || []),
          newProduct.desc || newProduct.desc_text || '',
          typeof newProduct.sizes === 'string' ? newProduct.sizes : JSON.stringify(newProduct.sizes || []),
          typeof newProduct.stock === 'string' ? newProduct.stock : JSON.stringify(newProduct.stock || {}),
          Boolean(newProduct.is_sale || newProduct.isSale),
          (newProduct.sale_price !== null && newProduct.sale_price !== undefined && newProduct.sale_price !== '' && !isNaN(parseInt(newProduct.sale_price))) ? parseInt(newProduct.sale_price) : ((newProduct.salePrice !== null && newProduct.salePrice !== undefined && newProduct.salePrice !== '' && !isNaN(parseInt(newProduct.salePrice))) ? parseInt(newProduct.salePrice) : null),
          parseInt(newProduct.sales) || 0
        ]
      );
      console.log(`✅ [PostgreSQL] Đã thêm sản phẩm thành công: ${newProduct.name}`);
      upsertCachedItem('products', newProduct, p => p.id === id);
    } catch (err) {
      console.error('❌ Lỗi thêm sản phẩm vào PostgreSQL:', err);
      throw err;
    }
  }

  // Backup vào local JSON
  const local = readJSONDB();
  local.products = local.products || [];
  const idx = local.products.findIndex(p => p.id === id);
  if (idx >= 0) local.products[idx] = newProduct;
  else local.products.unshift(newProduct);
  writeJSONDB(local);

  return newProduct;
}

// --- Thêm Voucher Mới Trực Tiếp ---
async function addVoucher(voucher) {
  const id = voucher.id || ('vouch_' + Date.now());
  const newVoucher = { ...voucher, id };

  if (isPostgresConnected) {
    try {
      await pool.query(
        `INSERT INTO vouchers (id, code, discount_percent, min_order, expiry_date, desc_text, is_used, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           code = EXCLUDED.code,
           discount_percent = EXCLUDED.discount_percent,
           min_order = EXCLUDED.min_order,
           expiry_date = EXCLUDED.expiry_date,
           desc_text = EXCLUDED.desc_text,
           is_used = EXCLUDED.is_used,
           is_active = EXCLUDED.is_active;`,
        [
          newVoucher.id,
          newVoucher.code || '',
          parseInt(newVoucher.discount_percent || newVoucher.discountPercent || newVoucher.discount) || 0,
          parseInt(newVoucher.min_order || newVoucher.minOrder) || 0,
          newVoucher.expiry_date || newVoucher.expiryDate || '',
          newVoucher.desc || newVoucher.desc_text || '',
          Boolean(newVoucher.is_used || newVoucher.isUsed),
          newVoucher.is_active !== undefined ? newVoucher.is_active : (newVoucher.isActive !== undefined ? newVoucher.isActive : true)
        ]
      );
      console.log(`✅ [PostgreSQL] Đã thêm voucher thành công: ${newVoucher.code}`);
      upsertCachedItem('vouchers', newVoucher, v => v.id === id || v.code === newVoucher.code);
    } catch (err) {
      console.error('❌ Lỗi thêm voucher vào PostgreSQL:', err);
      throw err;
    }
  }

  // Backup vào local JSON
  const local = readJSONDB();
  local.vouchers = local.vouchers || [];
  const idx = local.vouchers.findIndex(v => v.id === id || v.code === newVoucher.code);
  if (idx >= 0) local.vouchers[idx] = newVoucher;
  else local.vouchers.unshift(newVoucher);
  writeJSONDB(local);

  return newVoucher;
}

// --- Xóa Trực Tiếp Trên PostgreSQL ---
async function deleteProductFromDb(id) {
  if (isPostgresConnected) {
    try {
      await pool.query('DELETE FROM products WHERE id = $1', [id]);
      removeCachedItem('products', p => p.id !== id);
      console.log(`✅ [PostgreSQL] Đã xóa sản phẩm thành công: ${id}`);
    } catch (err) {
      console.error('❌ Lỗi xóa sản phẩm khỏi PostgreSQL:', err);
    }
  }
}

async function deleteVoucherFromDb(identifier) {
  if (isPostgresConnected) {
    try {
      await pool.query('DELETE FROM vouchers WHERE id = $1 OR code = $1', [identifier]);
      removeCachedItem('vouchers', v => v.id !== identifier && v.code !== identifier);
      console.log(`✅ [PostgreSQL] Đã xóa voucher thành công: ${identifier}`);
    } catch (err) {
      console.error('❌ Lỗi xóa voucher khỏi PostgreSQL:', err);
    }
  }
}

async function deletePostFromDb(id) {
  if (isPostgresConnected) {
    try {
      await pool.query('DELETE FROM posts WHERE id = $1', [id]);
      removeCachedItem('posts', p => p.id !== id);
      console.log(`✅ [PostgreSQL] Đã xóa bài viết thành công: ${id}`);
    } catch (err) {
      console.error('❌ Lỗi xóa bài viết khỏi PostgreSQL:', err);
    }
  }
}

module.exports = {
  initPostgres,
  ensureConnected,
  getAllData,
  getBootstrapData,
  getProductsPage,
  getProductById,
  syncAllData,
  addProduct,
  addVoucher,
  deleteProductFromDb,
  deleteVoucherFromDb,
  deletePostFromDb,
  isPostgresConnected: () => isPostgresConnected,
};
