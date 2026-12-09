export const MAX_CHAT_MESSAGE_LENGTH = 2000;
export const MAX_CHAT_PRODUCTS = 8;

const VALID_INTENTS = new Set([
  'product_search',
  'outfit_advice',
  'budget_search',
  'product_info',
  'compare_products',
  'style_advice',
  'out_of_scope',
  'insufficient_info'
]);

const INITIAL_MESSAGE = 'Xin chào! Tôi có thể giúp bạn tìm sản phẩm và gợi ý phối đồ từ danh mục của cửa hàng.';
const PRODUCTS_REPLY = 'Đây là những sản phẩm phù hợp từ danh mục cửa hàng. Giá và size khả dụng được hiển thị trong từng thẻ.';
const SENSITIVE_MESSAGE = 'Vui lòng không gửi mật khẩu, thông tin tài khoản, đơn hàng hoặc dữ liệu cá nhân. Hãy thử lại chỉ với tiêu chí thời trang.';

export class ChatWidgetError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'ChatWidgetError';
    this.code = code;
    this.status = status;
  }
}

export function buildProductDetailUrl(productId) {
  return `/products/${encodeURIComponent(String(productId || '').trim())}`;
}

function isPlainObject(value) {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null);
}

function isTextArray(value, maxLength, maxItems) {
  return Array.isArray(value) &&
    value.length <= maxItems &&
    value.every(item => typeof item === 'string' && item.length > 0 && item.length <= maxLength);
}

function validateProduct(product) {
  if (!isPlainObject(product) ||
    typeof product.id !== 'string' ||
    !product.id.trim() ||
    product.id.length > 100 ||
    typeof product.name !== 'string' ||
    !product.name.trim() ||
    product.name.length > 200 ||
    typeof product.category !== 'string' ||
    product.category.length > 100 ||
    !Number.isSafeInteger(product.price) ||
    product.price < 0 ||
    !Number.isSafeInteger(product.effectivePrice) ||
    product.effectivePrice < 0 ||
    product.effectivePrice > product.price ||
    !isTextArray(product.images, 1000, 3) ||
    !isTextArray(product.sizes, 30, 20) ||
    !isTextArray(product.availableSizes, 30, 20)) {
    throw new ChatWidgetError('INVALID_RESPONSE', 'Chat API returned an invalid product.');
  }

  return {
    id: product.id,
    name: product.name,
    category: product.category,
    price: product.price,
    effectivePrice: product.effectivePrice,
    images: product.images,
    sizes: product.sizes,
    availableSizes: product.availableSizes
  };
}

export function validateChatResponse(response) {
  if (!isPlainObject(response) ||
    response.success !== true ||
    !VALID_INTENTS.has(response.intent) ||
    typeof response.reply !== 'string' ||
    response.reply.length > 4000 ||
    !Array.isArray(response.products) ||
    response.products.length > MAX_CHAT_PRODUCTS ||
    response.error !== null) {
    throw new ChatWidgetError('INVALID_RESPONSE', 'Chat API returned an invalid response.');
  }

  return {
    intent: response.intent,
    reply: response.reply,
    products: response.products.map(validateProduct)
  };
}

export function containsSensitiveInformation(message) {
  return /(?:^|[^\p{L}\p{N}])(?:mật khẩu|mat khau|password|tài khoản|tai khoan|account|đơn hàng|don hang|mã đơn|ma don|order|địa chỉ|dia chi|số điện thoại|so dien thoai|tôi tên|toi ten)(?=$|[^\p{L}\p{N}])/iu
    .test(message) ||
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(message) ||
    /(?<!\d)(?:\+?84|0)(?:[\s().-]*\d){8,10}(?!\d)/.test(message) ||
    /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/.test(message);
}

export function safeImageUrl(value, baseUrl = globalThis.location?.href || 'http://localhost/') {
  if (typeof value !== 'string' || !value.trim() || value.includes('\\')) return '';
  if (value.startsWith('/') && !value.startsWith('//')) return value;

  try {
    const url = new URL(value, baseUrl);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    if (url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password) {
      return url.href;
    }
  } catch {
    return '';
  }
  return '';
}

export async function postChatMessage(message, fetchImpl = globalThis.fetch) {
  let response;
  try {
    response = await fetchImpl('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message })
    });
  } catch {
    throw new ChatWidgetError('NETWORK_ERROR', 'Could not reach the Chat API.');
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new ChatWidgetError('INVALID_RESPONSE', 'Chat API returned an invalid response.', response.status);
  }

  if (!response.ok) {
    const code = isPlainObject(body) && isPlainObject(body.error) &&
      typeof body.error.code === 'string'
      ? body.error.code
      : 'API_ERROR';
    throw new ChatWidgetError(code, 'Chat API request failed.', response.status);
  }
  return body;
}

