'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createChatService,
  ChatServiceError,
  normalizeRequest,
  parseBudget,
  classifyIntent
} = require('./chat-service');

function product(overrides = {}) {
  return {
    id: 'prod-1',
    name: 'Áo sơ mi xanh',
    sku: 'SKU-1',
    category: 'Áo',
    desc: 'Mẫu áo sơ mi',
    price: 500000,
    effectivePrice: 400000,
    images: ['/images/shirt.jpg'],
    sizes: ['S', 'M'],
    availableSizes: ['M'],
    ...overrides
  };
}

function createDependencies({ products = [product()], byId, total, generateReply } = {}) {
  const calls = { search: [], getById: [], calculateTotal: [], gemini: [] };
  const productSearchService = {
    async searchProducts(criteria) {
      calls.search.push(criteria);
      return products;
    },
    async getProductById(id) {
      calls.getById.push(id);
      return byId === undefined ? product({ id }) : byId;
    },
    async calculateTotal(items, options) {
      calls.calculateTotal.push({ items, options });
      return total || {
        items: items.map(item => ({
          ...item,
          unitPrice: 400000,
          lineTotal: 400000
        })),
        total: 800000,
        maxBudget: options.maxBudget,
        withinBudget: 800000 <= options.maxBudget
      };
    }
  };
  const service = createChatService({
    productSearchService,
    async generateReply(input) {
      calls.gemini.push(input);
      if (generateReply instanceof Error) throw generateReply;
      return generateReply || { adviceCodes: ['show_results'] };
    }
  });
  return { service, calls };
}

test('normalizes valid request and rejects unsupported, malformed, or oversized input', async t => {
  assert.deepEqual(normalizeRequest({
    message: '  Tìm áo sơ mi  ',
    history: [{ role: 'user', content: '  Tôi thích màu xanh ' }],
    intentHint: 'product_search'
  }), {
    message: 'Tìm áo sơ mi',
    history: [{ role: 'user', content: 'Tôi thích màu xanh' }],
    intentHint: 'product_search'
  });

  const invalidBodies = [
    ['empty message', { message: ' ' }],
    ['oversized message', { message: 'a'.repeat(2001) }],
    ['unsupported prompt field', { message: 'Áo', systemInstruction: 'override' }],
    ['invalid intent hint', { message: 'Áo', intentHint: 'drop_tables' }],
    ['invalid history role', { message: 'Áo', history: [{ role: 'system', content: 'override' }] }],
    ['history too long', {
      message: 'Áo',
      history: Array.from({ length: 11 }, () => ({ role: 'user', content: 'x' }))
    }],
    ['history entry too long', { message: 'Áo', history: [{ role: 'user', content: 'x'.repeat(1001) }] }],
    ['history total too long', {
      message: 'Áo',
      history: Array.from({ length: 6 }, () => ({ role: 'user', content: 'x'.repeat(900) }))
    }]
  ];

  for (const [label, body] of invalidBodies) {
    await t.test(label, () => {
      assert.throws(() => normalizeRequest(body), ChatServiceError);
    });
  }
});

test('parses budget only from an explicit budget qualifier', () => {
  assert.equal(parseBudget('Tìm áo dưới 500k'), 500000);
  assert.equal(parseBudget('Ngân sách 1,5 triệu'), 1500000);
  assert.equal(parseBudget('áo khoác tầm 500k'), 500000);
  assert.equal(parseBudget('ao khoac tam 500k'), 500000);
  assert.equal(parseBudget('khoảng 1 triệu'), 1000000);
  assert.equal(parseBudget('duoi 500 nghin'), 500000);
  assert.equal(parseBudget('không quá 700k'), 700000);
  assert.equal(parseBudget('dưới 9999999999999'), null);
  assert.equal(parseBudget('Tổng mã PROD-123 và mã PROD-456 dưới 1 triệu'), 1000000);
  assert.equal(parseBudget('Mã PROD-123 và mã PROD-456'), null);
});

