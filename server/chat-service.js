'use strict';

const MAX_MESSAGE_LENGTH = 2000;
const MAX_HISTORY_MESSAGES = 10;
const MAX_HISTORY_MESSAGE_LENGTH = 1000;
const MAX_HISTORY_TOTAL_LENGTH = 5000;
const MAX_PRODUCTS = 8;
const MAX_PRICE = 2147483647;
let defaultGeminiService;

const { foldVietnamese } = require('./chat-product-adapter');

const ADVICE_REPLIES = Object.freeze({
  show_results: 'Tôi tìm được một số sản phẩm phù hợp. Hãy xem thẻ bên dưới để đối chiếu giá và size hiện có.',
  balanced_colors: 'Bạn có thể chọn một món làm điểm nhấn màu sắc, rồi phối các món còn lại theo tông trung tính.',
  balanced_proportions: 'Để tổng thể cân đối, thử phối món phom rộng với món có phom gọn hơn.',
  layering: 'Bạn có thể thêm một lớp khoác nhẹ để tạo chiều sâu, phù hợp với thời tiết và hoàn cảnh.',
  formal_occasion: 'Với dịp trang trọng, ưu tiên phom gọn và phụ kiện tối giản.',
  casual_occasion: 'Cho dịp thường ngày, ưu tiên sự thoải mái và các món dễ vận động.',
  ask_preference: 'Bạn thích phong cách thanh lịch, năng động hay tối giản hơn?'
});

const INTENTS = new Set([
  'product_search',
  'outfit_advice',
  'budget_search',
  'product_info',
  'compare_products',
  'style_advice',
  'out_of_scope',
  'insufficient_info'
]);

const CATEGORY_ALIASES = Object.freeze([
  ['top & blouse', 'TOP & BLOUSE'],
  ['top & skirt', 'TOP & SKIRT'],
  ['sleep wear', 'SLEEP WEAR'],
  ['sleepwear', 'SLEEP WEAR'],
  ['accessories', 'ACCESSORIES'],
  ['phu kien', 'ACCESSORIES'],
  ['do ngu', 'SLEEP WEAR'],
  ['dress', 'DRESS'],
  ['pants', 'PANTS']
]);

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

function hasFashionContext(message) {
  const text = foldVietnamese(message);

  return /\b(?:ao|quan|vay|dam|giay|dep|tui|mu|khan|pijama|linen|lua|croptop|gile|maxi|tote|jeans|denim|thoi trang|phoi do|trang phuc|mac|size|mau sac|mau|san pham|blazer|hoodie|sneaker|dress|blouse|skirt|pants|sleep|accessories|phu kien|do ngu|ton kho)\b/
    .test(text);
}

function classifyIntent(message, intentHint) {
  const text = foldVietnamese(message);

  const compare = /\b(?:so sanh|khac nhau|dat canh)\b/.test(text);
  const info = /\b(?:thong tin|chi tiet|mo ta|con size|size nao|gia bao nhieu|ton kho|con hang)\b/.test(text);
  const budget = parseBudget(text) !== null;

  const hasInvalidBudget =
    /\b(?:ngan sach|duoi|toi da|khong qua|trong khoang|tam|khoang|gia|budget)\b/.test(text) &&
    /\d/.test(text) &&
    !budget;

  const search = /\b(?:tim|mua|co ban|san pham nao|goi y san pham)\b/.test(text);
  const outfit = /\b(?:phoi do|mac gi|di choi|di lam|du tiec|outfit)\b/.test(text);
  const style = /\b(?:phong cach|mau sac|mau nao hop|tu van phong cach)\b/.test(text);

  const actionCount = [compare, info, search, outfit, style].filter(Boolean).length;

  const outsideStoreTopic =
    /\b(?:thoi tiet|chinh tri|lap trinh|code|toan hoc|bong da|tin tuc|nau an|du lich|chung khoan|crypto)\b/;

  if (outsideStoreTopic.test(text)) {
    if (actionCount || budget || hasFashionContext(message)) {
      return 'insufficient_info';
    }

    return 'out_of_scope';
  }

  if (hasInvalidBudget) {
    return 'insufficient_info';
  }

  if (
    search &&
    /\b(?:ngan sach|budget)\b/.test(text) &&
    !budget
  ) {
    return 'insufficient_info';
  }

  if (budget && (compare || info || outfit || style)) {
    return 'insufficient_info';
  }

  if (actionCount > 1) {
    return 'insufficient_info';
  }

  if (compare &&
    extractExplicitIds(message).length < 2 &&
    extractComparisonTerms(message).length !== 2) {
    return 'insufficient_info';
  }

  if (search && !budget && !hasSpecificProductCriteria(message)) {
    return 'insufficient_info';
  }

  if (info && !hasSpecificProductCriteria(message)) {
    return 'insufficient_info';
  }

  if (outfit &&
    !/\b(?:di choi|di lam|du tiec|du dam cuoi|di hoc)\b/.test(text) &&
    !hasSpecificProductCriteria(message)) {
    return 'insufficient_info';
  }

  if (style && !hasSpecificProductCriteria(message)) {
    return 'insufficient_info';
  }

  if (compare) return 'compare_products';
  if (info) return 'product_info';
  if (budget) return 'budget_search';
  if (search) return 'product_search';
  if (outfit) return 'outfit_advice';
  if (style) return 'style_advice';

  if (intentHint && intentHint !== 'out_of_scope' && hasFashionContext(message)) {
    return intentHint;
  }

  if (hasFashionContext(message)) {
    return 'product_search';
  }

  return 'insufficient_info';
}