function friendlyError(error) {
  if (error.code === 'NETWORK_ERROR') {
    return 'Không kết nối được dịch vụ tư vấn. Hãy kiểm tra kết nối mạng hoặc thử lại.';
  }
  if (error.code === 'CHAT_DISABLED' || error.status === 404) {
    return 'Dịch vụ chatbot hiện đang tạm tắt.';
  }
  if (error.code === 'RATE_LIMITED' || error.code === 'CHAT_UPSTREAM_QUOTA' || error.status === 429) {
    return 'Hệ thống đang bận. Vui lòng đợi một chút rồi thử lại.';
  }
  if (error.code === 'CHAT_UNAVAILABLE' || error.code === 'RATE_LIMIT_UNAVAILABLE' || error.status === 503) {
    return 'Dịch vụ tư vấn tạm thời không khả dụng. Vui lòng thử lại sau.';
  }
  if (error.code === 'CHAT_TIMEOUT' || error.status === 504) {
    return 'Yêu cầu mất quá nhiều thời gian. Bạn có thể thử lại.';
  }
  return 'Chưa thể xử lý yêu cầu. Vui lòng thử lại.';
}

export function createChatWidgetController({ requestChat, onChange = () => {} }) {
  if (typeof requestChat !== 'function' || typeof onChange !== 'function') {
    throw new TypeError('requestChat and onChange must be functions');
  }

  const state = {
    open: false,
    sending: false,
    userSent: false,
    messages: [{ role: 'assistant', text: INITIAL_MESSAGE }],
    lastFailedMessage: null
  };

  function snapshot() {
    return {
      open: state.open,
      sending: state.sending,
      userSent: state.userSent,
      messages: state.messages.map(message => ({
        ...message,
        products: message.products ? message.products.map(product => ({ ...product })) : undefined
      }))
    };
  }

  function publish() {
    onChange(snapshot());
  }

  function append(message) {
    state.messages.push(message);
    if (state.messages.length > 50) state.messages.splice(0, state.messages.length - 50);
  }

  async function submit(rawMessage, isRetry = false) {
    if (state.sending) return false;
    const message = typeof rawMessage === 'string' ? rawMessage.trim() : '';
    if (!isRetry && !message) return false;

    if (!isRetry) {
      append({ role: 'user', text: message });
      state.userSent = true;
      if (message.length > MAX_CHAT_MESSAGE_LENGTH) {
        append({
          role: 'error',
          text: `Tin nhắn tối đa ${MAX_CHAT_MESSAGE_LENGTH} ký tự. Vui lòng rút gọn rồi gửi lại.`
        });
        publish();
        return false;
      }
      if (containsSensitiveInformation(message)) {
        append({ role: 'error', text: SENSITIVE_MESSAGE });
        publish();
        return false;
      }
    }

    state.sending = true;
    const retryMessage = message;
    state.lastFailedMessage = null;
    publish();

    try {
      const result = validateChatResponse(await requestChat(message));
      const useDeterministicReply = result.intent === 'product_info' ||
        result.intent === 'compare_products';
      append({
        role: 'assistant',
        text: result.products.length && !useDeterministicReply ? PRODUCTS_REPLY : result.reply,
        products: result.products
      });
      return true;
    } catch (error) {
      append({
        role: 'error',
        text: friendlyError(error instanceof ChatWidgetError
          ? error
          : new ChatWidgetError('REQUEST_FAILED', 'Chat request failed.')),
        retryable: true
      });
      state.lastFailedMessage = retryMessage;
      return false;
    } finally {
      state.sending = false;
      publish();
    }
  }

  return {
    getState: snapshot,
    open() {
      if (state.open) return;
      state.open = true;
      publish();
    },
    close() {
      if (!state.open) return;
      state.open = false;
      publish();
    },
    submit,
    retryLast() {
      if (!state.lastFailedMessage || state.sending) return Promise.resolve(false);
      return submit(state.lastFailedMessage, true);
    }
  };
}

function createProductCard(documentRef, product, onOpenProduct) {
  const card = documentRef.createElement('article');
  card.className = 'chat-product-card';
  const imageUrl = safeImageUrl(product.images[0]);
  if (imageUrl) {
    const image = documentRef.createElement('img');
    image.className = 'chat-product-image';
    image.src = imageUrl;
    image.alt = product.name;
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    card.append(image);
  } else {
    const placeholder = documentRef.createElement('div');
    placeholder.className = 'chat-product-image-placeholder';
    placeholder.textContent = 'Ảnh chưa có sẵn';
    card.append(placeholder);
  }

  const details = documentRef.createElement('div');
  details.className = 'chat-product-details';
  const category = documentRef.createElement('span');
  category.className = 'chat-product-category';
  category.textContent = product.category;
  const name = documentRef.createElement('span');
  name.className = 'chat-product-name';
  name.textContent = product.name;
  const price = documentRef.createElement('span');
  price.className = 'chat-product-price';
  price.textContent = `Giá hiện tại: ${new Intl.NumberFormat('vi-VN').format(product.effectivePrice)} đ`;
  details.append(category, name, price);

  if (product.effectivePrice < product.price) {
    const originalPrice = documentRef.createElement('span');
    originalPrice.className = 'chat-product-price-original';
    originalPrice.textContent = `Giá gốc: ${new Intl.NumberFormat('vi-VN').format(product.price)} đ`;
    details.append(originalPrice);
  }
  if (product.availableSizes.length) {
    const sizes = documentRef.createElement('span');
    sizes.className = 'chat-product-sizes';
    sizes.textContent = `Size khả dụng: ${product.availableSizes.join(', ')}`;
    details.append(sizes);
  }

  const detailButton = documentRef.createElement('button');
  detailButton.className = 'chat-product-link';
  detailButton.type = 'button';
  detailButton.textContent = 'Xem chi tiết';
  detailButton.setAttribute('aria-label', `Xem chi tiết ${product.name}`);
  detailButton.addEventListener('click', () => onOpenProduct(product.id));
  details.append(detailButton);
  card.append(details);
  return card;
}

