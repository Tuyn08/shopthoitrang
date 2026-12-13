'use strict';

const PAGE_SIZE = 50;
const MAX_LIMIT = 20;
const MAX_CATALOG_LIMIT = 200;
const MAX_PRICE = 2147483647;
const MAX_KEYWORD_LENGTH = 120;
const MAX_CATEGORY_LENGTH = 100;
const MAX_SIZE_LENGTH = 30;
const MAX_ID_LENGTH = 100;
const MAX_ITEMS_PER_TOTAL = 20;
const MAX_QUANTITY = 99;

const SYNONYM_GROUPS = Object.freeze([
  ['vay', 'dam', 'dress'],
  ['short', 'dui'],
  ['pijama', 'sleep'],
  ['tui', 'tote']
]);

function foldVietnamese(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLocaleLowerCase('vi');
}

function expandToken(token) {
  for (const group of SYNONYM_GROUPS) {
    if (group.includes(token)) return group;
  }
  return [token];
}

class ChatProductAdapterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ChatProductAdapterError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new ChatProductAdapterError(code, message);
}

function assertPlainObject(value, label) {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    )
  ) {
    fail('INVALID_INPUT', `${label} must be a plain object`);
  }
}

function normalizePrice(value, field) {
  if (
    typeof value !== 'number' &&
    (typeof value !== 'string' || !/^\d+$/.test(value))
  ) {
    fail('INVALID_PRODUCT_DATA', `Invalid ${field}`);
  }

  const number = Number(value);

  if (
    !Number.isSafeInteger(number) ||
    number < 0 ||
    number > MAX_PRICE
  ) {
    fail('INVALID_PRODUCT_DATA', `Invalid ${field}`);
  }

  return number;
}

function normalizeArray(value) {
  if (Array.isArray(value)) {
    return [...new Set(
      value
        .filter(item => typeof item === 'string')
        .map(item => item.trim())
        .filter(Boolean)
    )];
  }

  if (typeof value === 'string') {
    try {
      return normalizeArray(JSON.parse(value));
    } catch {
      return [];
    }
  }

  return [];
}

function normalizeStock(value) {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return {};
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  const result = {};
  for (const [rawSize, quantity] of Object.entries(parsed)) {
    const size = typeof rawSize === 'string' ? rawSize.trim() : '';
    if (!size) continue;
    if (
      typeof quantity === 'number' &&
      Number.isSafeInteger(quantity) &&
      quantity >= 0
    ) {
      result[size] = quantity;
    }
  }
  return result;
}

function normalizeProduct(row) {
  if (!row || typeof row !== 'object') {
    fail('INVALID_PRODUCT_DATA', 'Database returned an invalid product');
  }

  const id = typeof row.id === 'string' ? row.id.trim() : '';
  const name = typeof row.name === 'string' ? row.name.trim() : '';

  if (!id || !name) {
    fail('INVALID_PRODUCT_DATA', 'Product is missing its id or name');
  }

  const price = normalizePrice(row.price, 'price');
  const rawSalePrice = row.salePrice ?? row.sale_price;

  const salePrice =
    rawSalePrice === null || rawSalePrice === undefined || rawSalePrice === ''
      ? null
      : normalizePrice(rawSalePrice, 'sale price');

  const isSaleFlag = row.isSale === true || row.is_sale === true;
  const isSale = Boolean(isSaleFlag && salePrice !== null && salePrice < price);
  const effectivePrice = isSale ? salePrice : price;

  const stock = normalizeStock(row.stock);

  const availableSizes = Object.entries(stock)
    .filter(([, quantity]) => quantity > 0)
    .map(([size]) => size)
    .sort((a, b) => a.localeCompare(b));

  const sales = Number.isSafeInteger(row.sales) && row.sales >= 0 ? row.sales : 0;

  return {
    id,
    name,
    sku: typeof row.sku === 'string' ? row.sku.trim() : '',
    category: typeof row.category === 'string' ? row.category.trim() : '',
    desc:
      typeof row.desc === 'string'
        ? row.desc
        : typeof row.desc_text === 'string'
          ? row.desc_text
          : '',
    price,
    isSale,
    effectivePrice,
    sales,
    images: normalizeArray(row.images),
    sizes: normalizeArray(row.sizes),
    availableSizes,
    stock
  };
}