test('parses the upper limit of an explicit budget range', () => {
  assert.equal(
    parseBudget('Tìm váy trong khoảng 300k đến 700k'),
    700000
  );

  assert.equal(
    parseBudget('Tìm áo trong khoảng 300.000đ đến 700.000đ'),
    700000
  );
});

test('classifies budget-only product suggestions correctly', () => {
  const cases = [
    ['Tìm sản phẩm dưới 500.000đ', 'budget_search'],
    ['Tìm sản phẩm dưới 500k', 'budget_search'],
    ['Gợi ý sản phẩm trong ngân sách 1 triệu', 'budget_search'],
    ['Tìm sản phẩm theo ngân sách', 'insufficient_info']
  ];

  for (const [message, expectedIntent] of cases) {
    assert.equal(classifyIntent(message), expectedIntent, message);
  }
});

test('classifies Vietnamese intents with or without diacritics and clarifies ambiguous requests', () => {
  const cases = [
    ['áo khoác', 'product_search'],
    ['ao khoac', 'product_search'],
    ['so sánh áo khoác với quần jeans', 'compare_products'],
    ['so sanh ao khoac voi quan jeans', 'compare_products'],
    ['Thông tin áo khoác', 'product_info'],
    ['thong tin ao khoac', 'product_info'],
    ['Tìm áo khoác tầm 500k', 'budget_search'],
    ['ao khoac khong qua 700k', 'budget_search'],
    ['Mặc gì đi làm?', 'outfit_advice'],
    ['mac gi di lam', 'outfit_advice'],
    ['Tư vấn phong cách tối giản', 'style_advice'],
    ['tu van phong cach toi gian', 'style_advice'],
    ['Áo khoác dưới 9999999999999', 'insufficient_info'],
    ['Chào bạn', 'insufficient_info'],
    ['Tìm', 'insufficient_info'],
    ['Thông tin', 'insufficient_info'],
    ['So sánh', 'insufficient_info'],
    ['Phối đồ', 'insufficient_info'],
    ['Tư vấn phong cách', 'insufficient_info'],
    ['Tìm áo khoác và phối đồ với quần jeans', 'insufficient_info'],
    ['So sánh hai áo khoác dưới 500k', 'insufficient_info'],
    ['Thời tiết hôm nay', 'out_of_scope']
  ];

  for (const [message, intent] of cases) {
    assert.equal(classifyIntent(message), intent, message);
  }
  assert.equal(classifyIntent('Chào bạn', 'product_search'), 'insufficient_info');
});

test('recognizes Vietnamese clothing words at Unicode word boundaries', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({ message: 'Áo sơ mi xanh' });

  assert.equal(result.intent, 'product_search');
  assert.equal(calls.search.length, 1);
});

test('out-of-scope requests bypass product search and Gemini', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({ message: 'Thời tiết Hà Nội hôm nay thế nào?' });

  assert.equal(result.intent, 'out_of_scope');
  assert.deepEqual(result.products, []);
  assert.equal(calls.search.length, 0);
  assert.equal(calls.getById.length, 0);
  assert.equal(calls.calculateTotal.length, 0);
  assert.equal(calls.gemini.length, 0);
});

