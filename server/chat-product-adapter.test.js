'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createChatProductAdapter,
  ChatProductAdapterError,
  foldVietnamese
} = require('./chat-product-adapter');

function makeProduct(overrides = {}) {
  return {
    id: 'prod-1',
    name: 'Đầm Suông Linen Tơ Cổ Vuông',
    sku: 'DVT-DR01',
    category: 'DRESS',
    desc: 'Chất liệu 100% linen tơ tự nhiên thoáng mát.',
    price: 680000,
    isSale: false,
    salePrice: null,
    effectivePrice: 680000,
    images: ['/banner.jpg'],
    sizes: ['S', 'M', 'L'],
    stock: { S: 2, M: 0, L: 3 },
    ...overrides
  };
}

function createFakeProductModel(products = []) {
  const calls = {
    listCalls: [],
    ids: []
  };

  const productModel = {
    async listProducts({ page = 1, limit = 8 } = {}) {
      calls.listCalls.push({ page, limit });
      const safeLimit = Math.max(1, Math.min(50, limit));
      const total = products.length;
      const totalPages = Math.max(1, Math.ceil(total / safeLimit));
      const offset = (page - 1) * safeLimit;
      return {
        products: products.slice(offset, offset + safeLimit),
        total,
        page,
        limit: safeLimit,
        totalPages
      };
    },

    async getProductById(id) {
      calls.ids.push(id);
      return products.find(product => product.id === id) || null;
    }
  };

  return { productModel, calls };
}

function assertAdapterError(promise, code) {
  return assert.rejects(promise, error => {
    assert.ok(error instanceof ChatProductAdapterError);
    assert.equal(error.code, code);
    return true;
  });
}

test('search reports database unavailable when productModel.listProducts fails without leaking connection details', async () => {
  const productModel = {
    async listProducts() {
      const err = new Error('connect ECONNREFUSED postgres://secret:pass@localhost:5432/depvathom');
      err.code = 'ECONNREFUSED';
      throw err;
    },
    async getProductById() {
      return null;
    }
  };

  const service = createChatProductAdapter({ productModel });

  await assert.rejects(
    () => service.searchProducts({ keyword: 'đầm' }),
    error => {
      assert.ok(error instanceof ChatProductAdapterError);
      assert.equal(error.code, 'DATABASE_UNAVAILABLE');
      assert.equal(error.message.includes('postgres://'), false);
      assert.equal(error.message.includes('secret'), false);
      return true;
    }
  );
});

test('getProductById reports database unavailable when productModel.getProductById fails', async () => {
  const productModel = {
    async listProducts() {
      return { products: [], total: 0, page: 1, limit: 50, totalPages: 1 };
    },
    async getProductById() {
      throw new Error('terminating connection due to administrator command');
    }
  };

  const service = createChatProductAdapter({ productModel });

  await assertAdapterError(
    service.getProductById('prod-1'),
    'DATABASE_UNAVAILABLE'
  );
});

test('foldVietnamese removes Vietnamese accents', () => {
  assert.equal(foldVietnamese('ÁO SƠ MI ĐẸP'), 'ao so mi dep');
});

test('search finds products by name and Vietnamese text without accents', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct(),
    makeProduct({
      id: 'prod-blouse-01',
      name: 'Áo Sơ Mi Linen Tơ Cổ Tàu',
      category: 'TOP & BLOUSE'
    })
  ]);

  const service = createChatProductAdapter({ productModel });
  const byAccent = await service.searchProducts({ keyword: 'Áo Sơ Mi' });
  const byUnaccented = await service.searchProducts({ keyword: 'ao so mi' });

  assert.deepEqual(byAccent.map(p => p.id), ['prod-blouse-01']);
  assert.deepEqual(byUnaccented.map(p => p.id), ['prod-blouse-01']);
});

