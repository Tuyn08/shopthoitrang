'use strict';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_MESSAGES = 10;
const MAX_HISTORY_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_TOTAL_LENGTH = 5000;
const MAX_PRODUCTS = 8;
const MAX_CATALOG_PRODUCTS = 50;
const MAX_REPLY_LENGTH = 3000;
const MAX_PRICE = 2147483647;
const MAX_DATA_IMAGE_LENGTH = 250000;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

let defaultGeminiService;

const { foldVietnamese } = require('./chat-product-adapter');
const { VALID_INTENTS, DEFAULT_STORE_INFO } = require('./gemini-service');

const INTENTS = new Set(VALID_INTENTS);

const OUT_OF_SCOPE_REPLY =
  'Mình là trợ lý thời trang của Đẹp và Thơm Boutique, chỉ hỗ trợ tìm sản phẩm, tư vấn phối đồ, chọn size và thông tin cửa hàng nhé.';

class ChatServiceError extends Error {
  constructor(code, message, status = 400, intent = null) {
    super(message);
    this.name = 'ChatServiceError';
    this.code = code;
    this.status = status;
    this.intent = intent;
  }
}

function fail(code, message, status = 400) {
  throw new ChatServiceError(code, message, status);
}

function isPlainObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null);
}

function normalizeRequest(body) {
  if (!isPlainObject(body)) {
    fail('INVALID_REQUEST', 'Request body must be an object');
  }

  const allowedFields = new Set(['message', 'history', 'intentHint']);

  if (Object.keys(body).some(field => !allowedFields.has(field))) {
    fail('INVALID_REQUEST', 'Request contains unsupported fields');
  }

  if (typeof body.message !== 'string') {
    fail('INVALID_REQUEST', 'message must be a string');
  }

  const message = body.message.trim();

  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    fail('INVALID_REQUEST', `message must contain 1 to ${MAX_MESSAGE_LENGTH} characters`);
  }

  const history = body.history === undefined ? [] : body.history;

  if (!Array.isArray(history) || history.length > MAX_HISTORY_MESSAGES) {
    fail('INVALID_HISTORY', `history must contain at most ${MAX_HISTORY_MESSAGES} messages`);
  }

  let historyLength = 0;

  const normalizedHistory = history.map((entry, index) => {
    if (!isPlainObject(entry) ||
      (entry.role !== 'user' && entry.role !== 'assistant') ||
      typeof entry.content !== 'string') {
      fail('INVALID_HISTORY', `history[${index}] is invalid`);
    }

    const content = entry.content.trim();

    if (!content || content.length > MAX_HISTORY_MESSAGE_LENGTH) {
      fail('INVALID_HISTORY', `history[${index}].content is invalid`);
    }

    historyLength += content.length;

    return { role: entry.role, content };
  });

  if (historyLength > MAX_HISTORY_TOTAL_LENGTH) {
    fail('INVALID_HISTORY', 'history is too long');
  }

  let intentHint = null;

  if (body.intentHint !== undefined) {
    if (typeof body.intentHint !== 'string' || !INTENTS.has(body.intentHint)) {
      fail('INVALID_INTENT', 'intentHint is invalid');
    }

    intentHint = body.intentHint;
  }

  return { message, history: normalizedHistory, intentHint };
}

function hasFashionOrStoreContext(message) {
  const text = foldVietnamese(message);

  return /\b(?:ao|quan|vay|dam|giay|dep|tui|mu|khan|pijama|linen|lua|soi tre|croptop|gile|maxi|tote|jeans|denim|thoi trang|phoi do|trang phuc|mac|size|mau sac|mau|san pham|blazer|hoodie|sneaker|dress|blouse|skirt|pants|sleep|accessories|phu kien|do ngu|ton kho|sale|giam gia|khuyen mai|ship|giao hang|doi tra|cua hang|shop|boutique|hotline|dia chi|dep va thom)\b/
    .test(text);
}

function isClearlyOutOfScope(message) {
  const text = foldVietnamese(message);
  const offTopic =
    /\b(?:thoi tiet|chinh tri|lap trinh|code|toan hoc|bong da|tin tuc|nau an|chung khoan|crypto|bitcoin)\b/;

  return offTopic.test(text) && !hasFashionOrStoreContext(message);
}

