const express = require('express');
const userModel = require('../models/userModel');
const { verifyPassword, isHashed } = require('../utils/password');
const { requireAuthApi } = require('../middleware/auth');

const router = express.Router();

// Current session user
router.get('/auth/me', (req, res) => {
  res.json({ success: true, user: req.user || null });
});

// Login
router.post('/auth/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Email và Mật khẩu.' });
    }

    const row = await userModel.findByEmailWithPassword(email);
    if (!row || !verifyPassword(password, row.password)) {
      return res.status(401).json({ success: false, message: 'Email hoặc mật khẩu không chính xác!' });
    }

    if (row.is_blocked) {
      return res.status(403).json({ success: false, message: 'Tài khoản này đã bị khóa.' });
    }

    // Upgrade legacy plaintext password silently on login
    if (!isHashed(row.password)) {
      await userModel.updatePassword(row.id, password);
    }

    req.session.userId = row.id;
    const user = userModel.sanitizeUser(row);
    res.json({ success: true, user });
  } catch (err) {
    next(err);
  }
});

// Register
router.post('/auth/register', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = String(req.body.phone || '').trim();
    const address = String(req.body.address || '').trim();
    const password = String(req.body.password || '');

    if (!name || !email || !phone) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập đầy đủ Họ tên, Email và Số điện thoại.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Mật khẩu phải dài tối thiểu 6 ký tự!' });
    }

    const existing = await userModel.findByEmailWithPassword(email);
    if (existing) {
      return res.status(409).json({ success: false, message: 'Email này đã được đăng ký! Vui lòng chọn đăng nhập.' });
    }

    const user = await userModel.createCustomer({ name, email, phone, address, password });
    req.session.userId = user.id;
    res.status(201).json({ success: true, user });
  } catch (err) {
    next(err);
  }
});

// Logout
router.post('/auth/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('dvt.sid');
    res.json({ success: true });
  });
});

// Forgot password (requires both matching email AND registered phone)
router.post('/auth/forgot-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const phone = String(req.body.phone || '').trim();
    const newPassword = String(req.body.newPassword || '');

    if (!email || !phone) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập Email và Số điện thoại xác minh.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Mật khẩu mới phải dài tối thiểu 6 ký tự!' });
    }

    const ok = await userModel.resetPasswordByEmailAndPhone(email, phone, newPassword);
    if (!ok) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản khớp với Email và Số điện thoại này!',
      });
    }

    res.json({ success: true, message: 'Đặt lại mật khẩu thành công! Vui lòng đăng nhập với mật khẩu mới.' });
  } catch (err) {
    next(err);
  }
});

// Update personal profile (customer self-service)
router.put('/account/profile', requireAuthApi, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const phone = String(req.body.phone || '').trim();
    const address = String(req.body.address || '').trim();

    if (!name) {
      return res.status(400).json({ success: false, message: 'Họ và tên không được để trống.' });
    }
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Số điện thoại không được để trống.' });
    }

    const updated = await userModel.updateProfile(req.user.id, { name, phone, address });
    res.json({ success: true, user: updated, message: 'Cập nhật thông tin cá nhân thành công!' });
  } catch (err) {
    next(err);
  }
});

// Change password (logged-in user)
router.put('/account/password', requireAuthApi, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');

    if (!currentPassword || newPassword.length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới tối thiểu 6 ký tự.',
      });
    }

    const row = await userModel.findByIdWithPassword(req.user.id);
    if (!row || !verifyPassword(currentPassword, row.password)) {
      return res.status(400).json({ success: false, message: 'Mật khẩu hiện tại không chính xác!' });
    }

    await userModel.updatePassword(req.user.id, newPassword);
    res.json({ success: true, message: 'Đổi mật khẩu thành công!' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
