import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ChatWidgetError,
  buildProductDetailUrl,
  containsSensitiveInformation,
  createChatMessageElement,
  createChatWidgetController,
  postChatMessage,
  safeImageUrl,
  validateChatResponse
} from './chat-widget.mjs';

function product(overrides = {}) {
  return {
    id: 'prod-linen-dress-01',
    name: 'Đầm Suông Linen Tơ Cổ Vuông Hoa Cúc',
    category: 'DRESS',
    price: 680000,
    effectivePrice: 540000,
    images: ['/banner.jpg'],
    sizes: ['S', 'M', 'L'],
    availableSizes: ['L', 'M', 'S'],
    ...overrides
  };
}

function response(overrides = {}) {
  return {
    success: true,
    intent: 'product_search',
    reply: 'Tôi tìm được một lựa chọn.',
    products: [],
    error: null,
    ...overrides
  };
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this._textContent = '';
    this.innerHTMLAssignments = 0;
  }

  set textContent(value) {
    this._textContent = String(value);
    this.children = [];
  }

  get textContent() {
    return this._textContent + this.children.map(child => child.textContent).join('');
  }

  set innerHTML(_value) {
    this.innerHTMLAssignments += 1;
    throw new Error('innerHTML must not be used by chat rendering');
  }

  append(...children) {
    this.children.push(...children);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(name, callback) {
    this.listeners[name] = callback;
  }
}

const fakeDocument = {
  createElement(tagName) {
    return new FakeElement(tagName);
  }
};

function flatten(node) {
  return [node, ...node.children.flatMap(flatten)];
}

test('opens and closes the chat controller without persisting state', () => {
  const controller = createChatWidgetController({ requestChat: async () => response() });

  assert.equal(controller.getState().open, false);
  controller.open();
  assert.equal(controller.getState().open, true);
  controller.close();
  assert.equal(controller.getState().open, false);
  assert.equal(Object.hasOwn(controller.getState(), 'history'), false);
});

test('posts only the current message to the Chat API endpoint', async () => {
  let request;
  await postChatMessage('Tìm đầm linen', async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => response() };
  });

  assert.equal(request.url, '/api/chat');
  assert.equal(request.options.method, 'POST');
  assert.deepEqual(request.options.headers, { 'Content-Type': 'application/json' });
  assert.deepEqual(JSON.parse(request.options.body), { message: 'Tìm đầm linen' });
});

test('sends one request, exposes loading state, and blocks duplicate submissions', async () => {
  let resolveRequest;
  let requestCount = 0;
  const controller = createChatWidgetController({
    requestChat() {
      requestCount += 1;
      return new Promise(resolve => {
        resolveRequest = resolve;
      });
    }
  });

  const pending = controller.submit('Tôi muốn tìm đầm linen.');
  assert.equal(controller.getState().sending, true);
  assert.equal(await controller.submit('Gửi lặp'), false);
  assert.equal(requestCount, 1);
  resolveRequest(response());

  assert.equal(await pending, true);
  assert.equal(controller.getState().sending, false);
  assert.equal(controller.getState().messages.at(-1).text, 'Tôi tìm được một lựa chọn.');
});

test('shows a safe API error and retries the failed message', async () => {
  const submitted = [];
  const controller = createChatWidgetController({
    async requestChat(message) {
      submitted.push(message);
      if (submitted.length === 1) {
        throw new ChatWidgetError('CHAT_UNAVAILABLE', 'private provider details', 503);
      }
      return response();
    }
  });

  assert.equal(await controller.submit('Tìm váy linen'), false);
  const failure = controller.getState().messages.at(-1);
  assert.equal(failure.retryable, true);
  assert.match(failure.text, /tạm thời không khả dụng/);
  assert.doesNotMatch(failure.text, /private provider/);
  assert.equal(await controller.retryLast(), true);
  assert.deepEqual(submitted, ['Tìm váy linen', 'Tìm váy linen']);
});