function parseBudget(message) {
  const text = foldVietnamese(message);

  function toAmount(rawAmount, unit = '') {
    let normalized;

    if (
      ['trieu', 'tr'].includes(unit) &&
      /^\d+,\d{1,2}$/.test(rawAmount)
    ) {
      normalized = rawAmount.replace(',', '.');
    } else {
      normalized = rawAmount.replace(/[.,]/g, '');
    }

    const amount = Number(normalized);

    if (!Number.isFinite(amount) || amount <= 0) {
      return null;
    }

    if (
      !['trieu', 'tr'].includes(unit) &&
      !Number.isSafeInteger(amount)
    ) {
      return null;
    }

    let multiplier = 1;

    if (['trieu', 'tr'].includes(unit)) {
      multiplier = 1000000;
    } else if (['nghin', 'ngan', 'k'].includes(unit)) {
      multiplier = 1000;
    }

    const result = amount * multiplier;

    return Number.isSafeInteger(result) && result <= MAX_PRICE
      ? result
      : null;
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

  if (!match) {
    return null;
  }

  return toAmount(match[1], match[2] || '');
}

function extractExplicitIds(message) {
  const matches = message.matchAll(
    /(?:mã|ma(?=\s|[:#])|id)\s*(?:sản phẩm|san pham)?\s*[:#]?\s*([a-z0-9_-]{1,100})/gi
  );

  return [...new Set([...matches].map(match => match[1]))].slice(0, 4);
}

function extractCategory(message) {
  const text = foldVietnamese(message).replace(/\s+/g, ' ').trim();
  const hasCategoryIntent = /\b(?:danh muc|phan loai|nhom|loai|category)\b/.test(text);

  for (const [alias, canonical] of CATEGORY_ALIASES) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`, 'i');
    if (regex.test(text) && (hasCategoryIntent || text === alias || /^(?:tim|loc|xem|san pham|do)\s+/.test(text))) {
      return canonical;
    }
  }

  return undefined;
}

function extractKeyword(message) {
  return foldVietnamese(message)
    .replace(/^(?:toi muon|minh muon|hay|vui long)?\s*(?:tim kiem|tim|loc|goi y|cho toi xem|cho minh xem|tu van|so sanh|thong tin|chi tiet)\s*/i, '')
    .replace(/\b(?:san pham|trang phuc|quan ao|mau sac|mau nao hop|danh muc|phan loai|goi y)\b/g, ' ')
    .replace(/\b(?:phu hop|giup toi|giup minh|nhe|nha|voi|a|la|dang|can tim|hay)\b/g, ' ')
    .replace(/\b(?:thong tin|chi tiet|mo ta|gia bao nhieu|ton kho|con hang)\b/g, ' ')
    .replace(/\bsize\s+[a-z0-9]{1,10}\b/g, ' ')
    .replace(/\b(?:ngan sach|duoi|toi da|khong qua|trong khoang|tam|khoang)\b.*$/i, '')
    .replace(/\b(?:gia|budget)\b.*$/i, '')
    .replace(/[?!.,;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function hasSpecificProductCriteria(message) {
  const remaining = extractKeyword(message)
    .replace(/\b(?:san pham|mau sac|mau nao hop|mau|nao|phu hop|giup|toi|minh|nhe|la|gi|mac|phoi do|phong cach)\b/g, '')
    .trim();

  return Boolean(remaining) ||
    extractCategory(message) !== undefined ||
    extractExplicitIds(message).length > 0 ||
    extractSize(message) !== undefined;
}

function extractSize(message) {
  const match = foldVietnamese(message).match(/\bsize\s*([a-z0-9]{1,10})\b/i);

  return match ? match[1].toUpperCase() : undefined;
}

function extractComparisonTerms(message) {
  const cleaned = foldVietnamese(message)
    .replace(/^(?:hay\s+)?so sanh\s+/i, '')
    .replace(/\b(?:giup toi|giup minh|nhe)\b/gi, '')
    .trim();

  const terms = cleaned.split(/\s+(?:va|voi|so voi|vs\.?|versus)\s+/i)
    .map(term => term.trim())
    .filter(Boolean);

  return terms.length === 2 ? terms : [];
}

function formatPrice(price) {
  return `${price.toLocaleString('vi-VN')}đ`;
}

function formatSizesWithStock(product) {
  if (!product.availableSizes.length) {
    return 'hết hàng';
  }
  if (product.stock && typeof product.stock === 'object') {
    const entries = product.availableSizes.map(size => {
      const qty = product.stock[size];
      return Number.isSafeInteger(qty) && qty > 0 ? `${size} (${qty})` : size;
    });
    return entries.join(', ');
  }
  return product.availableSizes.join(', ');
}

function publicProduct(product) {
  return {
    id: product.id,
    name: product.name,
    category: product.category,
    price: product.price,
    effectivePrice: product.effectivePrice,
    images: product.images.slice(0, 3),
    sizes: product.sizes.slice(0, 20),
    availableSizes: product.availableSizes.slice(0, 20)
  };
}

function renderAdvice(generated) {
  const codes = generated && generated.adviceCodes;

  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 3 ||
    codes.some(code => !Object.hasOwn(ADVICE_REPLIES, code))) {
    fail('CHAT_INVALID_RESPONSE', 'Dịch vụ tư vấn trả về phản hồi không hợp lệ.', 502);
  }

  return [...new Set(codes)].map(code => ADVICE_REPLIES[code]).join(' ');
}

function createChatService({
  productSearchService = require('./chat-product-adapter').createChatProductAdapter(),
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

  async function search(criteria) {
    const payload = {
      keyword: criteria.keyword || undefined,
      maxPrice: criteria.maxPrice,
      size: criteria.size,
      limit: criteria.limit || MAX_PRODUCTS
    };
    if (criteria.category) {
      payload.category = criteria.category;
    }
    return productSearchService.searchProducts(payload);
  }

  async function run(body) {
    const request = normalizeRequest(body);
    const intent = classifyIntent(request.message, request.intentHint);

    const withIntent = error => {
      if (error instanceof ChatServiceError) {
        error.intent = intent;
      }

      return error;
    };

    try {
      if (intent === 'out_of_scope') {
        return {
          intent,
          reply: 'Tôi có thể hỗ trợ tìm kiếm và tư vấn sản phẩm thời trang của cửa hàng.',
          products: []
        };
      }

      if (intent === 'insufficient_info') {
        return {
          intent,
          reply: 'Bạn đang tìm sản phẩm hoặc cần tư vấn trang phục cho dịp nào?',
          products: []
        };
      }

      if (intent === 'compare_products') {
        return await compareProducts(request.message);
      }

      if (intent === 'product_info') {
        return await getProductInfo(request.message);
      }

      if (intent === 'budget_search') {
        const maxPrice = parseBudget(request.message);

        if (maxPrice === null) {
          return {
            intent: 'insufficient_info',
            reply: 'Bạn cho tôi biết ngân sách tối đa cụ thể nhé.',
            products: []
          };
        }

        const ids = extractExplicitIds(request.message);

        if (ids.length >= 2 && /\b(tổng|set gồm|bộ gồm)\b/i.test(request.message)) {
          return await totalForExplicitIds(ids, maxPrice);
        }

        const category = extractCategory(request.message);
        return await suggestFromDatabase(request, intent, {
          keyword: category ? undefined : extractKeyword(request.message),
          category,
          maxPrice,
          size: extractSize(request.message)
        });
      }

      const category = intent === 'outfit_advice' || intent === 'style_advice'
        ? undefined
        : extractCategory(request.message);

      return await suggestFromDatabase(request, intent, {
        keyword: intent === 'outfit_advice' || intent === 'style_advice' || category
          ? undefined
          : extractKeyword(request.message),
        category,
        size: extractSize(request.message)
      });
    } catch (error) {
      throw withIntent(mapServiceError(error));
    }
  }

  async function suggestFromDatabase(request, intent, criteria) {
    const matches = await search({
      ...criteria,
      limit: MAX_PRODUCTS
    });

    const products = matches.slice(0, MAX_PRODUCTS);

    if (!products.length) {
      return {
        intent,
        reply: 'Tôi chưa tìm thấy sản phẩm phù hợp. Bạn thử đổi từ khóa, size hoặc ngân sách nhé.',
        products: []
      };
    }

    const generatedReply = await generateReply({
      message: request.message,
      history: request.history,
      intent: intent === 'compare_products' ? 'product_comparison' : intent,
      products
    });

    const reply = renderAdvice(generatedReply);

    return {
      intent,
      reply,
      products: products.map(publicProduct)
    };
  }

  async function getProductInfo(message) {
    const ids = extractExplicitIds(message);
    let products;

    if (ids.length) {
      const product = await productSearchService.getProductById(ids[0]);
      products = product ? [product] : [];
    } else {
      const category = extractCategory(message);
      products = await search({
        keyword: category ? undefined : extractKeyword(message),
        category,
        limit: MAX_PRODUCTS
      });
    }

    if (!products.length) {
      return {
        intent: 'product_info',
        reply: 'Tôi chưa tìm thấy sản phẩm đó trong danh mục hiện có.',
        products: []
      };
    }

    const lines = products.slice(0, MAX_PRODUCTS).map(product => {
      const priceText = product.effectivePrice < product.price
        ? `${formatPrice(product.effectivePrice)} (giá gốc ${formatPrice(product.price)})`
        : formatPrice(product.effectivePrice);
      return `${product.name}: ${priceText}; size còn hàng: ${formatSizesWithStock(product)}.`;
    });

    return {
      intent: 'product_info',
      reply: lines.join('\n'),
      products: products.slice(0, MAX_PRODUCTS).map(publicProduct)
    };
  }

  async function compareProducts(message) {
    const ids = extractExplicitIds(message);
    let products = [];

    if (ids.length >= 2) {
      const byId = await Promise.all(
        ids.slice(0, 2).map(id => productSearchService.getProductById(id))
      );

      if (byId.some(product => !product)) {
        return {
          intent: 'compare_products',
          reply: 'Tôi không tìm thấy đủ các sản phẩm cần so sánh trong danh mục hiện có.',
          products: []
        };
      }

      products = byId;
    } else {
      const terms = extractComparisonTerms(message);

      if (terms.length === 2) {
        const results = await Promise.all(terms.map(keyword =>
          search({ keyword, limit: 4 })
        ));

        const unique = new Map(results.flat().map(product => [product.id, product]));

        products = [...unique.values()].slice(0, MAX_PRODUCTS);
      } else {
        products = await search({
          keyword: extractKeyword(message),
          limit: MAX_PRODUCTS
        });
      }
    }

    if (!products.length) {
      return {
        intent: 'compare_products',
        reply: 'Tôi chưa tìm thấy các sản phẩm cần so sánh. Bạn gửi tên hoặc mã sản phẩm giúp tôi nhé.',
        products: []
      };
    }

    const reply = products.slice(0, MAX_PRODUCTS).map(product =>
      `${product.name}: ${formatPrice(product.effectivePrice)}; size còn hàng: ${formatSizesWithStock(product)}.`
    ).join('\n');

    return {
      intent: 'compare_products',
      reply,
      products: products.slice(0, MAX_PRODUCTS).map(publicProduct)
    };
  }

  async function totalForExplicitIds(ids, maxBudget) {
    const total = await productSearchService.calculateTotal(
      ids.map(id => ({ id, quantity: 1 })),
      { maxBudget }
    );

    const products = (await Promise.all(
      ids.map(id => productSearchService.getProductById(id))
    )).filter(Boolean);

    const budgetText = total.withinBudget
      ? 'Tổng nằm trong ngân sách.'
      : 'Tổng vượt ngân sách bạn đưa ra.';

    return {
      intent: 'budget_search',
      reply: `Tổng giá theo dữ liệu cửa hàng là ${formatPrice(total.total)}. ${budgetText}`,
      products: products.map(publicProduct)
    };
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

  if (code === 'INVALID_RESPONSE' ||
    code === 'INVALID_RESPONSE_FORMAT' ||
    code === 'EMPTY_RESPONSE') {
    return new ChatServiceError(
      'CHAT_INVALID_RESPONSE',
      'Dịch vụ tư vấn trả về phản hồi không hợp lệ.',
      502
    );
  }

  if (code === 'UPSTREAM_ERROR' ||
    code === 'CLIENT_INITIALIZATION_FAILED' ||
    code === 'INVALID_CONFIGURATION') {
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
  classifyIntent,
  parseBudget,
  publicProduct,
  renderAdvice
};