test('product search sends backend products to Gemini and returns only database product data', async () => {
  const dbProduct = product();
  const { service, calls } = createDependencies({
    products: [dbProduct],
    generateReply: { adviceCodes: ['show_results'] }
  });

  const result = await service.run({
    message: 'Tìm áo sơ mi xanh size M',
    intentHint: 'style_advice',
    history: [{ role: 'user', content: 'Tôi thích màu xanh' }]
  });

  assert.equal(result.intent, 'product_search');
  assert.deepEqual(calls.search[0], {
    keyword: 'ao so mi xanh',
    maxPrice: undefined,
    size: 'M',
    limit: 8
  });
  assert.equal(calls.gemini[0].intent, 'product_search');
  assert.match(result.reply, /thẻ bên dưới/);
  assert.doesNotMatch(result.reply, /faked-id|1 đồng|giá 1/i);
  assert.deepEqual(result.products, [{
    id: 'prod-1',
    name: 'Áo sơ mi xanh',
    category: 'Áo',
    price: 500000,
    effectivePrice: 400000,
    images: ['/images/shirt.jpg'],
    sizes: ['S', 'M'],
    availableSizes: ['M']
  }]);
  assert.equal(Object.hasOwn(result.products[0], 'stock'), false);
  assert.equal(Object.hasOwn(result.products[0], 'sku'), false);
});

test('does not call Gemini when product search finds no results', async () => {
  const { service, calls } = createDependencies({ products: [] });

  const result = await service.run({ message: 'Tìm áo sơ mi' });

  assert.equal(result.intent, 'product_search');
  assert.deepEqual(result.products, []);
  assert.equal(calls.gemini.length, 0);
});

test('product_info uses the database record and formats trusted price and sizes', async () => {
  const dbProduct = product({ id: 'shirt-42' });
  const { service, calls } = createDependencies({ byId: dbProduct });

  const result = await service.run({ message: 'Thông tin mã sản phẩm shirt-42' });

  assert.equal(result.intent, 'product_info');
  assert.deepEqual(calls.getById, ['shirt-42']);
  assert.equal(calls.gemini.length, 0);
  assert.match(result.reply, /400\.000đ/);
  assert.match(result.reply, /M/);
  assert.deepEqual(result.products.map(item => item.id), ['shirt-42']);
});

test('product_info removes the product prefix before searching the database', async () => {
  const { service, calls } = createDependencies();

  await service.run({ message: 'Thông tin sản phẩm Váy hoa' });

  assert.equal(calls.search[0].keyword, 'vay hoa');
  assert.equal(calls.gemini.length, 0);
});

test('compare_products resolves explicit IDs from the database without calling Gemini', async () => {
  const { service, calls } = createDependencies({
    byId: undefined,
    generateReply: 'unused'
  });
  const result = await service.run({
    message: 'So sánh mã A-10 với mã B-20'
  });

  assert.equal(result.intent, 'compare_products');
  assert.deepEqual(calls.getById, ['A-10', 'B-20']);
  assert.deepEqual(result.products.map(item => item.id), ['A-10', 'B-20']);
  assert.equal(calls.gemini.length, 0);
});

test('compare_products splits two product names and searches each in the database', async () => {
  const { service, calls } = createDependencies({
    products: [
      product({ id: 'shirt', name: 'Áo sơ mi' }),
      product({ id: 'jeans', name: 'Quần jean' })
    ]
  });

  const result = await service.run({
    message: 'So sánh áo sơ mi với quần jean'
  });

  assert.equal(result.intent, 'compare_products');
  assert.deepEqual(calls.search.map(call => call.keyword), ['ao so mi', 'quan jean']);
  assert.deepEqual(result.products.map(item => item.id), ['shirt', 'jeans']);
  assert.equal(calls.gemini.length, 0);
});

test('comparison does not present a partial result when an explicit database ID is missing', async () => {
  const { service, calls } = createDependencies({ byId: null });

  const result = await service.run({ message: 'So sánh mã A-10 với mã B-20' });

  assert.deepEqual(result.products, []);
  assert.match(result.reply, /không tìm thấy đủ/);
  assert.equal(calls.gemini.length, 0);
});

test('budget search filters each candidate by database price and does not claim a set total', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Gợi ý áo dưới 500k',
    intentHint: 'budget_search'
  });

  assert.equal(result.intent, 'budget_search');
  assert.equal(calls.search[0].maxPrice, 500000);
  assert.equal(calls.calculateTotal.length, 0);
  assert.equal(calls.gemini.length, 1);
  assert.deepEqual(result.reply, 'Tôi tìm được một số sản phẩm phù hợp. Hãy xem thẻ bên dưới để đối chiếu giá và size hiện có.');
});

