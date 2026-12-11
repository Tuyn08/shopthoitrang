'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const {
  mountChatApi,
  createInMemoryRateLimitStore,
  isChatEnabled,
  isAllowedOrigin
} = require('./chat-route');
const { createChatService } = require('./chat-service');
const { createChatProductAdapter } = require('./chat-product-adapter');

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve())
    );
  }
}

function fakeChatService(run = async () => ({
  intent: 'out_of_scope',
  reply: 'Trợ lý thời trang.',
  products: []
})) {
  return { run };
}

test('server registers Chat API before global body parsers, session, attachUser, and routers', () => {
  const source = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const trustProxy = source.indexOf("app.set('trust proxy', 1)");
  const chatMount = source.indexOf('mountChatApi(app, { chatService });');
  const globalJsonParser = source.indexOf("app.use(express.json({ limit: '15mb' }))");
  const sessionMount = source.indexOf('session(');
  const attachUserMount = source.indexOf('app.use(attachUser)');
  const pagesMount = source.indexOf("app.use('/', pagesRouter)");

  assert.ok(trustProxy >= 0);
  assert.ok(chatMount >= 0);
  assert.ok(chatMount < globalJsonParser);
  assert.ok(globalJsonParser < sessionMount);
  assert.ok(sessionMount < attachUserMount);
  assert.ok(attachUserMount < pagesMount);
});

test('isChatEnabled allows both development and production unless explicitly disabled', () => {
  assert.equal(isChatEnabled({ chatEnabled: undefined }), true);
  assert.equal(isChatEnabled({ chatEnabled: 'true' }), true);
  assert.equal(isChatEnabled({ chatEnabled: 'false' }), false);
  assert.equal(isChatEnabled({ chatEnabled: false }), false);
});

test('isAllowedOrigin permits local, same-host Render, and configured origins while rejecting foreign origins', () => {
  const fakeRenderReq = {
    protocol: 'https',
    get(name) {
      const key = name.toLowerCase();
      if (key === 'host') return 'dep-va-thom-boutique.onrender.com';
      if (key === 'x-forwarded-proto') return 'https';
      return undefined;
    }
  };

  assert.equal(isAllowedOrigin('http://localhost:3001', fakeRenderReq), true);
  assert.equal(isAllowedOrigin('https://dep-va-thom-boutique.onrender.com', fakeRenderReq), true);
  assert.equal(isAllowedOrigin('http://dep-va-thom-boutique.onrender.com', fakeRenderReq), false);
  assert.equal(isAllowedOrigin('https://evil.example', fakeRenderReq), false);
});

test('works in production mode on Render same-origin and blocks foreign origins', async () => {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const app = express();
    app.set('trust proxy', 1);
    mountChatApi(app, {
      chatService: fakeChatService(),
      renderExternalUrl: 'https://dep-va-thom-boutique.onrender.com'
    });

    await withServer(app, async baseUrl => {
      const renderReq = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://dep-va-thom-boutique.onrender.com'
        },
        body: JSON.stringify({ message: 'Thời tiết thế nào?' })
      });
      assert.equal(renderReq.status, 200);
      assert.equal(
        renderReq.headers.get('access-control-allow-origin'),
        'https://dep-va-thom-boutique.onrender.com'
      );

      const foreignReq = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://attacker.example'
        },
        body: JSON.stringify({ message: 'Thời tiết thế nào?' })
      });
      assert.equal(foreignReq.status, 403);
      assert.equal((await foreignReq.json()).error.code, 'ORIGIN_NOT_ALLOWED');
    });
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }
});

test('returns 404 CHAT_DISABLED when chatEnabled is false', async () => {
  let serviceCalls = 0;
  const app = express();
  mountChatApi(app, {
    chatEnabled: false,
    chatService: fakeChatService(async () => {
      serviceCalls += 1;
      return { intent: 'out_of_scope', reply: 'unreachable', products: [] };
    })
  });

  await withServer(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Thời tiết thế nào?' })
    });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'CHAT_DISABLED');
    assert.equal(serviceCalls, 0);
  });
});

