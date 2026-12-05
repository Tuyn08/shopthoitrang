/**
 * Shared client utilities: Cart storage, Auth modal, Header menus, Lightbox, Escape HTML
 */
(function () {
  function formatVnd(amount) {
    return `${new Intl.NumberFormat('vi-VN').format(Number(amount) || 0)} đ`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function apiRequest(url, options = {}) {
    const config = {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    };
    const res = await fetch(url, config);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `Lỗi máy chủ (HTTP ${res.status})`);
    }
    return data;
  }

  // Cart (client-side only; prices & stock are always re-verified on server at checkout)
  function getCart() {
    try {
      const parsed = JSON.parse(localStorage.getItem('cart'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveCart(items) {
    try {
      localStorage.setItem('cart', JSON.stringify(items));
    } catch {}
    updateCartBadge();
  }

  function updateCartBadge() {
    const badge = document.getElementById('cart-badge-count');
    if (!badge) return;
    const total = getCart().reduce((sum, item) => sum + (item.qty || 0), 0);
    badge.innerText = total;
  }

  function addToCart(product, size, qty) {
    const cart = getCart();
    const idx = cart.findIndex((item) => item.product.id === product.id && item.size === size);
    if (idx > -1) {
      cart[idx].qty += qty;
      cart[idx].product = product;
    } else {
      cart.push({ product, size, qty });
    }
    saveCart(cart);
    if (confirm('Đã thêm sản phẩm vào giỏ hàng thành công! Bạn có muốn mở giỏ hàng ngay không?')) {
      window.location.href = '/cart';
    }
  }

  function openAuthModal(tab = 'login') {
    const modal = document.getElementById('modal-auth');
    if (!modal) return;
    switchAuthTab(tab);
    modal.classList.add('show');
  }

  function closeAuthModal() {
    const modal = document.getElementById('modal-auth');
    if (modal) modal.classList.remove('show');
  }

  function switchAuthTab(tab) {
    const btnLogin = document.getElementById('btn-tab-login');
    const btnSignup = document.getElementById('btn-tab-signup');
    const wrapLogin = document.getElementById('modal-login-form-wrap');
    const wrapSignup = document.getElementById('modal-signup-form-wrap');
    const wrapForgot = document.getElementById('modal-forgot-form-wrap');
    if (!wrapLogin) return;

    btnLogin.classList.toggle('active', tab === 'login');
    btnSignup.classList.toggle('active', tab === 'signup');
    wrapLogin.classList.toggle('active', tab === 'login');
    wrapSignup.classList.toggle('active', tab === 'signup');
    wrapForgot.classList.toggle('active', tab === 'forgot');
  }

  function openSizeChartModal() {
    const modal = document.getElementById('modal-size-chart');
    if (modal) modal.classList.add('show');
  }

  function openLightbox(src) {
    const modal = document.getElementById('modal-lightbox');
    const img = document.getElementById('lightbox-img');
    if (!modal || !img || !src) return;
    img.src = src;
    modal.classList.add('show');
  }

  function bindEvents() {
    updateCartBadge();

    // Mobile nav toggle
    const hamburger = document.getElementById('hamburger-btn');
    const mobileNav = document.getElementById('nav-mobile-container');
    if (hamburger && mobileNav) {
      hamburger.addEventListener('click', () => mobileNav.classList.toggle('show'));
    }

    // User dropdown
    const userBtn = document.getElementById('user-menu-btn');
    const userMenu = document.getElementById('user-dropdown-menu');
    if (userBtn && userMenu) {
      userBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        userMenu.classList.toggle('show');
      });
      userMenu.addEventListener('click', (e) => e.stopPropagation());
      window.addEventListener('click', () => userMenu.classList.remove('show'));
    }

    // Open / close Auth modal
    const btnOpenLogin = document.getElementById('btn-open-login');
    if (btnOpenLogin) {
      btnOpenLogin.addEventListener('click', (e) => {
        e.preventDefault();
        openAuthModal('login');
      });
    }
    const btnCloseAuth = document.getElementById('btn-close-auth');
    if (btnCloseAuth) btnCloseAuth.addEventListener('click', closeAuthModal);

    const btnTabLogin = document.getElementById('btn-tab-login');
    const btnTabSignup = document.getElementById('btn-tab-signup');
    const btnForgot = document.getElementById('btn-open-forgot-pass');
    const btnBackLogin = document.getElementById('btn-back-to-login');
    if (btnTabLogin) btnTabLogin.addEventListener('click', () => switchAuthTab('login'));
    if (btnTabSignup) btnTabSignup.addEventListener('click', () => switchAuthTab('signup'));
    if (btnForgot) {
      btnForgot.addEventListener('click', (e) => {
        e.preventDefault();
        switchAuthTab('forgot');
      });
    }
    if (btnBackLogin) {
      btnBackLogin.addEventListener('click', (e) => {
        e.preventDefault();
        switchAuthTab('login');
      });
    }

    // Login form
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const email = document.getElementById('login-email').value.trim();
          const password = document.getElementById('login-password').value;
          const res = await apiRequest('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          });
          closeAuthModal();
          alert(`Đăng nhập thành công! Xin chào ${res.user.name}.`);
          window.location.href = res.user.role === 'admin' ? '/admin' : window.location.pathname;
        } catch (err) {
          alert(err.message);
        }
      });
    }

    // Signup form
    const signupForm = document.getElementById('signup-form');
    if (signupForm) {
      signupForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('signup-name').value.trim();
        const email = document.getElementById('signup-email').value.trim();
        const phone = document.getElementById('signup-phone').value.trim();
        const password = document.getElementById('signup-password').value;
        const confirmPass = document.getElementById('signup-confirm-password').value;

        if (password !== confirmPass) {
          alert('Mật khẩu xác nhận không khớp!');
          return;
        }

        try {
          await apiRequest('/api/auth/register', {
            method: 'POST',
            body: JSON.stringify({ name, email, phone, password }),
          });
          closeAuthModal();
          alert(`Đăng ký thành viên thành công! Xin chào ${name}.`);
          window.location.href = '/profile';
        } catch (err) {
          alert(err.message);
        }
      });
    }

    // Forgot password form
    const forgotForm = document.getElementById('forgot-password-form');
    if (forgotForm) {
      forgotForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('forgot-email').value.trim();
        const phone = document.getElementById('forgot-phone').value.trim();
        const newPassword = document.getElementById('forgot-new-password').value;
        const confirmPass = document.getElementById('forgot-confirm-password').value;

        if (newPassword !== confirmPass) {
          alert('Xác nhận mật khẩu mới không khớp!');
          return;
        }

        try {
          const res = await apiRequest('/api/auth/forgot-password', {
            method: 'POST',
            body: JSON.stringify({ email, phone, newPassword }),
          });
          alert(res.message);
          forgotForm.reset();
          document.getElementById('login-email').value = email;
          switchAuthTab('login');
        } catch (err) {
          alert(err.message);
        }
      });
    }

    // Logout
    const btnLogout = document.getElementById('btn-logout');
    if (btnLogout) {
      btnLogout.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          await apiRequest('/api/auth/logout', { method: 'POST' });
        } catch {}
        window.location.href = '/';
      });
    }

    // Footer policies & Size Chart
    const btnSizeChart = document.getElementById('footer-btn-size-chart');
    if (btnSizeChart) {
      btnSizeChart.addEventListener('click', (e) => {
        e.preventDefault();
        openSizeChartModal();
      });
    }
    const btnCloseSizeChart = document.getElementById('btn-close-size-chart');
    if (btnCloseSizeChart) {
      btnCloseSizeChart.addEventListener('click', () => {
        document.getElementById('modal-size-chart').classList.remove('show');
      });
    }
    const btnExchange = document.getElementById('footer-btn-exchange-policy');
    if (btnExchange) {
      btnExchange.addEventListener('click', (e) => {
        e.preventDefault();
        alert(
          'QUY ĐỊNH ĐỔI TRẢ SẢN PHẨM:\n\n' +
            '1. Đổi size hoặc đổi mẫu trong vòng 7 ngày kể từ khi nhận hàng.\n' +
            '2. Sản phẩm phải nguyên nhãn mác, chưa qua sử dụng, chưa giặt ủi.\n' +
            '3. Vui lòng giữ mã đơn hàng hoặc SĐT đặt hàng để shop tra cứu.\n' +
            '4. Shop miễn phí ship đổi trả nếu lỗi từ phía nhà sản xuất.'
        );
      });
    }
    const btnShipping = document.getElementById('footer-btn-shipping-info');
    if (btnShipping) {
      btnShipping.addEventListener('click', (e) => {
        e.preventDefault();
        alert(
          'CHÍNH SÁCH VẬN CHUYỂN:\n\n' +
            '• Đơn từ 500.000đ: MIỄN PHÍ giao hàng tiêu chuẩn.\n' +
            '• Đơn dưới 500.000đ: Đồng giá 25.000đ.\n' +
            '• Giao hàng hỏa tốc trong ngày: 30.000đ.'
        );
      });
    }

    // Lightbox close
    const btnCloseLightbox = document.getElementById('btn-close-lightbox');
    if (btnCloseLightbox) {
      btnCloseLightbox.addEventListener('click', () => {
        document.getElementById('modal-lightbox').classList.remove('show');
      });
    }

    // Backdrop click closes modal
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('show');
      });
    });

    // Auto-open login modal if redirected with ?login=1
    if (new URLSearchParams(window.location.search).get('login') === '1') {
      openAuthModal('login');
    }
  }

  window.DVT = {
    formatVnd,
    escapeHtml,
    apiRequest,
    getCart,
    saveCart,
    addToCart,
    updateCartBadge,
    openAuthModal,
    openSizeChartModal,
    openLightbox,
  };

  document.addEventListener('DOMContentLoaded', bindEvents);
})();
