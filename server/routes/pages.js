const express = require('express');
const productModel = require('../models/productModel');
const postModel = require('../models/postModel');
const orderModel = require('../models/orderModel');
const voucherModel = require('../models/voucherModel');
const { requireAuthPage, requireAdminPage } = require('../middleware/auth');

const router = express.Router();

const CATEGORIES = ['Tất cả', 'DRESS', 'TOP & BLOUSE', 'TOP & SKIRT', 'PANTS', 'SLEEP WEAR', 'ACCESSORIES'];

// Home / Storefront
router.get('/', async (req, res, next) => {
  try {
    const activeCategory = req.query.category || 'Tất cả';
    const searchQuery = (req.query.q || '').trim();
    const sortOption = req.query.sort || 'newest';
    const page = parseInt(req.query.page, 10) || 1;

    const result = await productModel.listProducts({
      category: activeCategory,
      search: searchQuery,
      sort: sortOption,
      page,
      limit: 8,
    });

    res.render('home', {
      pageTitle: 'Cửa Hàng',
      activeNav: 'home',
      categories: CATEGORIES,
      activeCategory,
      searchQuery,
      sortOption,
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

// Product Detail
router.get('/products/:id', async (req, res, next) => {
  try {
    const product = await productModel.getProductById(req.params.id);
    if (!product) {
      return res.redirect('/');
    }
    res.render('product-detail', {
      pageTitle: product.name,
      activeNav: 'home',
      product,
    });
  } catch (err) {
    next(err);
  }
});

// Cart & Checkout
router.get('/cart', (req, res) => {
  res.render('cart', {
    pageTitle: 'Giỏ Hàng & Thanh Toán',
    activeNav: 'cart',
  });
});

// VietQR Payment & Mock Bank Simulator
router.get('/payment/:code', async (req, res, next) => {
  try {
    const order = await orderModel.getOrderByCode(req.params.code);
    if (!order) {
      return res.redirect('/track-order');
    }

    const bankId = process.env.VIETQR_BANK_ID || 'MB';
    const accountNo = process.env.VIETQR_ACCOUNT_NO || '0369888999';
    const accountName = process.env.VIETQR_ACCOUNT_NAME || 'DEP VA THOM BOUTIQUE';
    const qrUrl = `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.png?amount=${order.total}&addInfo=${encodeURIComponent(order.code)}&accountName=${encodeURIComponent(accountName)}`;

    res.render('payment', {
      pageTitle: `Thanh Toán Đơn Hàng #${order.code}`,
      activeNav: 'cart',
      order,
      bankInfo: { bankId, accountNo, accountName },
      qrUrl,
      webhookApiKey: process.env.WEBHOOK_API_KEY || 'dvt-webhook-secret-2026',
    });
  } catch (err) {
    next(err);
  }
});

// Guest Order Tracking & History
router.get('/track-order', async (req, res, next) => {
  try {
    const code = (req.query.code || '').trim();
    const contact = (req.query.contact || '').trim();
    const searched = Boolean(code || contact);
    const orders = searched ? await orderModel.trackOrders({ code, contact }) : [];

    res.render('track-order', {
      pageTitle: 'Tra Cứu Đơn Hàng',
      activeNav: 'track-order',
      queryCode: code,
      queryContact: contact,
      searched,
      orders,
    });
  } catch (err) {
    next(err);
  }
});

// About Page
router.get('/about', (req, res) => {
  res.render('about', {
    pageTitle: 'Giới Thiệu',
    activeNav: 'about',
  });
});

// Blog List
router.get('/blog', async (req, res, next) => {
  try {
    const posts = await postModel.listPosts();
    res.render('blog', {
      pageTitle: 'Blog & Nhật Ký Cửa Hàng',
      activeNav: 'blog',
      posts,
    });
  } catch (err) {
    next(err);
  }
});

// Blog Detail
router.get('/blog/:id', async (req, res, next) => {
  try {
    const post = await postModel.getPostById(req.params.id);
    if (!post) {
      return res.redirect('/blog');
    }
    res.render('blog-detail', {
      pageTitle: post.title,
      activeNav: 'blog',
      post,
    });
  } catch (err) {
    next(err);
  }
});

// Customer Profile (Edit Profile + Voucher Wallet + Order History)
router.get('/profile', requireAuthPage, async (req, res, next) => {
  try {
    const activeTab = req.query.tab || 'info';
    const orders = await orderModel.findOrdersForUser(req.user);
    const vouchers = (req.user.vouchers || []).map((v) => ({
      ...v,
      isExpired: voucherModel.isVoucherExpired(v),
    }));

    res.render('profile', {
      pageTitle: 'Tài Khoản Của Tôi',
      activeNav: 'profile',
      activeTab,
      vouchers,
      orders,
    });
  } catch (err) {
    next(err);
  }
});

// Admin Portal
router.get('/admin', requireAdminPage, (req, res) => {
  res.render('admin', {
    pageTitle: 'Quản Trị Viên',
    activeNav: 'admin',
    categories: CATEGORIES.filter((c) => c !== 'Tất cả'),
  });
});

module.exports = router;