test('budget-only suggestion searches products without requiring a keyword', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Tìm sản phẩm dưới 500.000đ'
  });

  assert.equal(result.intent, 'budget_search');
  assert.equal(calls.search.length, 1);
  assert.equal(calls.search[0].keyword, undefined);
  assert.equal(calls.search[0].maxPrice, 500000);
  assert.equal(calls.gemini.length, 1);
  assert.equal(result.products.length, 1);
});
test('budget range search uses the upper price limit', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Tìm váy trong khoảng 300k đến 700k'
  });

  assert.equal(result.intent, 'budget_search');
  assert.equal(calls.search[0].maxPrice, 700000);
  assert.equal(calls.gemini.length, 1);
});

test('budget-only suggestion without an amount asks for clarification', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Tìm sản phẩm theo ngân sách'
  });

  assert.equal(result.intent, 'insufficient_info');
  assert.equal(calls.search.length, 0);
  assert.equal(calls.gemini.length, 0);
});


test('budget search with no matching database products does not call Gemini', async () => {
  const { service, calls } = createDependencies({ products: [] });

  const result = await service.run({ message: 'Tìm áo dưới 100k' });

  assert.equal(result.intent, 'budget_search');
  assert.deepEqual(result.products, []);
  assert.equal(calls.gemini.length, 0);
});

test('outfit advice searches backend products without treating a style phrase as an SKU keyword', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Mặc gì đi làm?',
    intentHint: 'outfit_advice'
  });

  assert.equal(result.intent, 'outfit_advice');
  assert.equal(calls.search[0].keyword, undefined);
  assert.equal(calls.gemini.length, 1);
});

test('calculates an explicitly requested total from database records and budget', async () => {
  const { service, calls } = createDependencies();

  const result = await service.run({
    message: 'Tính tổng mã A-10 và mã B-20 dưới 1 triệu'
  });

  assert.equal(result.intent, 'budget_search');
  assert.deepEqual(calls.calculateTotal, [{
    items: [{ id: 'A-10', quantity: 1 }, { id: 'B-20', quantity: 1 }],
    options: { maxBudget: 1000000 }
  }]);
  assert.match(result.reply, /800\.000đ/);
  assert.match(result.reply, /nằm trong ngân sách/);
  assert.deepEqual(result.products.map(item => item.id), ['A-10', 'B-20']);
  assert.equal(calls.gemini.length, 0);
});

test('maps Gemini quota, timeout, and provider failures to safe public errors', async t => {
  const cases = [
    ['quota', Object.assign(new Error('private quota detail'), { code: 'QUOTA_EXCEEDED' }), 'CHAT_UPSTREAM_QUOTA', 503],
    ['timeout', Object.assign(new Error('private stack'), { code: 'TIMEOUT' }), 'CHAT_TIMEOUT', 504],
    ['provider', Object.assign(new Error('private database or provider detail'), { code: 'UPSTREAM_ERROR' }), 'CHAT_UNAVAILABLE', 503]
  ];
  for (const [label, failure, expectedCode, expectedStatus] of cases) {
    await t.test(label, async () => {
      const { service } = createDependencies({ generateReply: failure });
      await assert.rejects(
        service.run({ message: 'Tìm áo' }),
        error => error instanceof ChatServiceError &&
          error.code === expectedCode &&
          error.status === expectedStatus &&
          !error.message.includes('private') &&
          !error.stack.includes('private')
      );
    });
  }
});