function parseBudget(message) {
  const text = foldVietnamese(message);

  function toAmount(rawAmount, unit = '') {
    let normalized;

    if (['trieu', 'tr'].includes(unit) && /^\d+,\d{1,2}$/.test(rawAmount)) {
      normalized = rawAmount.replace(',', '.');
    } else {
      normalized = rawAmount.replace(/[.,]/g, '');
    }

    const amount = Number(normalized);

    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    if (!['trieu', 'tr'].includes(unit) && !Number.isSafeInteger(amount)) {
      return null;
    }

    let multiplier = 1;
    if (['trieu', 'tr'].includes(unit)) {
      multiplier = 1000000;
    } else if (['nghin', 'ngan', 'k'].includes(unit)) {
      multiplier = 1000;
    }

    const result = amount * multiplier;

    return Number.isSafeInteger(result) && result <= MAX_PRICE ? result : null;
  }

  const rangeMatch = text.match(
    /(?:trong khoang|tu)\s*(\d[\d.,]*)\s*(trieu|tr|nghin|ngan|k)?d?\s*(?:den|toi|-|–)\s*(\d[\d.,]*)\s*(trieu|tr|nghin|ngan|k)?d?/i
  );

  if (rangeMatch) {
    const upperUnit = rangeMatch[4] || rangeMatch[2] || '';
    return toAmount(rangeMatch[3], upperUnit);
  }

  const match = text.match(
    /(?:ngan sach|duoi|toi da|khong qua|trong khoang|tam|khoang|gia|budget)\s*(?:la\s*)?(\d[\d.,]*)\s*(trieu|tr|nghin|ngan|k)?/i
  ) || text.match(
    /\b(\d[\d.,]*)\s*(trieu|tr|nghin|ngan|k)\b/i
  );

  if (!match) return null;
  return toAmount(match[1], match[2] || '');
}

