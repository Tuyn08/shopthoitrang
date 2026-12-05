const userModel = require('../models/userModel');

async function attachUser(req, res, next) {
  try {
    if (req.session && req.session.userId) {
      const user = await userModel.findById(req.session.userId);
      if (user && !user.isBlocked) {
        req.user = user;
        res.locals.currentUser = user;
        return next();
      }
      req.session.userId = null;
    }
    req.user = null;
    res.locals.currentUser = null;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAuthPage(req, res, next) {
  if (!req.user) {
    return res.redirect('/?login=1');
  }
  next();
}

function requireAdminPage(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.redirect('/?login=1');
  }
  next();
}

function requireAuthApi(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập để tiếp tục.' });
  }
  next();
}

function requireAdminApi(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Vui lòng đăng nhập bằng tài khoản Admin.' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'Bạn không có quyền quản trị.' });
  }
  next();
}

module.exports = {
  attachUser,
  requireAuthPage,
  requireAdminPage,
  requireAuthApi,
  requireAdminApi,
};
