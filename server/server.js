require('dotenv').config({ quiet: true });
const express = require('express');
const session = require('express-session');
const path = require('path');

const productModel = require('./models/productModel');
const { mountChatApi, isChatEnabled } = require('./chat-route');
const { createChatService } = require('./chat-service');
const { createChatProductAdapter } = require('./chat-product-adapter');

const { initDb } = require('./initDb');
const orderModel = require('./models/orderModel');
const { attachUser } = require('./middleware/auth');
const pagesRouter = require('./routes/pages');
const authRouter = require('./routes/auth');
const shopApiRouter = require('./routes/shopApi');
const adminApiRouter = require('./routes/adminApi');

const app = express();
const PORT = process.env.PORT || 3001;

// Trust first proxy (Render reverse proxy) for accurate client IP rate limiting and protocol detection
app.set('trust proxy', 1);

// View Engine & Static Assets
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Mount Chat API before global body parsers, session, auth, and other API routers
const chatProductAdapter = createChatProductAdapter({ productModel });
const chatService = createChatService({
  productSearchService: chatProductAdapter,
});
mountChatApi(app, { chatService });

// Body Parsers & Session
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));
app.use(
  session({
    name: 'dvt.sid',
    secret: process.env.SESSION_SECRET || 'depvathom-dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

// Global EJS Helpers & Current User
app.use((req, res, next) => {
  res.locals.site = {
    brandName: 'Đẹp và Thơm Boutique',
    hotline: '028 3622 2206',
    address: '2 Trần Doãn Khanh, Đa Kao, Quận 1, TP. HCM',
    addressUpper: '2 TRẦN DOÃN KHANH, ĐA KAO, QUẬN 1, TP. HỒ CHÍ MINH',
    email: 'depvathom.boutique@gmail.com',
    currentYear: new Date().getFullYear(),
  };
  res.locals.formatVnd = (amount) => `${new Intl.NumberFormat('vi-VN').format(Number(amount) || 0)} đ`;
  res.locals.chatEnabled = isChatEnabled();
  next();
});
app.use(attachUser);

// Routes
app.use('/api', authRouter);
app.use('/api', shopApiRouter);
app.use('/api/admin', adminApiRouter);
app.use('/', pagesRouter);

// Error Handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  if (req.path.startsWith('/api')) {
    return res.status(err.status || 500).json({
      success: false,
      message: err.status ? err.message : 'Có lỗi xảy ra trên hệ thống. Vui lòng thử lại.',
    });
  }
  res.status(err.status || 500).send('Đã xảy ra lỗi hệ thống. Vui lòng quay lại sau.');
});

if (require.main === module) {
  initDb()
    .then(() => {
      // Periodically release inventory for expired PENDING bank-transfer orders
      setInterval(() => {
        orderModel.releaseExpiredPendingOrders().catch((err) => {
          console.error('Failed to release expired pending orders:', err.message);
        });
      }, 60 * 1000);

      app.listen(PORT, '0.0.0.0', () => {
        console.log(`Đẹp và Thơm Boutique listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to initialize PostgreSQL:', err.message);
      process.exit(1);
    });
}

module.exports = app;
