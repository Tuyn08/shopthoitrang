require('dotenv').config({ quiet: true });
const { initDb } = require('../server/initDb');
const { withTransaction, pool } = require('../server/db');
const { hashPassword } = require('../server/utils/password');

const products = require('./data/products');
const vouchers = require('./data/vouchers');
const buildUsers = require('./data/users');
const posts = require('./data/posts');
const orders = require('./data/orders');

async function runSeed() {
  console.log('Starting seed for Đẹp và Thơm Boutique...');
  await initDb();

  const users = buildUsers(vouchers);

  await withTransaction(async (client) => {
    // 1. Seed Products
    for (const p of products) {
      await client.query(
        `INSERT INTO products (id, name, price, sku, category, images, desc_text, sizes, stock, is_sale, sale_price, sales)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9::jsonb, $10, $11, $12)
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
          p.id,
          p.name,
          p.price,
          p.sku,
          p.category,
          JSON.stringify(p.images),
          p.desc,
          JSON.stringify(p.sizes),
          JSON.stringify(p.stock),
          Boolean(p.isSale),
          p.salePrice,
          p.sales,
        ]
      );
    }

    // 2. Seed Vouchers
    for (const v of vouchers) {
      await client.query(
        `INSERT INTO vouchers (id, code, discount_percent, min_order, expiry_date, desc_text, is_used, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, false, $7)
         ON CONFLICT (code) DO UPDATE SET
           discount_percent = EXCLUDED.discount_percent,
           min_order = EXCLUDED.min_order,
           expiry_date = EXCLUDED.expiry_date,
           desc_text = EXCLUDED.desc_text,
           is_active = EXCLUDED.is_active`,
        [v.id, v.code, v.discountPercent, v.minOrder, v.expiryDate, v.desc, v.isActive]
      );
    }

    // 3. Seed Users (passwords hashed with scrypt)
    for (const u of users) {
      await client.query(
        `INSERT INTO users (id, name, email, phone, address, password, role, date_str, vouchers)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
         ON CONFLICT (email) DO UPDATE SET
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           address = EXCLUDED.address,
           role = EXCLUDED.role,
           vouchers = EXCLUDED.vouchers`,
        [
          u.id,
          u.name,
          u.email.toLowerCase(),
          u.phone,
          u.address,
          hashPassword(u.password),
          u.role,
          u.date,
          JSON.stringify(u.vouchers),
        ]
      );
    }

    // 4. Seed Blog Posts
    for (const post of posts) {
      await client.query(
        `INSERT INTO posts (id, title, excerpt, category, author, date_str, image, content)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           excerpt = EXCLUDED.excerpt,
           category = EXCLUDED.category,
           author = EXCLUDED.author,
           date_str = EXCLUDED.date_str,
           image = EXCLUDED.image,
           content = EXCLUDED.content`,
        [post.id, post.title, post.excerpt, post.category, post.author, post.date, post.image, post.content]
      );
    }

    // 5. Seed Orders
    for (const o of orders) {
      await client.query(
        `INSERT INTO orders (
           id, code, customer, phone, email, account_email, address, city, date_str,
           subtotal, shipping_cost, discount, total, status, payment_method, items, applied_voucher_code
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17)
         ON CONFLICT (id) DO UPDATE SET
           code = EXCLUDED.code,
           customer = EXCLUDED.customer,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           account_email = EXCLUDED.account_email,
           address = EXCLUDED.address,
           city = EXCLUDED.city,
           date_str = EXCLUDED.date_str,
           subtotal = EXCLUDED.subtotal,
           shipping_cost = EXCLUDED.shipping_cost,
           discount = EXCLUDED.discount,
           total = EXCLUDED.total,
           status = EXCLUDED.status,
           payment_method = EXCLUDED.payment_method,
           items = EXCLUDED.items,
           applied_voucher_code = EXCLUDED.applied_voucher_code`,
        [
          o.id,
          o.code,
          o.customer,
          o.phone,
          o.email,
          o.accountEmail,
          o.address,
          o.city,
          o.date,
          o.subtotal,
          o.shippingCost,
          o.discount,
          o.total,
          o.status,
          o.paymentMethod,
          JSON.stringify(o.items),
          o.appliedVoucherCode,
        ]
      );
    }
  });

  console.log(
    `Seed completed: ${products.length} products, ${vouchers.length} vouchers, ${users.length} users, ${posts.length} posts, ${orders.length} orders.`
  );
}

runSeed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