test('search filters by category case-insensitively and without accent sensitivity', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct(),
    makeProduct({
      id: 'prod-blouse-01',
      name: 'Áo Sơ Mi Linen',
      category: 'TOP & BLOUSE'
    })
  ]);

  const service = createChatProductAdapter({ productModel });
  const dresses = await service.searchProducts({ category: 'dress' });
  const blouses = await service.searchProducts({ category: 'top & blouse' });

  assert.deepEqual(dresses.map(p => p.id), ['prod-1']);
  assert.deepEqual(blouses.map(p => p.id), ['prod-blouse-01']);
});

test('search filters by effective sale price and keeps regular price when sale price is invalid', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct({
      id: 'sale',
      price: 680000,
      isSale: true,
      salePrice: 540000,
      effectivePrice: 540000
    }),
    makeProduct({
      id: 'regular',
      price: 620000,
      isSale: false,
      salePrice: null
    }),
    makeProduct({
      id: 'invalid-sale',
      price: 500000,
      isSale: true,
      salePrice: 600000
    })
  ]);

  const service = createChatProductAdapter({ productModel });
  const affordable = await service.searchProducts({ maxPrice: 550000 });

  assert.deepEqual(affordable.map(p => p.id), ['sale', 'invalid-sale']);
  assert.equal(affordable.find(p => p.id === 'sale').effectivePrice, 540000);
  assert.equal(affordable.find(p => p.id === 'sale').price, 680000);
  assert.equal(affordable.find(p => p.id === 'invalid-sale').effectivePrice, 500000);
});

test('search filters by size and excludes out-of-stock sizes', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct({ id: 'available', stock: { S: 0, M: 5, L: 2 } }),
    makeProduct({ id: 'unavailable', stock: { S: 4, M: 0, L: 1 } })
  ]);

  const service = createChatProductAdapter({ productModel });
  const products = await service.searchProducts({ size: 'm' });

  assert.deepEqual(products.map(p => p.id), ['available']);
  assert.deepEqual(products[0].availableSizes, ['L', 'M']);
  assert.deepEqual(products[0].stock, { S: 0, M: 5, L: 2 });
});

test('search sorts by effective price ascending and descending', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct({ id: 'expensive', price: 890000 }),
    makeProduct({ id: 'cheap', price: 340000, isSale: true, salePrice: 280000 })
  ]);

  const service = createChatProductAdapter({ productModel });
  const asc = await service.searchProducts({ sort: 'price_asc' });
  const desc = await service.searchProducts({ sort: 'price_desc' });

  assert.deepEqual(asc.map(p => p.id), ['cheap', 'expensive']);
  assert.deepEqual(desc.map(p => p.id), ['expensive', 'cheap']);
});

test('search paginates via productModel.listProducts when catalog exceeds 50 products', async () => {
  const products = Array.from({ length: 75 }, (_, index) =>
    makeProduct({
      id: `prod-${index + 1}`,
      name: `Product ${index + 1}`
    })
  );

  const { productModel, calls } = createFakeProductModel(products);
  const service = createChatProductAdapter({ productModel });

  const result = await service.searchProducts({ keyword: 'product 75' });

  assert.deepEqual(result.map(p => p.id), ['prod-75']);
  assert.deepEqual(calls.listCalls, [
    { page: 1, limit: 50 },
    { page: 2, limit: 50 }
  ]);
});

test('search respects maximum result limit of 20', async () => {
  const products = Array.from({ length: 25 }, (_, index) =>
    makeProduct({ id: `prod-${index + 1}` })
  );

  const { productModel } = createFakeProductModel(products);
  const service = createChatProductAdapter({ productModel });

  const result = await service.searchProducts({ limit: 100 });
  assert.equal(result.length, 20);
});

test('getProductById returns normalized product with stock and null for missing product', async () => {
  const { productModel } = createFakeProductModel([makeProduct()]);
  const service = createChatProductAdapter({ productModel });

  const found = await service.getProductById('prod-1');
  assert.equal(found.id, 'prod-1');
  assert.equal(found.effectivePrice, 680000);
  assert.deepEqual(found.availableSizes, ['L', 'S']);
  assert.deepEqual(found.stock, { S: 2, M: 0, L: 3 });

  assert.equal(await service.getProductById('non-existent-id'), null);
});

