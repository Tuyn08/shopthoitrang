'use strict';

const express = require('express');
const cors = require('cors');
const { createChatService, ChatServiceError } = require('./chat-service');

const DEFAULT_WINDOW_MS = 60 * 1000;
const DEFAULT_LIMIT = 10;
const MAX_RATE_LIMIT_KEYS = 5000;

function isAllowedLocalOrigin(origin) {
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.hostname);
}

function normalizeOriginString(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function parseAllowedOrigins(rawOrigins, renderExternalUrl) {
  const allowed = new Set();
  const list = Array.isArray(rawOrigins)
    ? rawOrigins
    : String(rawOrigins || '').split(',');

  for (const item of list) {
    const normalized = normalizeOriginString(item);
    if (normalized) allowed.add(normalized);
  }

  const renderOrigin = normalizeOriginString(renderExternalUrl);
  if (renderOrigin) {
    allowed.add(renderOrigin);
  }

  return allowed;
}

function isAllowedOrigin(origin, req, configuredOrigins = new Set()) {
  if (!origin) return true;
  if (isAllowedLocalOrigin(origin)) return true;

  const normalizedOrigin = normalizeOriginString(origin);
  if (!normalizedOrigin) return false;

  if (configuredOrigins.has(normalizedOrigin)) {
    return true;
  }

  if (req && typeof req.get === 'function') {
    const host = req.get('x-forwarded-host') || req.get('host');
    if (host) {
      const firstHost = String(host).split(',')[0].trim().toLowerCase();
      if (firstHost) {
        const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http')
          .split(',')[0]
          .trim()
          .toLowerCase();
        const expectedScheme = proto === 'https' ? 'https' : 'http';
        if (normalizedOrigin === `${expectedScheme}://${firstHost}`) {
          return true;
        }
      }
    }
  }

  return false;
}

function isChatEnabled({ chatEnabled = process.env.CHAT_ENABLED } = {}) {
  if (chatEnabled === false) return false;
  if (typeof chatEnabled === 'string' && chatEnabled.trim().toLowerCase() === 'false') {
    return false;
  }
  return true;
}

function sendError(res, status, code, message, intent = null, headers = {}) {
  for (const [name, value] of Object.entries(headers)) {
    res.set(name, value);
  }
  return res.status(status).json({
    success: false,
    intent,
    reply: null,
    products: [],
    error: { code, message }
  });
}

function createInMemoryRateLimitStore({ now = Date.now, maxKeys = MAX_RATE_LIMIT_KEYS } = {}) {
  const windows = new Map();
  return {
    consume(key, { limit, windowMs }) {
      const currentTime = now();
      let window = windows.get(key);
      if (!window || currentTime - window.startedAt >= windowMs) {
        if (windows.size >= maxKeys) {
          for (const [storedKey, storedWindow] of windows) {
            if (currentTime - storedWindow.startedAt >= windowMs) {
              windows.delete(storedKey);
            }
          }
        }
        if (windows.size >= maxKeys && !windows.has(key)) {
          return { allowed: false, retryAfterMs: windowMs };
        }
        window = { startedAt: currentTime, count: 0 };
        windows.set(key, window);
      }
      window.count += 1;
      return {
        allowed: window.count <= limit,
        retryAfterMs: Math.max(0, windowMs - (currentTime - window.startedAt))
      };
    }
  };
}

function createRateLimitMiddleware({
  store = createInMemoryRateLimitStore(),
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  keyGenerator = req => req.ip || 'unknown'
} = {}) {
  if (!store || typeof store.consume !== 'function') {
    throw new TypeError('rate limit store must implement consume(key, options)');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 ||
    !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new TypeError('rate limit configuration is invalid');
  }

  return async function rateLimitMiddleware(req, res, next) {
    try {
      const result = await store.consume(keyGenerator(req), { limit, windowMs });
      if (!result || typeof result.allowed !== 'boolean') {
        throw new TypeError('rate limit store returned an invalid result');
      }
      if (!result.allowed) {
        return sendError(
          res,
          429,
          'RATE_LIMITED',
          'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.',
          null,
          { 'Retry-After': String(Math.max(1, Math.ceil((result.retryAfterMs || windowMs) / 1000))) }
        );
      }
      return next();
    } catch {
      return sendError(
        res,
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Tạm thời không thể tiếp nhận yêu cầu chat.'
      );
    }
  };
}

function createChatRouter({
  chatService = createChatService(),
  rateLimitStore,
  rateLimit = {},
  chatEnabled = process.env.CHAT_ENABLED,
  allowedOrigins = process.env.ALLOWED_ORIGINS,
  renderExternalUrl = process.env.RENDER_EXTERNAL_URL
} = {}) {
  if (!chatService || typeof chatService.run !== 'function') {
    throw new TypeError('chatService must implement run(body)');
  }

  const router = express.Router();
  const configuredOrigins = parseAllowedOrigins(allowedOrigins, renderExternalUrl);
  const limiter = createRateLimitMiddleware({
    ...rateLimit,
    ...(rateLimitStore ? { store: rateLimitStore } : {})
  });

  router.use((req, res, next) => {
    if (!isChatEnabled({ chatEnabled })) {
      return sendError(res, 404, 'CHAT_DISABLED', 'Dịch vụ chatbot hiện đang tạm tắt.');
    }
    if (req.path !== '/') {
      return sendError(res, 404, 'NOT_FOUND', 'Không tìm thấy endpoint chat.');
    }
    const origin = req.get('origin');
    if (origin && !isAllowedOrigin(origin, req, configuredOrigins)) {
      return sendError(res, 403, 'ORIGIN_NOT_ALLOWED', 'Origin không được phép.');
    }
    return next();
  });

  router.use((req, res, next) => {
    const corsMiddleware = cors({
      origin(origin, callback) {
        callback(null, !origin || isAllowedOrigin(origin, req, configuredOrigins));
      },
      methods: ['POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
      maxAge: 600,
      optionsSuccessStatus: 204
    });
    return corsMiddleware(req, res, next);
  });

  router.use(limiter);
  router.use(express.json({ limit: '16kb', strict: true }));

  router.post('/', async (req, res) => {
    try {
      const result = await chatService.run(req.body);
      return res.json({
        success: true,
        intent: result.intent,
        reply: result.reply,
        products: result.products,
        error: null
      });
    } catch (error) {
      const known = error instanceof ChatServiceError;
      return sendError(
        res,
        known ? error.status : 500,
        known ? error.code : 'CHAT_INTERNAL_ERROR',
        known ? error.message : 'Không thể xử lý yêu cầu lúc này.',
        known ? error.intent : null
      );
    }
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error && error.type === 'entity.too.large') {
      return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body vượt quá giới hạn.');
    }
    if (error instanceof SyntaxError && error.status === 400) {
      return sendError(res, 400, 'INVALID_JSON', 'Request body phải là JSON hợp lệ.');
    }
    return sendError(
      res,
      400,
      'INVALID_REQUEST',
      'Không thể đọc request body.'
    );
  });

  router.use((req, res) =>
    sendError(res, 404, 'NOT_FOUND', 'Không tìm thấy endpoint chat.')
  );

  return router;
}

function mountChatApi(app, options) {
  app.use('/api/chat', createChatRouter(options));
}

module.exports = {
  createChatRouter,
  createInMemoryRateLimitStore,
  createRateLimitMiddleware,
  isChatEnabled,
  isAllowedLocalOrigin,
  isAllowedOrigin,
  mountChatApi
};