test('blocks sensitive or oversized messages before making an API request', async () => {
  let requests = 0;
  const controller = createChatWidgetController({
    async requestChat() {
      requests += 1;
      return response();
    }
  });

  assert.equal(containsSensitiveInformation('Email me@example.com'), true);
  assert.equal(containsSensitiveInformation('Sản phẩm dưới 500.000đ'), false);
  assert.equal(await controller.submit('Tôi muốn hỏi về đơn hàng #123'), false);
  assert.equal(await controller.submit('x'.repeat(2001)), false);
  assert.equal(requests, 0);
  assert.match(controller.getState().messages.at(-1).text, /tối đa 2000 ký tự/);
});

test('validates product data and displays backend facts instead of reply product claims', async () => {
  const backendProduct = product();
  const normalized = validateChatResponse(response({
    reply: 'Một nội dung không được dùng để mô tả dữ liệu sản phẩm.',
    products: [backendProduct]
  }));
  assert.equal(normalized.products[0].effectivePrice, 540000);
  assert.equal(normalized.products[0].availableSizes.join(', '), 'L, M, S');

  const controller = createChatWidgetController({
    async requestChat() {
      return response({
        reply: 'Model bịa giá 1đ và mã fake.',
        products: [backendProduct]
      });
    }
  });
  await controller.submit('Tìm đầm linen');
  const assistantMessage = controller.getState().messages.at(-1);
  assert.match(assistantMessage.text, /từng thẻ/);
  assert.doesNotMatch(assistantMessage.text, /1đ|fake/);
  assert.deepEqual(assistantMessage.products, [backendProduct]);
});

test('preserves deterministic product_info stock and sale price reply', async () => {
  const backendProduct = product();
  const controller = createChatWidgetController({
    async requestChat() {
      return response({
        intent: 'product_info',
        reply: 'Đầm Suông Linen Tơ Cổ Vuông Hoa Cúc: 540.000đ (giá gốc 680.000đ); size còn hàng: L (8), M (15), S (12).',
        products: [backendProduct]
      });
    }
  });

  await controller.submit('Thông tin mã prod-linen-dress-01');
  const assistantMessage = controller.getState().messages.at(-1);
  assert.match(assistantMessage.text, /540\.000đ/);
  assert.match(assistantMessage.text, /L \(8\)/);
});

test('rejects malformed response and product shapes before rendering', () => {
  assert.throws(() => validateChatResponse({ success: true }), error =>
    error instanceof ChatWidgetError && error.code === 'INVALID_RESPONSE'
  );
  assert.throws(() => validateChatResponse(response({
    products: [product({ effectivePrice: 900000 })]
  })), error => error instanceof ChatWidgetError && error.code === 'INVALID_RESPONSE');
  assert.throws(() => validateChatResponse(response({
    products: [product({ availableSizes: 'M, L' })]
  })), error => error instanceof ChatWidgetError && error.code === 'INVALID_RESPONSE');
});

test('renders user and product text as text nodes, rejects unsafe images, and links to /products/:id', () => {
  const attack = '<img src=x onerror=alert(1)>';
  const openedIds = [];
  const userMessage = createChatMessageElement(fakeDocument, {
    role: 'user',
    text: attack
  });
  const productMessage = createChatMessageElement(fakeDocument, {
    role: 'assistant',
    text: 'Sản phẩm backend.',
    products: [product({ name: attack, images: ['javascript:alert(1)'] })]
  }, {
    onOpenProduct(id) {
      openedIds.push(id);
    }
  });

  assert.equal(userMessage.textContent, attack);
  assert.equal(flatten(userMessage).some(node => node.tagName === 'IMG'), false);
  assert.equal(productMessage.textContent.includes(attack), true);
  assert.equal(flatten(productMessage).some(node => node.tagName === 'SCRIPT'), false);
  assert.equal(flatten(productMessage).some(node => node.innerHTMLAssignments > 0), false);

  const detailBtn = flatten(productMessage).find(node => node.className === 'chat-product-link');
  assert.ok(detailBtn);
  detailBtn.listeners.click();
  assert.deepEqual(openedIds, ['prod-linen-dress-01']);
  assert.equal(buildProductDetailUrl('prod-linen-dress-01'), '/products/prod-linen-dress-01');
  assert.equal(buildProductDetailUrl('sp/1'), '/products/sp%2F1');

  assert.equal(safeImageUrl('javascript:alert(1)'), '');
  assert.equal(safeImageUrl('//attacker.example/image.jpg'), '');
  assert.equal(safeImageUrl('/banner.jpg'), '/banner.jpg');
});
