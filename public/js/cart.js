/**
 * Cart & 3-Step Checkout flow (server-validated voucher & transactional order creation)
 */
(function () {
  const PROVINCES = [
    'TP. Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng', 'Hải Phòng', 'Cần Thơ',
    'An Giang', 'Bà Rịa - Vũng Tàu', 'Bắc Giang', 'Bắc Kạn', 'Bạc Liêu', 'Bắc Ninh',
    'Bến Tre', 'Bình Định', 'Bình Dương', 'Bình Phước', 'Bình Thuận', 'Cà Mau', 'Cao Bằng',
    'Đắk Lắk', 'Đắk Nông', 'Điện Biên', 'Đồng Nai', 'Đồng Tháp', 'Gia Lai', 'Hà Giang',
    'Hà Nam', 'Hà Tĩnh', 'Hải Dương', 'Hậu Giang', 'Hòa Bình', 'Hưng Yên', 'Khánh Hòa',
    'Kiên Giang', 'Kon Tum', 'Lai Châu', 'Lâm Đồng', 'Lạng Sơn', 'Lào Cai', 'Long An',
    'Nam Định', 'Nghệ An', 'Ninh Bình', 'Ninh Thuận', 'Phú Thọ', 'Phú Yên', 'Quảng Bình',
    'Quảng Nam', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị', 'Sóc Trăng', 'Sơn La', 'Tây Ninh',
    'Thái Bình', 'Thái Nguyên', 'Thanh Hóa', 'Thừa Thiên Huế', 'Tiền Giang', 'Trà Vinh',
    'Tuyên Quang', 'Vĩnh Long', 'Vĩnh Phúc', 'Yên Bái'
  ];

  const checkout = {
    step: 1,
    shippingType: 'standard',
    shippingCost: 0,
    appliedVoucher: null,
    discountValue: 0,
    tempOrderCode: '',
  };

  function getSubtotal(cart) {
    return cart.reduce((sum, item) => sum + (item.product.price || 0) * (item.qty || 1), 0);
  }

  function renderSummary() {
    const cart = window.DVT.getCart();
    const mini = document.getElementById('checkout-summary-items-mini');
    mini.innerHTML = cart
      .map((item) => {
        const img = (item.product.images && item.product.images[0]) || '/banner.jpg';
        return `
          <div class="summary-item-mini">
            <img src="${window.DVT.escapeHtml(img)}" alt="${window.DVT.escapeHtml(item.product.name)}">
            <div>
              <div class="summary-item-mini-name">${window.DVT.escapeHtml(item.product.name)}</div>
              <div class="summary-item-mini-meta">Size: ${window.DVT.escapeHtml(item.size)} &times; ${item.qty}</div>
            </div>
            <span class="summary-item-mini-price">${window.DVT.formatVnd(item.product.price * item.qty)}</span>
          </div>
        `;
      })
      .join('');

    const subtotal = getSubtotal(cart);
    const stdCost = 0;
    checkout.shippingCost = checkout.shippingType === 'express' ? 30000 : stdCost;

    const stdLabel = document.getElementById('label-standard-ship');
    if (stdLabel) stdLabel.innerText = stdCost === 0 ? 'MIỄN PHÍ' : window.DVT.formatVnd(stdCost);

    if (checkout.appliedVoucher) {
      checkout.discountValue = Math.round(subtotal * (checkout.appliedVoucher.discount / 100));
    } else {
      checkout.discountValue = 0;
    }

    const total = Math.max(0, subtotal + checkout.shippingCost - checkout.discountValue);

    document.getElementById('summary-subtotal').innerText = window.DVT.formatVnd(subtotal);
    document.getElementById('summary-shipping').innerText =
      checkout.shippingCost === 0 ? 'MIỄN PHÍ' : window.DVT.formatVnd(checkout.shippingCost);

    const discountRow = document.getElementById('summary-discount-row');
    if (checkout.appliedVoucher) {
      discountRow.style.display = 'flex';
      document.getElementById('summary-discount-code').innerText = checkout.appliedVoucher.code;
      document.getElementById('summary-discount-value').innerText = '-' + window.DVT.formatVnd(checkout.discountValue);
    } else {
      discountRow.style.display = 'none';
    }

    document.getElementById('summary-total').innerText = window.DVT.formatVnd(total);
  }

  function renderCart() {
    const cart = window.DVT.getCart();
    const step = checkout.step;

    document.getElementById('checkout-step-1-content').style.display = step === 1 ? 'block' : 'none';
    document.getElementById('checkout-step-2-content').style.display = step === 2 ? 'block' : 'none';
    document.getElementById('checkout-step-3-content').style.display = step === 3 ? 'block' : 'none';

    for (let i = 1; i <= 3; i++) {
      const ind = document.getElementById(`step-indicator-${i}`);
      ind.className = i < step ? 'step-indicator completed' : i === step ? 'step-indicator active' : 'step-indicator';
    }
    document.getElementById('step-separator-1').classList.toggle('completed', step >= 2);
    document.getElementById('step-separator-2').classList.toggle('completed', step >= 3);

    const listEl = document.getElementById('checkout-cart-items-list');
    const nextBtn = document.getElementById('btn-go-to-step-2');

    if (cart.length === 0) {
      listEl.innerHTML = `<div style="text-align:center; padding: 40px 0; color:var(--dark-light);"><p>Giỏ hàng của bạn đang trống.</p></div>`;
      nextBtn.disabled = true;
    } else {
      nextBtn.disabled = false;
      listEl.innerHTML = cart
        .map((item, idx) => {
          const img = (item.product.images && item.product.images[0]) || '/banner.jpg';
          return `
            <div class="cart-item">
              <img src="${window.DVT.escapeHtml(img)}" class="cart-item-img" alt="${window.DVT.escapeHtml(item.product.name)}">
              <div class="cart-item-details">
                <h5 class="cart-item-name">${window.DVT.escapeHtml(item.product.name)}</h5>
                <span class="cart-item-size">Size: ${window.DVT.escapeHtml(item.size)}</span>
                <div class="cart-item-prices">
                  <span class="cart-item-price">${window.DVT.formatVnd(item.product.price)}</span>
                </div>
              </div>
              <div class="cart-item-actions">
                <div class="qty-selector" style="height: 36px;">
                  <button class="qty-btn cart-qty-minus" data-idx="${idx}" type="button">-</button>
                  <input type="text" class="qty-input" value="${item.qty}" readonly style="width: 30px;">
                  <button class="qty-btn cart-qty-plus" data-idx="${idx}" type="button">+</button>
                </div>
                <button class="cart-item-remove" data-idx="${idx}" type="button">Xóa</button>
              </div>
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('.cart-qty-minus').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-idx'), 10);
          if (cart[idx].qty > 1) {
            cart[idx].qty -= 1;
            window.DVT.saveCart(cart);
            renderCart();
          }
        });
      });

      listEl.querySelectorAll('.cart-qty-plus').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-idx'), 10);
          cart[idx].qty += 1;
          window.DVT.saveCart(cart);
          renderCart();
        });
      });

      listEl.querySelectorAll('.cart-item-remove').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.getAttribute('data-idx'), 10);
          cart.splice(idx, 1);
          window.DVT.saveCart(cart);
          renderCart();
        });
      });
    }

    renderSummary();
  }

  function submitSePayForm(checkoutUrl, fields) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = checkoutUrl;
    form.style.display = 'none';
    for (const [key, val] of Object.entries(fields || {})) {
      if (val === undefined || val === null) continue;
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = key;
      input.value = String(val);
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const citySelect = document.getElementById('checkout-city');
    if (citySelect) {
      citySelect.innerHTML =
        '<option value="">-- Chọn Tỉnh / Thành phố --</option>' +
        PROVINCES.map((c) => `<option value="${c}">${c}</option>`).join('');
    }

    document.getElementById('checkout-login-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      window.DVT.openAuthModal('login');
    });

    document.getElementById('btn-go-to-step-2')?.addEventListener('click', () => {
      checkout.step = 2;
      renderCart();
    });

    document.getElementById('btn-back-to-step-1')?.addEventListener('click', () => {
      checkout.step = 1;
      renderCart();
    });

    document.querySelectorAll('.shipping-option-card').forEach((card) => {
      card.addEventListener('click', () => {
        document.querySelectorAll('.shipping-option-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        checkout.shippingType = card.getAttribute('data-ship-type');
        renderSummary();
      });
    });

    document.getElementById('shipping-info-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      checkout.tempOrderCode = `DVT${Math.floor(100000 + Math.random() * 900000)}`;
      checkout.step = 3;
      renderCart();
    });

    document.getElementById('btn-back-to-step-2')?.addEventListener('click', () => {
      checkout.step = 2;
      renderCart();
    });

    document.querySelectorAll('.payment-method-card').forEach((card) => {
      card.addEventListener('click', () => {
        document.querySelectorAll('.payment-method-card').forEach((c) => c.classList.remove('active'));
        card.classList.add('active');
        const radio = card.querySelector('input[type="radio"]');
        if (radio) radio.checked = true;
      });
    });

    // Server-side voucher validation
    document.getElementById('btn-apply-coupon')?.addEventListener('click', async () => {
      const code = document.getElementById('checkout-coupon-input').value.trim().toUpperCase();
      const msgBox = document.getElementById('checkout-coupon-message');
      const subtotal = getSubtotal(window.DVT.getCart());

      try {
        const res = await window.DVT.apiRequest('/api/vouchers/validate', {
          method: 'POST',
          body: JSON.stringify({ code, subtotal }),
        });
        checkout.appliedVoucher = res.voucher;
        msgBox.style.color = 'var(--success)';
        msgBox.innerText = res.message;
      } catch (err) {
        checkout.appliedVoucher = null;
        msgBox.style.color = 'var(--error)';
        msgBox.innerText = err.message;
      }
      renderSummary();
    });

    // Confirm Order -> POST /api/orders
    document.getElementById('btn-submit-order')?.addEventListener('click', async () => {
      const cart = window.DVT.getCart();
      if (cart.length === 0) {
        alert('Giỏ hàng của bạn đang trống!');
        return;
      }

      const activePaymentCard = document.querySelector('.payment-method-card.active');
      const paymentMethod = activePaymentCard ? activePaymentCard.getAttribute('data-pay-method') : 'COD';

      const payload = {
        email: document.getElementById('checkout-email').value.trim(),
        firstName: document.getElementById('checkout-firstname').value.trim(),
        lastName: document.getElementById('checkout-lastname').value.trim(),
        phone: document.getElementById('checkout-phone').value.trim(),
        city: document.getElementById('checkout-city').value,
        address: document.getElementById('checkout-address').value.trim(),
        shippingType: checkout.shippingType,
        paymentMethod,
        couponCode: checkout.appliedVoucher ? checkout.appliedVoucher.code : null,
        preferredCode: checkout.tempOrderCode,
        items: cart.map((i) => ({ productId: i.product.id, size: i.size, qty: i.qty })),
      };

      const btn = document.getElementById('btn-submit-order');
      btn.disabled = true;
      btn.innerText = 'Đang xử lý...';

      try {
        const res = await window.DVT.apiRequest('/api/orders', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const order = res.order;

        window.DVT.saveCart([]);

        if (order.paymentMethod === 'SEPAY') {
          try {
            const sepayRes = await window.DVT.apiRequest('/api/payments/sepay/create', {
              method: 'POST',
              body: JSON.stringify({ orderCode: order.code, paymentMethod: 'BANK_TRANSFER' }),
            });
            if (sepayRes.checkoutUrl && sepayRes.fields) {
              submitSePayForm(sepayRes.checkoutUrl, sepayRes.fields);
              return;
            }
          } catch {}
          window.location.href = `/payment/${encodeURIComponent(order.code)}`;
          return;
        }

        document.getElementById('success-order-code').innerText = `#${order.code}`;
        const trackLink = document.getElementById('btn-success-track-order');
        if (trackLink) {
          trackLink.href = `/track-order?code=${encodeURIComponent(order.code)}&contact=${encodeURIComponent(order.phone)}`;
        }

        const payText =
          order.paymentMethod === 'SEPAY'
            ? 'Cổng thanh toán SePay (VietQR)'
            : 'Thanh toán khi nhận hàng (COD)';
        document.getElementById('success-order-details').innerHTML = `
          <div style="margin-top: 15px; text-align: left; background-color: var(--light); padding: 18px; border-radius: var(--radius-md); border: 1px dashed var(--border);">
            <h5 style="font-family: var(--font-title); font-size: 1.1rem; margin-bottom: 12px; color: var(--dark); border-bottom: 1px solid var(--border); padding-bottom: 8px;">Thông Tin Nhận Hàng & Thanh Toán:</h5>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Người nhận:</strong> ${window.DVT.escapeHtml(order.customer)}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Số điện thoại:</strong> ${window.DVT.escapeHtml(order.phone)}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Email:</strong> ${window.DVT.escapeHtml(order.email)}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Địa chỉ:</strong> ${window.DVT.escapeHtml(order.address)}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Thanh toán:</strong> ${payText}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Tạm tính:</strong> ${window.DVT.formatVnd(order.subtotal)}</p>
            <p style="margin-bottom: 6px; font-size: 0.9rem;"><strong>Phí vận chuyển:</strong> ${order.shippingCost === 0 ? 'Miễn phí' : window.DVT.formatVnd(order.shippingCost)}</p>
            <p style="margin-bottom: 8px; font-size: 0.9rem; color: var(--error);"><strong>Giảm giá:</strong> -${window.DVT.formatVnd(order.discount)}</p>
            <p style="margin-bottom: 0; font-size: 1rem; border-top: 1px dashed var(--border); padding-top: 8px;"><strong>Tổng thanh toán:</strong> <strong style="color: var(--primary-hover); font-size: 1.15rem;">${window.DVT.formatVnd(order.total)}</strong></p>
          </div>
        `;

        document.getElementById('checkout-main-content').style.display = 'none';
        document.getElementById('checkout-success-view').style.display = 'block';
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        alert(err.message);
      } finally {
        btn.disabled = false;
        btn.innerText = 'Xác Nhận Đặt Hàng';
      }
    });

    renderCart();
  });
})();
