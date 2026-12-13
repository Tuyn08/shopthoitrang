const express = require('express');
const productModel = require('../models/productModel');
const orderModel = require('../models/orderModel');
const userModel = require('../models/userModel');
const voucherModel = require('../models/voucherModel');
const postModel = require('../models/postModel');
const { requireAdminApi } = require('../middleware/auth');

const router = express.Router();

// Protect every route in this router
router.use(requireAdminApi);

// 1. STATS
router.get('/stats', async (req, res, next) => {
  try {
    const [orders, totalProducts, totalCustomers, bestSellers] = await Promise.all([
      orderModel.listAllForStats(),
      productModel.countProducts(),
      userModel.countCustomers(),
      productModel.getBestSellers(5),
    ]);

    const activeOrders = orders.filter((o) => !String(o.status || '').includes('Đã hủy') && o.status !== 'Chờ thanh toán');
    const pendingOrders = orders.filter((o) => ['Chờ thanh toán', 'Đang xử lý', 'Đã thanh toán'].includes(o.status)).length;
    const revenue = activeOrders.reduce((sum, o) => sum + (o.total || 0), 0);

    res.json({
      success: true,
      revenue,
      totalOrders: orders.length,
      pendingOrders,
      totalProducts,
      totalCustomers,
      bestSellers,
      orders: activeOrders.map((o) => ({ date: o.date, total: o.total })),
    });
  } catch (err) {
    next(err);
  }
});

// 2. PRODUCTS CRUD
router.get('/products', async (req, res, next) => {
  try {
    const result = await productModel.listProducts({
      category: req.query.category || 'ALL',
      search: req.query.search || '',
      sale: req.query.sale || 'ALL',
      page: req.query.page || 1,
      limit: req.query.limit || 8,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.get('/products/:id', async (req, res, next) => {
  try {
    const product = await productModel.getProductById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm.' });
    }
    res.json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

router.post('/products', async (req, res, next) => {
  try {
    if (!req.body.name || !req.body.price) {
      return res.status(400).json({ success: false, message: 'Tên và giá sản phẩm là bắt buộc.' });
    }
    const product = await productModel.createProduct(req.body);
    res.status(201).json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

router.put('/products/:id', async (req, res, next) => {
  try {
    const product = await productModel.updateProduct(req.params.id, req.body);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm.' });
    }
    res.json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  try {
    const ok = await productModel.deleteProduct(req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy sản phẩm.' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// 3. ORDERS MANAGEMENT
router.get('/orders', async (req, res, next) => {
  try {
    const result = await orderModel.listOrders({
      page: req.query.page || 1,
      limit: req.query.limit || 8,
      search: req.query.search || '',
      status: req.query.status || 'ALL',
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.put('/orders/:code/status', async (req, res, next) => {
  try {
    const result = await orderModel.updateOrderStatus(req.params.code, req.body.status);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

router.delete('/orders/:code', async (req, res, next) => {
  try {
    const result = await orderModel.deleteOrder(req.params.code);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

// 4. CUSTOMERS & VOUCHERS
router.get('/customers', async (req, res, next) => {
  try {
    const customers = await userModel.listCustomers();
    res.json({ success: true, customers });
  } catch (err) {
    next(err);
  }
});

router.get('/vouchers', async (req, res, next) => {
  try {
    const vouchers = await voucherModel.listVouchers();
    res.json({ success: true, vouchers });
  } catch (err) {
    next(err);
  }
});

router.post('/vouchers', async (req, res, next) => {
  try {
    if (!req.body.code || !req.body.discount) {
      return res.status(400).json({ success: false, message: 'Mã code và % giảm giá là bắt buộc.' });
    }
    const voucher = await voucherModel.createVoucher(req.body);
    res.status(201).json({ success: true, voucher });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

router.delete('/vouchers/:id', async (req, res, next) => {
  try {
    const ok = await voucherModel.deleteVoucher(req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy voucher.' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// 5. BLOG POSTS CRUD
router.get('/posts', async (req, res, next) => {
  try {
    const posts = await postModel.listPosts();
    res.json({ success: true, posts });
  } catch (err) {
    next(err);
  }
});

router.post('/posts', async (req, res, next) => {
  try {
    if (!req.body.title || !req.body.content) {
      return res.status(400).json({ success: false, message: 'Tiêu đề và nội dung bài viết là bắt buộc.' });
    }
    const post = await postModel.createPost(req.body);
    res.status(201).json({ success: true, post });
  } catch (err) {
    next(err);
  }
});

router.put('/posts/:id', async (req, res, next) => {
  try {
    const post = await postModel.updatePost(req.params.id, req.body);
    if (!post) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết.' });
    }
    res.json({ success: true, post });
  } catch (err) {
    next(err);
  }
});

router.delete('/posts/:id', async (req, res, next) => {
  try {
    const ok = await postModel.deletePost(req.params.id);
    if (!ok) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết.' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