function extractExplicitIds(message) {
  const matches = message.matchAll(
    /(?:mã|ma(?=\s|[:#])|id)\s*(?:sản phẩm|san pham|sp)?\s*[:#]?\s*([a-z0-9_-]{2,100})/gi
  );

  return [...new Set([...matches].map(match => match[1]))].slice(0, 4);
}

function formatPrice(price) {
  return `${price.toLocaleString('vi-VN')}đ`;
}

function sanitizePublicImages(images) {
  if (!Array.isArray(images)) return [];
  const clean = [];
  for (const raw of images) {
    if (typeof raw !== 'string') continue;
    const val = raw.trim();
    if (!val) continue;
    if (/^data:/i.test(val)) {
      if (SAFE_DATA_IMAGE_RE.test(val) && val.length <= MAX_DATA_IMAGE_LENGTH) {
        clean.push(val);
        break; // Keep only primary thumbnail for base64 to avoid bloated JSON payloads
      }
      continue;
    }
    if (val.length <= 2000) {
      clean.push(val);
      if (clean.length >= 3) break;
    }
  }
  return clean;
}

function publicProduct(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    price: product.price,
    effectivePrice: product.effectivePrice,
    images: sanitizePublicImages(product.images),
    sizes: (product.sizes || []).slice(0, 20),
    availableSizes: (product.availableSizes || []).slice(0, 20)
  };
}

function validateGeneratedAdvice(generated) {
  if (
    !isPlainObject(generated) ||
    !INTENTS.has(generated.intent) ||
    typeof generated.reply !== 'string' ||
    !Array.isArray(generated.productIds)
  ) {
    fail('CHAT_INVALID_RESPONSE', 'Dịch vụ tư vấn trả về phản hồi không hợp lệ.', 502);
  }

  const reply = generated.reply.trim();
  if (!reply || reply.length > MAX_REPLY_LENGTH) {
    fail('CHAT_INVALID_RESPONSE', 'Dịch vụ tư vấn trả về phản hồi không hợp lệ.', 502);
  }

  if (generated.productIds.some(id => typeof id !== 'string')) {
    fail('CHAT_INVALID_RESPONSE', 'Dịch vụ tư vấn trả về phản hồi không hợp lệ.', 502);
  }

  return {
    intent: generated.intent,
    reply,
    productIds: generated.productIds.map(id => id.trim()).filter(Boolean)
  };
}

function hydrateProductsFromCatalog(productIds, catalog) {
  const byId = new Map();
  const bySku = new Map();

  for (const product of catalog) {
    byId.set(product.id, product);
    if (product.sku) {
      bySku.set(product.sku.toUpperCase(), product);
    }
  }

  const resolved = [];
  const seen = new Set();

  for (const rawKey of productIds) {
    const match = byId.get(rawKey) || bySku.get(rawKey.toUpperCase());
    if (!match || seen.has(match.id)) continue;
    seen.add(match.id);
    resolved.push(match);
    if (resolved.length >= MAX_PRODUCTS) break;
  }

  return resolved;
}

function createChatService({
  productSearchService = require('./chat-product-adapter').createChatProductAdapter(),
  storeInfo = DEFAULT_STORE_INFO,
  generateReply = async input => {
    const { createGeminiService } = require('./gemini-service');

    if (!defaultGeminiService) {
      defaultGeminiService = createGeminiService();
    }

    return defaultGeminiService.generateReply(input);
  }
} = {}) {
  if (!productSearchService ||
    typeof productSearchService.searchProducts !== 'function' ||
    typeof productSearchService.getProductById !== 'function' ||
    typeof productSearchService.calculateTotal !== 'function') {
    throw new TypeError('productSearchService is invalid');
  }

  if (typeof generateReply !== 'function') {
    throw new TypeError('generateReply must be a function');
  }

  async function loadCatalog() {
    if (typeof productSearchService.listCatalog === 'function') {
      return productSearchService.listCatalog({ limit: MAX_CATALOG_PRODUCTS });
    }
    return productSearchService.searchProducts({ limit: 20 });
  }

  async function totalForExplicitIds(rawIds, maxBudget) {
    const resolvedProducts = [];
    for (const rawId of rawIds) {
      const product = typeof productSearchService.findByIdOrSku === 'function'
        ? await productSearchService.findByIdOrSku(rawId)
        : await productSearchService.getProductById(rawId);
      if (!product) {
        const err = new Error(`Product not found: ${rawId}`);
        err.code = 'PRODUCT_NOT_FOUND';
        throw err;
      }
      resolvedProducts.push(product);
    }

    const total = await productSearchService.calculateTotal(
      resolvedProducts.map(p => ({ id: p.id, quantity: 1 })),
      { maxBudget }
    );

    const budgetText = total.withinBudget
      ? 'Tổng nằm trong ngân sách.'
      : 'Tổng vượt ngân sách bạn đưa ra.';

    return {
      intent: 'budget_search',
      reply: `Tổng giá theo dữ liệu cửa hàng là ${formatPrice(total.total)}. ${budgetText}`,
      products: resolvedProducts.map(publicProduct)
    };
  }

  async function run(body) {
    const request = normalizeRequest(body);

    try {
      if (isClearlyOutOfScope(request.message)) {
        return {
          intent: 'out_of_scope',
          reply: OUT_OF_SCOPE_REPLY,
          products: []
        };
      }

      const explicitIds = extractExplicitIds(request.message);
      const maxPrice = parseBudget(request.message);
      if (
        explicitIds.length >= 2 &&
        maxPrice !== null &&
        /\b(tổng|tong|set gồm|set gom|bộ gồm|bo gom)\b/i.test(request.message)
      ) {
        return await totalForExplicitIds(explicitIds, maxPrice);
      }

      const catalog = await loadCatalog();

      const generated = validateGeneratedAdvice(await generateReply({
        message: request.message,
        history: request.history,
        products: catalog,
        storeInfo
      }));

      const matchedProducts = hydrateProductsFromCatalog(generated.productIds, catalog);

      return {
        intent: generated.intent,
        reply: generated.reply,
        products: matchedProducts.map(publicProduct)
      };
    } catch (error) {
      throw mapServiceError(error);
    }
  }

  return { run };
}

function mapServiceError(error) {
  if (error instanceof ChatServiceError) {
    return error;
  }

  const code = error && error.code;

  if (code === 'PRODUCT_NOT_FOUND') {
    return new ChatServiceError('PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.', 404);
  }
  if (code === 'DATABASE_UNAVAILABLE') {
    return new ChatServiceError(
      'CHAT_UNAVAILABLE',
      'Dịch vụ tư vấn hiện không khả dụng. Vui lòng thử lại sau.',
      503
    );
  }
  if (code === 'MISSING_API_KEY') {
    return new ChatServiceError(
      'CHAT_UNAVAILABLE',
      'Dịch vụ tư vấn hiện chưa được cấu hình.',
      503
    );
  }
  if (code === 'QUOTA_EXCEEDED') {
    return new ChatServiceError(
      'CHAT_UPSTREAM_QUOTA',
      'Dịch vụ tư vấn đang bận. Vui lòng thử lại sau.',
      503
    );
  }
  if (code === 'TIMEOUT') {
    return new ChatServiceError(
      'CHAT_TIMEOUT',
      'Dịch vụ tư vấn phản hồi quá lâu. Vui lòng thử lại.',
      504
    );
  }
  if (
    code === 'INVALID_RESPONSE' ||
    code === 'INVALID_RESPONSE_FORMAT' ||
    code === 'EMPTY_RESPONSE'
  ) {
    return new ChatServiceError(
      'CHAT_INVALID_RESPONSE',
      'Dịch vụ tư vấn trả về phản hồi không hợp lệ.',
      502
    );
  }
  if (
    code === 'UPSTREAM_ERROR' ||
    code === 'CLIENT_INITIALIZATION_FAILED' ||
    code === 'INVALID_CONFIGURATION'
  ) {
    return new ChatServiceError(
      'CHAT_UNAVAILABLE',
      'Dịch vụ tư vấn hiện không khả dụng.',
      503
    );
  }

  return new ChatServiceError(
    'CHAT_INTERNAL_ERROR',
    'Không thể xử lý yêu cầu lúc này.',
    500
  );
}

module.exports = {
  createChatService,
  ChatServiceError,
  normalizeRequest,
  parseBudget,
  publicProduct,
  isClearlyOutOfScope,
  hydrateProductsFromCatalog
};