export function createChatMessageElement(documentRef, message, { onRetry, onOpenProduct } = {}) {
  const row = documentRef.createElement('article');
  row.className = `chat-message ${message.role === 'user' ? 'user' : message.role === 'error' ? 'error' : 'assistant'}`;
  const text = documentRef.createElement('p');
  text.className = 'chat-message-text';
  text.textContent = typeof message.text === 'string' ? message.text : '';
  row.append(text);

  if (Array.isArray(message.products) && message.products.length) {
    const products = documentRef.createElement('div');
    products.className = 'chat-product-list';
    for (const product of message.products) {
      products.append(createProductCard(documentRef, product, onOpenProduct));
    }
    row.append(products);
  }

  if (message.retryable && typeof onRetry === 'function') {
    const retry = documentRef.createElement('button');
    retry.className = 'chat-retry';
    retry.type = 'button';
    retry.textContent = 'Thử lại';
    retry.addEventListener('click', onRetry);
    row.append(retry);
  }
  return row;
}

function requiredElement(root, selector) {
  const element = root.querySelector(selector);
  if (!element) throw new Error(`Missing chat widget element: ${selector}`);
  return element;
}

export function mountChatWidget({
  documentRef = document,
  fetchImpl = globalThis.fetch,
  onOpenProduct = (productId, locationRef = globalThis.location) => {
    if (typeof productId !== 'string' || !productId.trim() || productId.length > 100) return;
    if (locationRef && typeof locationRef.assign === 'function') {
      locationRef.assign(buildProductDetailUrl(productId));
    } else if (locationRef && 'href' in locationRef) {
      locationRef.href = buildProductDetailUrl(productId);
    }
  }
} = {}) {
  const root = documentRef.querySelector('[data-chat-widget]');
  if (!root || root.dataset.chatMounted === 'true') return null;

  const launcher = requiredElement(root, '[data-chat-launcher]');
  const panel = requiredElement(root, '[data-chat-panel]');
  const closeButton = requiredElement(root, '[data-chat-close]');
  const messageList = requiredElement(root, '[data-chat-messages]');
  const loading = requiredElement(root, '[data-chat-loading]');
  const suggestions = requiredElement(root, '[data-chat-suggestions]');
  const form = requiredElement(root, '[data-chat-form]');
  const input = requiredElement(root, '[data-chat-input]');
  const sendButton = requiredElement(root, '[data-chat-send]');
  const suggestionButtons = [...root.querySelectorAll('[data-chat-suggestion]')];

  if (typeof fetchImpl !== 'function' || typeof onOpenProduct !== 'function') {
    throw new TypeError('Chat widget dependencies are invalid');
  }

  const controller = createChatWidgetController({
    requestChat: message => postChatMessage(message, fetchImpl),
    onChange(state) {
      root.hidden = false;
      root.classList.toggle('is-open', state.open);
      launcher.setAttribute('aria-expanded', String(state.open));
      panel.hidden = !state.open;
      loading.hidden = !state.sending;
      suggestions.hidden = state.userSent;
      input.disabled = state.sending;
      sendButton.disabled = state.sending;
      for (const button of suggestionButtons) button.disabled = state.sending;

      messageList.replaceChildren(...state.messages.map(message =>
        createChatMessageElement(documentRef, message, {
          onRetry: () => controller.retryLast(),
          onOpenProduct
        })
      ));
      messageList.scrollTop = messageList.scrollHeight;
    }
  });
  root.dataset.chatMounted = 'true';
  root.hidden = false;

  const sendCurrentMessage = () => {
    const message = input.value;
    if (!message.trim() || controller.getState().sending) return;
    input.value = '';
    void controller.submit(message);
  };

  launcher.addEventListener('click', () => {
    controller.open();
    input.focus();
  });
  closeButton.addEventListener('click', () => {
    controller.close();
    launcher.focus();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    sendCurrentMessage();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendCurrentMessage();
    } else if (event.key === 'Escape') {
      controller.close();
      launcher.focus();
    }
  });
  for (const button of suggestionButtons) {
    button.addEventListener('click', () => {
      input.value = button.getAttribute('data-chat-suggestion') || '';
      sendCurrentMessage();
    });
  }

  controller.close();
  return controller;
}
