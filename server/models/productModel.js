const { query } = require('../db');

function safeJson(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapProduct(row) {
  if (!row) return null;
  const sizes = safeJson(row.sizes, []);
  const stock = safeJson(row.stock, {});
  const images = safeJson(row.images, []);
  const isSale = Boolean(row.is_sale && row.sale_price && row.sale_price < row.price);
  return {
    id: row.id,
    name: row.name,
    price: row.price,
    sku: row.sku || '',
    category: row.category || '',
    images,
    desc: row.desc_text || '',
    sizes,
    stock,
    isSale,
    salePrice: row.sale_price,
    effectivePrice: isSale ? row.sale_price : row.price,
    sales: row.sales || 0,
    createdAt: row.created_at,
  };
}

async function listProducts({ category = 'Tất cả', search = '', sale = 'ALL', sort = 'newest', page = 1, limit = 8 } = {}) {
  const conditions = [];
  const params = [];

  if (category && category !== 'Tất cả' && category !== 'ALL') {
    params.push(category.trim());
    conditions.push(`UPPER(TRIM(category)) = UPPER($${params.length})`);
  }

  if (search && search.trim()) {
    params.push(`%${search.trim()}%`);
    const idx = params.length;
    conditions.push(`(name ILIKE $${idx} OR sku ILIKE $${idx} OR desc_text ILIKE $${idx})`);
  }

  if (sale === 'SALE') {
    conditions.push(`(is_sale = true AND sale_price IS NOT NULL AND sale_price < price)`);
  } else if (sale === 'NORMAL') {
    conditions.push(`(is_sale = false OR sale_price IS NULL OR sale_price >= price)`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  let orderClause = 'ORDER BY created_at DESC, id DESC';
  if (sort === 'price-asc') {
    orderClause = 'ORDER BY COALESCE(CASE WHEN is_sale AND sale_price < price THEN sale_price END, price) ASC';
  } else if (sort === 'price-desc') {
    orderClause = 'ORDER BY COALESCE(CASE WHEN is_sale AND sale_price < price THEN sale_price END, price) DESC';
  }

  const safeLimit = Math.max(1, Math.min(50, parseInt(limit, 10) || 8));
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const offset = (safePage - 1) * safeLimit;

  const countRes = await query(`SELECT COUNT(*)::int AS total FROM products ${whereClause}`, params);
  const total = countRes.rows[0]?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const clampedPage = Math.min(safePage, totalPages);
  const clampedOffset = (clampedPage - 1) * safeLimit;

  const rowsRes = await query(
    `SELECT * FROM products ${whereClause} ${orderClause} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, safeLimit, clampedOffset]
  );

  return {
    products: rowsRes.rows.map(mapProduct),
    total,
    page: clampedPage,
    limit: safeLimit,
    totalPages,
  };
}

async function getProductById(id) {
  const { rows } = await query('SELECT * FROM products WHERE id = $1 LIMIT 1', [id]);
  return mapProduct(rows[0]);
}

async function getBestSellers(limit = 5) {
  const { rows } = await query('SELECT * FROM products ORDER BY sales DESC, created_at DESC LIMIT $1', [limit]);
  return rows.map(mapProduct);
}

async function countProducts() {
  const { rows } = await query('SELECT COUNT(*)::int AS total FROM products');
  return rows[0]?.total || 0;
}

function normalizeProductPayload(data) {
  const price = parseInt(data.price, 10) || 0;
  const isSale = Boolean(data.isSale);
  const rawSale = data.salePrice !== null && data.salePrice !== undefined && data.salePrice !== ''
    ? parseInt(data.salePrice, 10)
    : null;
  const salePrice = isSale && rawSale && rawSale > 0 && rawSale < price ? rawSale : null;

  const stock = data.stock && typeof data.stock === 'object'
    ? {
        S: Math.max(0, parseInt(data.stock.S, 10) || 0),
        M: Math.max(0, parseInt(data.stock.M, 10) || 0),
        L: Math.max(0, parseInt(data.stock.L, 10) || 0),
      }
    : { S: 10, M: 10, L: 10 };

  const sizes = Object.entries(stock)
    .filter(([, qty]) => qty > 0)
    .map(([size]) => size);

  const images = Array.isArray(data.images) ? data.images.filter(Boolean).slice(0, 5) : [];

  return {
    name: String(data.name || '').trim(),
    price,
    sku: String(data.sku || `SP${Math.floor(1000 + Math.random() * 9000)}`).trim(),
    category: String(data.category || 'DRESS').trim(),
    images,
    desc: String(data.desc || '').trim(),
    sizes,
    stock,
    isSale: Boolean(isSale && salePrice !== null),
    salePrice,
  };
}

async function createProduct(data) {
  const p = normalizeProductPayload(data);
  const id = `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const { rows } = await query(
    `INSERT INTO products (id, name, price, sku, category, images, desc_text, sizes, stock, is_sale, sale_price, sales)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9::jsonb, $10, $11, 0)
     RETURNING *`,
    [
      id, p.name, p.price, p.sku, p.category,
      JSON.stringify(p.images), p.desc, JSON.stringify(p.sizes),
      JSON.stringify(p.stock), p.isSale, p.salePrice,
    ]
  );

  return mapProduct(rows[0]);
}

async function updateProduct(id, data) {
  const existing = await getProductById(id);
  if (!existing) return null;

  const merged = normalizeProductPayload({ ...existing, ...data });

  const { rows } = await query(
    `UPDATE products
     SET name = $2, price = $3, sku = $4, category = $5,
         images = $6::jsonb, desc_text = $7, sizes = $8::jsonb,
         stock = $9::jsonb, is_sale = $10, sale_price = $11
     WHERE id = $1
     RETURNING *`,
    [
      id, merged.name, merged.price, merged.sku, merged.category,
      JSON.stringify(merged.images), merged.desc, JSON.stringify(merged.sizes),
      JSON.stringify(merged.stock), merged.isSale, merged.salePrice,
    ]
  );

  return mapProduct(rows[0]);
}

async function deleteProduct(id) {
  const { rowCount } = await query('DELETE FROM products WHERE id = $1', [id]);
  return rowCount > 0;
}

module.exports = {
  mapProduct,
  listProducts,
  getProductById,
  getBestSellers,
  countProducts,
  createProduct,
  updateProduct,
  deleteProduct,
};