function normalizeSearchCriteria(criteria = {}) {
  assertPlainObject(criteria, 'criteria');

  const allowed = new Set([
    'keyword',
    'category',
    'minPrice',
    'maxPrice',
    'onlySale',
    'size',
    'sort',
    'limit'
  ]);

  for (const field of Object.keys(criteria)) {
    if (!allowed.has(field)) {
      fail('INVALID_INPUT', `Unsupported search field: ${field}`);
    }
  }

  function optionalText(value, field, maxLength) {
    if (value === undefined || value === null) {
      return null;
    }

    if (typeof value !== 'string') {
      fail('INVALID_INPUT', `${field} must be a string`);
    }

    const result = value.trim();

    if (result.length > maxLength) {
      fail('INVALID_INPUT', `${field} is too long`);
    }

    return result || null;
  }

  const keyword = optionalText(criteria.keyword, 'keyword', MAX_KEYWORD_LENGTH);
  const category = optionalText(criteria.category, 'category', MAX_CATEGORY_LENGTH);
  const size = optionalText(criteria.size, 'size', MAX_SIZE_LENGTH);

  const sort = criteria.sort === undefined ? 'newest' : criteria.sort;

  if (!['newest', 'price_asc', 'price_desc', 'sales_desc'].includes(sort)) {
    fail('INVALID_SORT', 'Invalid product sort order');
  }

  const requestedLimit = criteria.limit === undefined ? 8 : criteria.limit;

  if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1) {
    fail('INVALID_INPUT', 'limit must be a positive integer');
  }

  const minPrice =
    criteria.minPrice !== undefined && criteria.minPrice !== null
      ? normalizePrice(criteria.minPrice, 'minPrice')
      : null;

  const maxPrice =
    criteria.maxPrice !== undefined && criteria.maxPrice !== null
      ? normalizePrice(criteria.maxPrice, 'maxPrice')
      : null;

  const onlySale = criteria.onlySale === true;

  return {
    keyword: keyword ? foldVietnamese(keyword) : null,
    category,
    minPrice,
    maxPrice,
    onlySale,
    size: size ? size.toUpperCase() : null,
    sort,
    limit: Math.min(requestedLimit, MAX_LIMIT)
  };
}

function normalizeId(value) {
  if (typeof value !== 'string') {
    fail('INVALID_INPUT', 'id must be a string');
  }

  const id = value.trim();

  if (!id || id.length > MAX_ID_LENGTH) {
    fail('INVALID_INPUT', 'Invalid product id');
  }

  return id;
}

function scoreProductForTokens(product, tokens) {
  const primaryText = foldVietnamese([product.name, product.sku, product.category].join(' '));
  const descText = foldVietnamese(product.desc);
  let score = 0;

  for (const token of tokens) {
    const variants = expandToken(token);
    if (variants.some(v => primaryText.includes(v))) {
      score += 3;
    } else if (variants.some(v => descText.includes(v))) {
      score += 1;
    } else {
      return 0;
    }
  }

  return score;
}