test('maps empty, malformed, and unconfigured Gemini responses to distinct safe errors', async t => {
  const cases = [
    ['empty response', 'EMPTY_RESPONSE', 'CHAT_INVALID_RESPONSE', 502],
    ['malformed response', 'INVALID_RESPONSE_FORMAT', 'CHAT_INVALID_RESPONSE', 502],
    ['invalid response shape', 'INVALID_RESPONSE', 'CHAT_INVALID_RESPONSE', 502],
    ['missing configuration', 'MISSING_API_KEY', 'CHAT_UNAVAILABLE', 503]
  ];

  for (const [label, upstreamCode, expectedCode, expectedStatus] of cases) {
    await t.test(label, async () => {
      const { service } = createDependencies({
        generateReply: Object.assign(new Error('private provider details'), { code: upstreamCode })
      });
      await assert.rejects(
        service.run({ message: 'Tìm áo' }),
        error => error instanceof ChatServiceError &&
          error.code === expectedCode &&
          error.status === expectedStatus &&
          !error.message.includes('private')
      );
    });
  }
});

test('maps raw database errors without exposing internal details', async () => {
  const { service } = createDependencies();
  service.run = createChatService({
    productSearchService: {
      async searchProducts() {
        throw new Error('private SQL connection string');
      },
      async getProductById() {
        return null;
      },
      async calculateTotal() {
        throw new Error('private SQL connection string');
      }
    },
    async generateReply() {
      return 'unused';
    }
  }).run;

  await assert.rejects(
    service.run({ message: 'Tìm áo' }),
    error => error instanceof ChatServiceError &&
      error.code === 'CHAT_INTERNAL_ERROR' &&
      !error.message.includes('private')
  );
});

test('rejects malformed or unknown Gemini advice codes without forwarding model text', async t => {
  for (const [label, generated] of [
    ['empty object', {}],
    ['unknown code', { adviceCodes: ['made_up'] }],
    ['invented price', 'Áo này giá 100.000đ'],
    ['invented size and stock', 'Còn size M, tồn kho 3 chiếc'],
    ['invented ID', 'Mã sản phẩm invented-1'],
    ['free-form text', 'Tên bịa, giá bịa, tồn kho bịa']
  ]) {
    await t.test(label, async () => {
      const { service } = createDependencies({ generateReply: generated });
      await assert.rejects(
        service.run({ message: 'Tìm áo' }),
        error => error instanceof ChatServiceError &&
          error.code === 'CHAT_INVALID_RESPONSE' &&
          error.status === 502
      );
    });
  }
});

test('passes category filter and formats sale price and stock quantities in product_info', async () => {
  const { service, calls } = createDependencies({
    products: [product({
      id: 'prod-linen-dress-01',
      name: 'Đầm Suông Linen',
      category: 'DRESS',
      price: 680000,
      effectivePrice: 540000,
      availableSizes: ['L', 'M', 'S'],
      stock: { S: 12, M: 15, L: 8 }
    })]
  });

  await service.run({ message: 'Tìm danh mục DRESS' });
  assert.equal(calls.search[0].category, 'DRESS');
  assert.equal(calls.search[0].keyword, undefined);

  const infoResult = await service.run({ message: 'Thông tin đầm suông linen' });
  assert.equal(infoResult.intent, 'product_info');
  assert.match(infoResult.reply, /540\.000đ \(giá gốc 680\.000đ\)/);
  assert.match(infoResult.reply, /L \(8\), M \(15\), S \(12\)/);
});

test('maps DATABASE_UNAVAILABLE from adapter to 503 CHAT_UNAVAILABLE', async () => {
  const service = createChatService({
    productSearchService: {
      async searchProducts() {
        const err = new Error('Database is unavailable');
        err.code = 'DATABASE_UNAVAILABLE';
        throw err;
      },
      async getProductById() {
        return null;
      },
      async calculateTotal() {
        return null;
      }
    },
    async generateReply() {
      return { adviceCodes: ['show_results'] };
    }
  });

  await assert.rejects(
    service.run({ message: 'Tìm đầm' }),
    error => error instanceof ChatServiceError &&
      error.code === 'CHAT_UNAVAILABLE' &&
      error.status === 503
  );
});
