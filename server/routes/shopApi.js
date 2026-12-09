const express = require('express');
const productModel = require('../models/productModel');
const voucherModel = require('../models/voucherModel');
const orderModel = require('../models/orderModel');

const router = express.Router();

// Public product listing
router.get('/products', async (req, res, next) => {
  try {
    const result = await productModel.listProducts({
      category: req.query.category || 'Tất cả',
      search: req.query.q || '',
      sort: req.query.sort || 'newest',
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

// Validate voucher before checkout
router.post('/vouchers/validate', async (req, res, next) => {
  try {
    const code = String(req.body.code || '').trim();
    const subtotal = Math.max(0, parseInt(req.body.subtotal, 10) || 0);
    const result = await voucherModel.validateVoucherForCheckout({
      code,
      subtotal,
      user: req.user,
    });
    res.status(result.valid ? 200 : 400).json({ success: result.valid, ...result });
  } catch (err) {
    next(err);
  }
});

// Create order (Guest or Member — server computes price, deducts stock in transaction)
router.post('/orders', async (req, res, next) => {
  try {
    const {
      firstName,
      lastName,
      email,
      phone,
      city,
      address,
      shippingType,
      paymentMethod,
      couponCode,
      items,
      preferredCode,
    } = req.body;

    if (!firstName || !lastName || !email || !phone || !city || !address) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng điền đầy đủ thông tin người nhận và địa chỉ giao hàng.',
      });
    }

    const order = await orderModel.createOrder({
      firstName,
      lastName,
      email,
      phone,
      city,
      address,
      shippingType,
      paymentMethod,
      couponCode,
      items,
      user: req.user,
      preferredCode,
    });

    res.status(201).json({ success: true, order });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

// Guest order tracking & history API
router.get('/orders/track', async (req, res, next) => {
  try {
    const code = String(req.query.code || '').trim();
    const contact = String(req.query.contact || '').trim();

    if (!code && !contact) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập Mã đơn hàng hoặc Số điện thoại / Email đã đặt hàng.',
      });
    }

    const orders = await orderModel.trackOrders({ code, contact });
    res.json({ success: true, orders });
  } catch (err) {
    next(err);
  }
});

// Cancel order (Member or Guest verified by phone/email)
router.post('/orders/:code/cancel', async (req, res, next) => {
  try {
    const contact = String(req.body.contact || '').trim();
    const result = await orderModel.cancelOrder({
      code: req.params.code,
      user: req.user,
      contact,
    });

    res.json({
      success: true,
      order: result.order,
      voucherRefunded: result.voucherRefunded,
      message: result.voucherRefunded
        ? `Đã hủy đơn hàng #${result.order.code} và hoàn lại mã giảm giá "${result.order.appliedVoucherCode}"!`
        : `Đã hủy đơn hàng #${result.order.code} thành công!`,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

// Polling endpoint: check order payment status (auto-expires & releases stock if overdue)
router.get('/orders/:code/status', async (req, res, next) => {
  try {
    const statusInfo = await orderModel.getOrderPaymentStatus(req.params.code);
    if (!statusInfo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    res.json({ success: true, ...statusInfo });
  } catch (err) {
    next(err);
  }
});

// Simulated Bank Transfer Webhook (protected by x-api-key)
router.post('/webhooks/bank-transfer', async (req, res, next) => {
  try {
    const expectedKey = process.env.WEBHOOK_API_KEY || 'dvt-webhook-secret-2026';
    const providedKey = req.get('x-api-key');

    if (!providedKey || providedKey !== expectedKey) {
      return res.status(401).json({
        success: false,
        message: 'Chữ ký bí mật (x-api-key) không hợp lệ.',
      });
    }

    const { orderCode, amount, transferContent } = req.body || {};
    const result = await orderModel.processBankTransferWebhook({
      orderCode,
      amount,
      transferContent,
    });

    res.json({
      success: true,
      idempotent: result.idempotent,
      message: result.message,
      order: result.order,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

module.exports = router;