test('calculateTotal uses effective sale price and reports missing/duplicate/invalid items', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct({ id: 'sale', price: 680000, isSale: true, salePrice: 540000 }),
    makeProduct({ id: 'regular', price: 260000 })
  ]);

  const service = createChatProductAdapter({ productModel });
  const result = await service.calculateTotal(
    [{ id: 'sale', quantity: 2 }, { id: 'regular', quantity: 1 }],
    { maxBudget: 1400000 }
  );

  assert.equal(result.total, 1340000);
  assert.equal(result.withinBudget, true);
  assert.deepEqual(result.items, [
    { id: 'sale', quantity: 2, unitPrice: 540000, lineTotal: 1080000 },
    { id: 'regular', quantity: 1, unitPrice: 260000, lineTotal: 260000 }
  ]);

  await assertAdapterError(
    service.calculateTotal([{ id: 'missing', quantity: 1 }]),
    'PRODUCT_NOT_FOUND'
  );
  await assertAdapterError(
    service.calculateTotal([{ id: 'sale', quantity: 1 }, { id: 'sale', quantity: 2 }]),
    'DUPLICATE_PRODUCT_ID'
  );
  await assertAdapterError(
    service.calculateTotal([{ id: 'sale', quantity: 100 }]),
    'INVALID_INPUT'
  );
});

test('adapter rejects invalid productModel interface, premature totalPages, and handles empty salePrice string', async () => {
  assert.throws(() => createChatProductAdapter({ productModel: {} }), TypeError);

  const brokenModel = {
    async listProducts() {
      return { products: [], total: 10, page: 1, limit: 50, totalPages: 1 };
    },
    async getProductById() {
      return null;
    }
  };
  const service = createChatProductAdapter({ productModel: brokenModel });
  await assertAdapterError(service.searchProducts(), 'INVALID_QUERY_RESULT');

  const truncatedPagesModel = {
    async listProducts() {
      return { products: [makeProduct()], total: 10, page: 1, limit: 50, totalPages: 1 };
    },
    async getProductById() {
      return null;
    }
  };
  const truncatedService = createChatProductAdapter({ productModel: truncatedPagesModel });
  await assertAdapterError(truncatedService.searchProducts(), 'INVALID_QUERY_RESULT');

  const { productModel: emptySaleModel } = createFakeProductModel([
    makeProduct({ id: 'empty-sale', price: 500000, isSale: false, salePrice: '' })
  ]);
  const emptySaleService = createChatProductAdapter({ productModel: emptySaleModel });
  const found = await emptySaleService.getProductById('empty-sale');
  assert.equal(found.effectivePrice, 500000);
});


test('search matches all keywords even when they are not adjacent', async () => {
  const { productModel } = createFakeProductModel([
    makeProduct({
      id: 'linen-dress',
      name: 'Đầm Suông Linen Tơ Cổ Vuông',
      desc: 'Chất liệu tự nhiên thoáng mát.'
    }),
    makeProduct({
      id: 'cotton-dress',
      name: 'Đầm Suông Cotton',
      desc: 'Chất liệu cotton mềm mại.'
    }),
    makeProduct({
      id: 'linen-blouse',
      name: 'Áo Sơ Mi Linen',
      category: 'TOP & BLOUSE'
    })
  ]);

  const service = createChatProductAdapter({ productModel });

  const dresses = await service.searchProducts({ keyword: 'đầm linen' });
  const blouses = await service.searchProducts({ keyword: 'áo linen' });
  const missing = await service.searchProducts({ keyword: 'đầm cotton' });

  assert.deepEqual(dresses.map(p => p.id), ['linen-dress']);
  assert.deepEqual(blouses.map(p => p.id), ['linen-blouse']);
  assert.deepEqual(missing.map(p => p.id), ['cotton-dress']);
});
