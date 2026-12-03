require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Ensure PostgreSQL is connected before handling any API request (critical for Vercel cold starts)
app.use('/api', async (req, res, next) => {
  await db.ensureConnected();
  next();
});

// Lightweight bootstrap endpoint (everything except heavy product payloads)
app.get('/api/bootstrap', async (req, res) => {
  try {
    const data = await db.getBootstrapData();
    res.json({ ...data, dbConnected: db.isPostgresConnected() });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET all data
app.get('/api/db', async (req, res) => {
  const data = await db.getAllData();
  res.json(data);
});

// Full DB Sync endpoint
app.post('/api/sync', async (req, res) => {
  const { products, posts, users, vouchers, orders } = req.body;
  const currentData = await db.getAllData();
  if (products && Array.isArray(products)) currentData.products = products;
  if (posts && Array.isArray(posts)) currentData.posts = posts;
  if (users && Array.isArray(users)) currentData.users = users;
  if (vouchers && Array.isArray(vouchers)) currentData.vouchers = vouchers;
  if (orders && Array.isArray(orders)) currentData.orders = orders;
  await db.syncAllData(currentData);
  res.json({ success: true, db: currentData });
});

// PRODUCTS API
app.get('/api/products', async (req, res) => {
  if (req.query.paginated === '1' || req.query.limit !== undefined) {
    const page = await db.getProductsPage(req.query.limit, req.query.offset);
    return res.json(page);
  }
  const data = await db.getAllData();
  res.json(data.products || []);
});

// Route thêm sản phẩm
app.post('/api/products', async (req, res) => {
  try {
    const productData = req.body;
    const savedProduct = await db.addProduct(productData);
    res.status(201).json({ success: true, product: savedProduct });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.put('/api/products/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const existing = await db.getProductById(id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }
    const merged = { ...existing, ...req.body, id };
    const saved = await db.addProduct(merged);
    res.json({ success: true, product: saved });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.delete('/api/products/:id', async (req, res) => {
  try {
    const id = req.params.id;
    await db.deleteProductFromDb(id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POSTS API
app.get('/api/posts', async (req, res) => {
  const data = await db.getAllData();
  res.json(data.posts || []);
});

app.post('/api/posts', async (req, res) => {
  const data = await db.getAllData();
  const newPost = req.body;
  if (!newPost.id) {
    newPost.id = 'post-' + Date.now();
  }
  data.posts = data.posts || [];
  data.posts.unshift(newPost);
  await db.syncAllData(data);
  res.json({ success: true, post: newPost });
});

app.put('/api/posts/:id', async (req, res) => {
  const data = await db.getAllData();
  const id = req.params.id;
  const updatedPost = req.body;
  const idx = (data.posts || []).findIndex(p => p.id === id);
  if (idx !== -1) {
    data.posts[idx] = { ...data.posts[idx], ...updatedPost };
    await db.syncAllData(data);
    res.json({ success: true, post: data.posts[idx] });
  } else {
    res.status(404).json({ success: false, message: 'Post not found' });
  }
});

app.delete('/api/posts/:id', async (req, res) => {
  const id = req.params.id;
  await db.deletePostFromDb(id);
  const data = await db.getAllData();
  data.posts = (data.posts || []).filter(p => p.id !== id);
  await db.syncAllData(data);
  res.json({ success: true });
});

// VOUCHERS API
app.get('/api/vouchers', async (req, res) => {
  const data = await db.getAllData();
  res.json(data.vouchers || []);
});

// Route thêm voucher
app.post('/api/vouchers', async (req, res) => {
  try {
    const voucherData = req.body;
    const savedVoucher = await db.addVoucher(voucherData);
    res.status(201).json({ success: true, voucher: savedVoucher });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

app.delete('/api/vouchers/:id', async (req, res) => {
  const id = req.params.id;
  await db.deleteVoucherFromDb(id);
  const data = await db.getAllData();
  data.vouchers = (data.vouchers || []).filter(v => v.id !== id && v.code !== id);
  await db.syncAllData(data);
  res.json({ success: true });
});

// USERS API
app.get('/api/users', async (req, res) => {
  const data = await db.getAllData();
  res.json(data.users || []);
});

app.post('/api/users', async (req, res) => {
  const data = await db.getAllData();
  const newUser = req.body;
  data.users = data.users || [];
  const existing = data.users.find(u => u.email.toLowerCase() === newUser.email.toLowerCase());
  if (existing) {
    return res.status(400).json({ success: false, message: 'Email đã tồn tại' });
  }
  data.users.push(newUser);
  await db.syncAllData(data);
  res.json({ success: true, user: newUser });
});

// ORDERS API
app.get('/api/orders', async (req, res) => {
  const data = await db.getAllData();
  res.json(data.orders || []);
});

app.post('/api/orders', async (req, res) => {
  const data = await db.getAllData();
  const newOrder = req.body;
  data.orders = data.orders || [];
  data.orders.unshift(newOrder);

  // Deduct stock for ordered items
  if (newOrder.items && Array.isArray(newOrder.items)) {
    newOrder.items.forEach(item => {
      const prod = (data.products || []).find(p => p.id === item.id);
      if (prod) {
        prod.sales = (prod.sales || 0) + item.qty;
        if (prod.stock && prod.stock[item.size] !== undefined) {
          prod.stock[item.size] = Math.max(0, prod.stock[item.size] - item.qty);
        }
      }
    });
  }

  await db.syncAllData(data);
  res.json({ success: true, order: newOrder });
});

app.put('/api/orders/:id', async (req, res) => {
  const data = await db.getAllData();
  const id = req.params.id;
  const { status } = req.body;
  const order = (data.orders || []).find(o => o.code === id || o.id === id);
  if (order) {
    order.status = status;
    await db.syncAllData(data);
    res.json({ success: true, order });
  } else {
    res.status(404).json({ success: false, message: 'Order not found' });
  }
});

if (require.main === module) {
  db.initPostgres();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Backend Central DB Server listening on http://0.0.0.0:${PORT}`);
  });
}

module.exports = app;