test('uses route-specific 16kb JSON body limit and safe parser errors without breaking 15mb website APIs', async () => {
  const app = express();
  mountChatApi(app, { chatService: fakeChatService() });
  app.use(express.json({ limit: '15mb' }));
  app.post('/api/legacy', (req, res) => res.json({ success: true, received: req.body.value }));

  await withServer(app, async baseUrl => {
    const oversized = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'x'.repeat(17000) })
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'PAYLOAD_TOO_LARGE');

    const malformed = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"message":'
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, 'INVALID_JSON');

    const legacy = await fetch(`${baseUrl}/api/legacy`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 'ok' })
    });
    assert.equal(legacy.status, 200);
    assert.deepEqual(await legacy.json(), { success: true, received: 'ok' });
  });
});

test('rate limiter denies excess requests and supports shared store', async () => {
  const app = express();
  const limiterStore = createInMemoryRateLimitStore();
  mountChatApi(app, {
    chatService: fakeChatService(),
    rateLimitStore: limiterStore,
    rateLimit: { limit: 1, windowMs: 60000 }
  });

  await withServer(app, async baseUrl => {
    const first = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Thời tiết thế nào?' })
    });
    assert.equal(first.status, 200);

    const limited = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Thời tiết thế nào?' })
    });
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'RATE_LIMITED');
    assert.ok(limited.headers.get('retry-after'));
  });
});

test('end-to-end chat route with productModel adapter handles DB error and real product queries safely', async () => {
  const sampleProducts = [
    {
      id: 'prod-linen-dress-01',
      name: 'Đầm Suông Linen Tơ Cổ Vuông Hoa Cúc',
      sku: 'DVT-DR01',
      category: 'DRESS',
      desc: 'Chất liệu 100% linen tơ tự nhiên.',
      price: 680000,
      isSale: true,
      salePrice: 540000,
      effectivePrice: 540000,
      images: ['https://images.unsplash.com/photo-1595777457583-95e059d581b8?auto=format&fit=crop&w=800&q=80'],
      sizes: ['S', 'M', 'L'],
      stock: { S: 12, M: 15, L: 8 }
    }
  ];

  let failDb = false;
  const adapter = createChatProductAdapter({
    productModel: {
      async listProducts() {
        if (failDb) throw new Error('sensitive pg error string');
        return { products: sampleProducts, total: 1, page: 1, limit: 50, totalPages: 1 };
      },
      async getProductById(id) {
        if (failDb) throw new Error('sensitive pg error string');
        return sampleProducts.find(p => p.id === id) || null;
      }
    }
  });

  const service = createChatService({
    productSearchService: adapter,
    async generateReply() {
      return { adviceCodes: ['show_results'] };
    }
  });

  const app = express();
  mountChatApi(app, { chatService: service });

  await withServer(app, async baseUrl => {
    const searchRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Tìm dam suong linen' })
    });
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.equal(searchBody.success, true);
    assert.equal(searchBody.products[0].id, 'prod-linen-dress-01');
    assert.equal(searchBody.products[0].effectivePrice, 540000);

    const infoRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Thông tin mã prod-linen-dress-01' })
    });
    const infoBody = await infoRes.json();
    assert.equal(infoRes.status, 200);
    assert.match(infoBody.reply, /540\.000đ/);
    assert.match(infoBody.reply, /S \(12\)/);

    failDb = true;
    const dbDownRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Tìm đầm' })
    });
    assert.equal(dbDownRes.status, 503);
    const dbDownBody = await dbDownRes.json();
    assert.equal(dbDownBody.error.code, 'CHAT_UNAVAILABLE');
    assert.equal(JSON.stringify(dbDownBody).includes('sensitive pg error'), false);
  });
});
