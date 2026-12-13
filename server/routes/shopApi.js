const express = require('express');
const productModel = require('../models/productModel');
const voucherModel = require('../models/voucherModel');
const orderModel = require('../models/orderModel');
const {
  createSePayCheckout,
  verifySePayIpnSecret,
  parseSePayIpnPayload,
  retrieveSePayOrder,
  resolveRequestBaseUrl,
} = require('../sepay-service');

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

// Polling endpoint: check order payment status (auto-expires & syncs with SePay API if still PENDING)
router.get('/orders/:code/status', async (req, res, next) => {
  try {
    let statusInfo = await orderModel.getOrderPaymentStatus(req.params.code);
    if (!statusInfo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    if (statusInfo.paymentMethod === 'SEPAY' && statusInfo.paymentStatus === 'PENDING') {
      const sepayOrder = await retrieveSePayOrder(statusInfo.code);
      if (sepayOrder && sepayOrder.isPaid) {
        const updated = await orderModel.markOrderPaidByGateway({
          orderCode: sepayOrder.orderCode || statusInfo.code,
          amount: sepayOrder.amount,
          gatewayName: 'SePay',
        });
        statusInfo = {
          ...statusInfo,
          status: updated.order.status,
          paymentStatus: updated.order.paymentStatus,
        };
      }
    }

    res.json({ success: true, ...statusInfo });
  } catch (err) {
    next(err);
  }
});

// Create SePay PG signed checkout form fields for a pending SEPAY order
router.post('/payments/sepay/create', async (req, res, next) => {
  try {
    const orderCode = String(req.body?.orderCode || '').trim().toUpperCase();
    const paymentMethod = typeof req.body?.paymentMethod === 'string' ? req.body.paymentMethod.trim() : 'BANK_TRANSFER';

    if (!orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã đơn hàng.' });
    }

    const statusInfo = await orderModel.getOrderPaymentStatus(orderCode);
    if (!statusInfo) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    const order = await orderModel.getOrderByCode(orderCode);
    if (order.paymentMethod !== 'SEPAY') {
      return res.status(400).json({ success: false, message: 'Đơn hàng này không sử dụng cổng SePay.' });
    }
    if (order.paymentStatus === 'PAID') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã được thanh toán.' });
    }
    if (order.paymentStatus !== 'PENDING') {
      return res.status(400).json({ success: false, message: 'Đơn hàng đã bị hủy hoặc hết hạn thanh toán.' });
    }

    const checkout = createSePayCheckout({
      order,
      baseUrl: resolveRequestBaseUrl(req),
      paymentMethod,
    });

    res.json({ success: true, ...checkout });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

// SePay PG IPN Webhook (X-Secret-Key verified, returns HTTP 200 OK)
router.post('/webhooks/sepay', async (req, res, next) => {
  try {
    if (!verifySePayIpnSecret(req.headers)) {
      return res.status(401).json({ success: false, message: 'X-Secret-Key không hợp lệ.' });
    }

    const parsed = parseSePayIpnPayload(req.body);
    if (!parsed.orderCode) {
      return res.status(400).json({ success: false, message: 'Thiếu mã đơn hàng (order_invoice_number).' });
    }

    if (!parsed.isPaid) {
      return res.status(200).json({ success: true, ignored: true });
    }

    const result = await orderModel.markOrderPaidByGateway({
      orderCode: parsed.orderCode,
      amount: parsed.amount,
      gatewayName: 'SePay',
    });

    return res.status(200).json({
      success: true,
      idempotent: result.idempotent,
      message: result.message,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

module.exports = router;