function createChatProductAdapter({ productModel = require('./models/productModel') } = {}) {
  if (
    !productModel ||
    typeof productModel.listProducts !== 'function' ||
    typeof productModel.getProductById !== 'function'
  ) {
    throw new TypeError('productModel must provide listProducts and getProductById');
  }

  async function callModel(fn) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ChatProductAdapterError) {
        throw error;
      }
      fail('DATABASE_UNAVAILABLE', 'Database is unavailable');
    }
  }

  // ponytail: full catalog scan via paginated listProducts (fine up to a few hundred items; add SQL filtering / short TTL cache if catalog grows > 500)
  async function getAllProducts() {
    const all = [];
    let page = 1;
    let expectedTotal = null;

    while (true) {
      const result = await callModel(() =>
        productModel.listProducts({
          page,
          limit: PAGE_SIZE,
          sort: 'newest'
        })
      );

      if (
        !result ||
        !Array.isArray(result.products) ||
        !Number.isSafeInteger(result.total) ||
        result.total < 0
      ) {
        fail('INVALID_QUERY_RESULT', 'Database returned an invalid product page');
      }

      if (expectedTotal === null) {
        expectedTotal = result.total;
      }

      if (
        result.total !== expectedTotal ||
        result.products.length > PAGE_SIZE ||
        (result.products.length === 0 && all.length < expectedTotal)
      ) {
        fail('INVALID_QUERY_RESULT', 'Product pagination returned inconsistent data');
      }

      all.push(...result.products);

      if (all.length >= expectedTotal) {
        break;
      }

      if (
        result.products.length === 0 ||
        (Number.isSafeInteger(result.totalPages) && page >= result.totalPages)
      ) {
        fail('INVALID_QUERY_RESULT', 'Product pagination ended before returning all products');
      }

      page += 1;
    }

    return all;
  }

  async function listCatalog({ limit = 50 } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      fail('INVALID_INPUT', 'limit must be a positive integer');
    }
    const rows = await getAllProducts();
    return rows.slice(0, Math.min(limit, MAX_CATALOG_LIMIT)).map(normalizeProduct);
  }

  async function searchProducts(criteria = {}) {
    const normalized = normalizeSearchCriteria(criteria);
    const rows = await getAllProducts();

    let scored = rows.map(row => ({ product: normalizeProduct(row), score: 0 }));

    if (normalized.keyword) {
      const tokens = normalized.keyword.split(/\s+/).filter(Boolean);
      scored = scored
        .map(entry => ({
          product: entry.product,
          score: scoreProductForTokens(entry.product, tokens)
        }))
        .filter(entry => entry.score > 0);
    }

    if (normalized.category) {
      const category = foldVietnamese(normalized.category);
      scored = scored.filter(({ product }) => foldVietnamese(product.category) === category);
    }

    if (normalized.minPrice !== null) {
      scored = scored.filter(({ product }) => product.effectivePrice >= normalized.minPrice);
    }

    if (normalized.maxPrice !== null) {
      scored = scored.filter(({ product }) => product.effectivePrice <= normalized.maxPrice);
    }

    if (normalized.onlySale) {
      scored = scored.filter(({ product }) => product.isSale);
    }

    if (normalized.size) {
      scored = scored.filter(({ product }) =>
        product.availableSizes.some(size => size.toUpperCase() === normalized.size)
      );
    }

    if (normalized.sort === 'price_asc') {
      scored.sort((a, b) =>
        a.product.effectivePrice - b.product.effectivePrice ||
        a.product.id.localeCompare(b.product.id)
      );
    } else if (normalized.sort === 'price_desc') {
      scored.sort((a, b) =>
        b.product.effectivePrice - a.product.effectivePrice ||
        a.product.id.localeCompare(b.product.id)
      );
    } else if (normalized.sort === 'sales_desc') {
      scored.sort((a, b) =>
        b.product.sales - a.product.sales ||
        a.product.id.localeCompare(b.product.id)
      );
    } else if (normalized.keyword) {
      scored.sort((a, b) => b.score - a.score);
    }

    return scored.slice(0, normalized.limit).map(entry => entry.product);
  }

  async function getProductById(id) {
    const normalizedId = normalizeId(id);

    const product = await callModel(() =>
      productModel.getProductById(normalizedId)
    );

    return product ? normalizeProduct(product) : null;
  }

  async function findByIdOrSku(idOrSku) {
    const normalized = normalizeId(idOrSku);
    const byId = await getProductById(normalized);
    if (byId) return byId;

    const target = normalized.toUpperCase();
    const rows = await getAllProducts();
    const matched = rows.find(row =>
      typeof row?.sku === 'string' && row.sku.trim().toUpperCase() === target
    );
    return matched ? normalizeProduct(matched) : null;
  }

  async function calculateTotal(items, options = {}) {
    if (
      !Array.isArray(items) ||
      items.length < 1 ||
      items.length > MAX_ITEMS_PER_TOTAL
    ) {
      fail('INVALID_INPUT', 'Invalid number of total items');
    }

    const normalizedItems = items.map((item, index) => {
      assertPlainObject(item, `items[${index}]`);

      for (const field of Object.keys(item)) {
        if (field !== 'id' && field !== 'quantity') {
          fail('INVALID_INPUT', `Unsupported item field: ${field}`);
        }
      }

      const quantity = item.quantity === undefined ? 1 : item.quantity;

      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
        fail('INVALID_INPUT', `Invalid quantity at items[${index}]`);
      }

      return {
        id: normalizeId(item.id),
        quantity
      };
    });

    const seen = new Set();
    for (const item of normalizedItems) {
      if (seen.has(item.id)) {
        fail('DUPLICATE_PRODUCT_ID', 'Duplicate product IDs are not allowed');
      }
      seen.add(item.id);
    }

    assertPlainObject(options, 'options');

    for (const field of Object.keys(options)) {
      if (field !== 'maxBudget') {
        fail('INVALID_INPUT', `Unsupported total option: ${field}`);
      }
    }

    const maxBudget =
      options.maxBudget === undefined || options.maxBudget === null
        ? null
        : normalizePrice(options.maxBudget, 'maxBudget');

    const products = await callModel(() =>
      Promise.all(normalizedItems.map(item => productModel.getProductById(item.id)))
    );

    const pricesById = new Map();

    for (let index = 0; index < products.length; index += 1) {
      if (!products[index]) {
        fail('PRODUCT_NOT_FOUND', `Product not found: ${normalizedItems[index].id}`);
      }
      const product = normalizeProduct(products[index]);
      pricesById.set(product.id, product.effectivePrice);
    }

    const lineItems = normalizedItems.map(({ id, quantity }) => {
      const unitPrice = pricesById.get(id);
      const lineTotal = unitPrice * quantity;

      if (!Number.isSafeInteger(lineTotal)) {
        fail('INVALID_PRODUCT_DATA', 'Product total exceeds supported range');
      }

      return { id, quantity, unitPrice, lineTotal };
    });

    const total = lineItems.reduce((sum, item) => sum + item.lineTotal, 0);

    if (!Number.isSafeInteger(total)) {
      fail('INVALID_PRODUCT_DATA', 'Product total exceeds supported range');
    }

    return {
      items: lineItems,
      total,
      maxBudget,
      withinBudget: maxBudget === null || total <= maxBudget
    };
  }

  return {
    listCatalog,
    searchProducts,
    getProductById,
    findByIdOrSku,
    calculateTotal
  };
}

module.exports = {
  createChatProductAdapter,
  ChatProductAdapterError,
  normalizeProduct,
  foldVietnamese
};
