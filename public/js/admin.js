/**
 * Admin Dashboard controller — uses authenticated /api/admin/* REST endpoints
 */
(function () {
  let revenueChart = null;
  let cachedStatsOrders = [];
  const prodState = { search: '', category: 'ALL', sale: 'ALL', page: 1 };
  const orderState = { page: 1 };
  let cachedPosts = [];

  function renderPagination(container, currentPage, totalPages, totalItems, onPageChange) {
    if (!container) return;
    if (totalPages <= 1) {
      container.innerHTML = '';
      return;
    }

    let btns = `<button class="pagination-btn btn-prev" ${currentPage === 1 ? 'disabled' : ''} type="button">&laquo; Trước</button>`;
    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || (i >= currentPage - 1 && i <= currentPage + 1)) {
        btns += `<button class="pagination-btn ${i === currentPage ? 'active' : ''}" data-page="${i}" type="button">${i}</button>`;
      } else if (i === currentPage - 2 || i === currentPage + 2) {
        btns += `<span style="padding: 0 4px; color: var(--dark-light);">...</span>`;
      }
    }
    btns += `<button class="pagination-btn btn-next" ${currentPage === totalPages ? 'disabled' : ''} type="button">Sau &raquo;</button>`;

    container.innerHTML = `
      <span class="pagination-info">Trang <strong>${currentPage}</strong> / ${totalPages} (${totalItems} mục)</span>
      <div class="pagination-controls">${btns}</div>
    `;

    container.querySelector('.btn-prev')?.addEventListener('click', () => currentPage > 1 && onPageChange(currentPage - 1));
    container.querySelector('.btn-next')?.addEventListener('click', () => currentPage < totalPages && onPageChange(currentPage + 1));
    container.querySelectorAll('[data-page]').forEach((b) => {
      b.addEventListener('click', () => {
        const p = parseInt(b.getAttribute('data-page'), 10);
        if (p !== currentPage) onPageChange(p);
      });
    });
  }

  // 1. STATS
  async function loadStats() {
    try {
      const res = await window.DVT.apiRequest('/api/admin/stats');
      document.getElementById('stat-total-revenue').innerText = window.DVT.formatVnd(res.revenue);
      document.getElementById('stat-total-orders').innerText = res.totalOrders;
      document.getElementById('stat-total-products').innerText = res.totalProducts;
      document.getElementById('stat-total-customers').innerText = res.totalCustomers;

      const bestEl = document.getElementById('admin-bestseller-list');
      bestEl.innerHTML = (res.bestSellers || [])
        .map(
          (p) => `
          <tr>
            <td><img class="table-img" src="${window.DVT.escapeHtml((p.images && p.images[0]) || '/banner.jpg')}" alt=""></td>
            <td><strong>${window.DVT.escapeHtml(p.name)}</strong></td>
            <td>${window.DVT.formatVnd(p.effectivePrice)}</td>
            <td><span class="badge badge-success">${p.sales || 0} Đã bán</span></td>
          </tr>
        `
        )
        .join('');

      cachedStatsOrders = res.orders || [];
      renderChart();
    } catch (err) {
      alert(err.message);
    }
  }

  function renderChart() {
    const canvas = document.getElementById('admin-revenue-chart');
    if (!canvas || typeof Chart === 'undefined') return;

    const filter = document.getElementById('admin-chart-filter').value;
    let labels = [];
    let dataPoints = [];

    if (filter === '7days') {
      const dates = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        dates.push(d.toISOString().split('T')[0]);
      }
      labels = dates.map((d) => `${d.split('-')[2]}/${d.split('-')[1]}`);
      dataPoints = dates.map((dt) => cachedStatsOrders.filter((o) => o.date === dt).reduce((s, o) => s + o.total, 0));
    } else if (filter === 'month') {
      const yr = new Date().getFullYear().toString();
      labels = Array.from({ length: 12 }, (_, i) => `T${i + 1}`);
      dataPoints = Array.from({ length: 12 }, (_, i) => {
        const prefix = `${yr}-${String(i + 1).padStart(2, '0')}`;
        return cachedStatsOrders.filter((o) => o.date && o.date.startsWith(prefix)).reduce((s, o) => s + o.total, 0);
      });
    } else {
      const years = new Set(cachedStatsOrders.map((o) => (o.date || '').split('-')[0]).filter(Boolean));
      if (years.size === 0) years.add(String(new Date().getFullYear()));
      labels = Array.from(years).sort();
      dataPoints = labels.map((y) => cachedStatsOrders.filter((o) => o.date && o.date.startsWith(y)).reduce((s, o) => s + o.total, 0));
    }

    if (revenueChart) revenueChart.destroy();
    revenueChart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Doanh thu',
            data: dataPoints,
            backgroundColor: 'rgba(141, 164, 126, 0.85)',
            borderColor: 'rgb(115, 138, 101)',
            borderWidth: 1.5,
            borderRadius: 4,
            barPercentage: 0.6,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `Doanh thu: ${window.DVT.formatVnd(ctx.raw)}`,
            },
          },
        },
        scales: {
          y: {
            beginAtZero: true,
            ticks: { callback: (v) => window.DVT.formatVnd(v) },
          },
        },
      },
    });
  }

  // 2. PRODUCTS
  async function loadProducts() {
    const qs = new URLSearchParams({
      search: prodState.search,
      category: prodState.category,
      sale: prodState.sale,
      page: prodState.page,
      limit: 8,
    });
    const res = await window.DVT.apiRequest(`/api/admin/products?${qs.toString()}`);
    const tbody = document.getElementById('admin-products-list');

    if (!res.products || res.products.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:30px; color:var(--dark-light);">Không có sản phẩm nào phù hợp.</td></tr>`;
    } else {
      tbody.innerHTML = res.products
        .map((p) => {
          const priceCol = p.isSale
            ? `<div><strong style="color:var(--error);">${window.DVT.formatVnd(p.salePrice)}</strong><small style="text-decoration:line-through; color:var(--dark-light); display:block;">${window.DVT.formatVnd(p.price)}</small></div>`
            : `<strong>${window.DVT.formatVnd(p.price)}</strong>`;
          const saleTag = p.isSale ? `<span class="badge badge-error" style="font-size:0.7rem; margin-left:6px;">SALE</span>` : '';
          const stockStr = Object.entries(p.stock || {})
            .map(([s, q]) => `${s}: <strong>${q}</strong>`)
            .join(' | ');
          return `
            <tr class="admin-prod-row" data-id="${window.DVT.escapeHtml(p.id)}" style="cursor:pointer;">
              <td><img class="table-img" src="${window.DVT.escapeHtml((p.images && p.images[0]) || '/banner.jpg')}" alt=""></td>
              <td><strong>${window.DVT.escapeHtml(p.name)}</strong> ${saleTag}</td>
              <td><span class="category-pill" style="font-size:0.75rem; padding:4px 8px;">${window.DVT.escapeHtml(p.category)}</span></td>
              <td>${priceCol}</td>
              <td><button class="btn btn-outline btn-sm" type="button">${stockStr} (Sửa)</button></td>
            </tr>
          `;
        })
        .join('');

      tbody.querySelectorAll('.admin-prod-row').forEach((row) => {
        row.addEventListener('click', () => openProductModal(row.getAttribute('data-id')));
      });
    }

    renderPagination(
      document.getElementById('admin-prod-pagination-container'),
      res.page,
      res.totalPages,
      res.total,
      (p) => {
        prodState.page = p;
        loadProducts();
      }
    );
  }

  async function openProductModal(pid = null) {
    const modal = document.getElementById('modal-admin-product');
    const form = document.getElementById('admin-product-form');
    const title = document.getElementById('admin-product-modal-title');
    const deleteBtn = document.getElementById('btn-admin-delete-prod');
    form.reset();

    if (pid) {
      const { product: prod } = await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`);
      title.innerText = 'Chỉnh sửa sản phẩm & Tồn kho';
      document.getElementById('admin-prod-id').value = prod.id;
      document.getElementById('admin-prod-name').value = prod.name;
      document.getElementById('admin-prod-price').value = prod.price;
      document.getElementById('admin-prod-sku').value = prod.sku;
      document.getElementById('admin-prod-category').value = prod.category;
      document.getElementById('admin-prod-desc').value = prod.desc;
      document.getElementById('admin-prod-is-sale').checked = prod.isSale;
      document.getElementById('admin-prod-sale-price').value = prod.salePrice || '';
      document.getElementById('wrap-admin-prod-sale-price').style.display = prod.isSale ? 'block' : 'none';
      document.getElementById('admin-prod-stock-s').value = prod.stock?.S ?? 0;
      document.getElementById('admin-prod-stock-m').value = prod.stock?.M ?? 0;
      document.getElementById('admin-prod-stock-l').value = prod.stock?.L ?? 0;

      for (let i = 1; i <= 5; i++) {
        const url = (prod.images && prod.images[i - 1]) || '';
        document.getElementById(`admin-prod-img-${i}`).value = url;
        const preview = document.getElementById(`admin-prod-preview-${i}`);
        const icon = document.getElementById(`admin-prod-upload-icon-${i}`);
        preview.src = url;
        preview.style.display = url ? 'block' : 'none';
        icon.style.display = url ? 'none' : 'block';
      }

      deleteBtn.style.display = 'block';
      deleteBtn.onclick = async () => {
        if (!confirm('Bạn có chắc chắn muốn xóa sản phẩm này?')) return;
        await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`, { method: 'DELETE' });
        modal.classList.remove('show');
        loadProducts();
      };
      document.getElementById('btn-admin-submit-prod').innerText = 'Lưu Thay Đổi';
    } else {
      title.innerText = 'Thêm sản phẩm mới';
      document.getElementById('admin-prod-id').value = '';
      document.getElementById('admin-prod-sku').value = `SP${Math.floor(1000 + Math.random() * 9000)}`;
      document.getElementById('admin-prod-stock-s').value = 10;
      document.getElementById('admin-prod-stock-m').value = 10;
      document.getElementById('admin-prod-stock-l').value = 10;
      document.getElementById('wrap-admin-prod-sale-price').style.display = 'none';
      for (let i = 1; i <= 5; i++) {
        document.getElementById(`admin-prod-img-${i}`).value = '';
        document.getElementById(`admin-prod-preview-${i}`).style.display = 'none';
        document.getElementById(`admin-prod-upload-icon-${i}`).style.display = 'block';
      }
      deleteBtn.style.display = 'none';
      document.getElementById('btn-admin-submit-prod').innerText = 'Thêm sản phẩm';
    }

    modal.classList.add('show');
  }

  // 3. ORDERS
  async function loadOrders() {
    const res = await window.DVT.apiRequest(`/api/admin/orders?page=${orderState.page}&limit=8`);
    const tbody = document.getElementById('admin-orders-list');

    if (!res.orders || res.orders.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:30px; color:var(--dark-light);">Chưa có đơn hàng nào.</td></tr>`;
    } else {
      const statuses = ['Đang xử lý', 'Đang giao hàng', 'Đã hoàn thành', 'Đã hủy'];
      tbody.innerHTML = res.orders
        .map((o) => {
          const prodList = (o.products || [])
            .map((p) => `&bull; ${window.DVT.escapeHtml(p.name)} (Size ${window.DVT.escapeHtml(p.size)} &times;${p.qty})`)
            .join('<br>');
          const opts = statuses
            .map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`)
            .join('');
          return `
            <tr>
              <td><strong>#${window.DVT.escapeHtml(o.code)}</strong></td>
              <td>
                <div style="font-weight:600;">${window.DVT.escapeHtml(o.customer)}</div>
                <div style="font-size:0.75rem; color:var(--dark-light);">${window.DVT.escapeHtml(o.phone)}</div>
                <div style="font-size:0.75rem; color:var(--dark-light);">${window.DVT.escapeHtml(o.email)}</div>
                <div style="font-size:0.75rem; color:var(--dark-light);">${window.DVT.escapeHtml(o.address)}</div>
              </td>
              <td>${window.DVT.escapeHtml(o.date)}</td>
              <td>
                <div style="max-height:80px; overflow-y:auto; font-size:0.8rem; margin-bottom:6px;">${prodList}</div>
                <strong>${window.DVT.formatVnd(o.total)}</strong>
                <small style="display:block; color:var(--accent-hover);">PTTT: ${window.DVT.escapeHtml(o.paymentMethod)}</small>
              </td>
              <td><select class="form-control form-control-sm select-order-status" data-code="${window.DVT.escapeHtml(o.code)}">${opts}</select></td>
              <td><button class="btn btn-outline btn-sm btn-delete-order" data-code="${window.DVT.escapeHtml(o.code)}" type="button">Xóa Đơn</button></td>
            </tr>
          `;
        })
        .join('');

      tbody.querySelectorAll('.select-order-status').forEach((sel) => {
        sel.addEventListener('change', async () => {
          const code = sel.getAttribute('data-code');
          try {
            const r = await window.DVT.apiRequest(`/api/admin/orders/${encodeURIComponent(code)}/status`, {
              method: 'PUT',
              body: JSON.stringify({ status: sel.value }),
            });
            alert(
              r.voucherRefunded
                ? `Đã cập nhật đơn #${code} thành "${sel.value}" và hoàn lại voucher cho khách!`
                : `Đã cập nhật đơn #${code} thành "${sel.value}".`
            );
          } catch (err) {
            alert(err.message);
            loadOrders();
          }
        });
      });

      tbody.querySelectorAll('.btn-delete-order').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const code = btn.getAttribute('data-code');
          if (!confirm(`Xóa hẳn đơn hàng #${code}?`)) return;
          await window.DVT.apiRequest(`/api/admin/orders/${encodeURIComponent(code)}`, { method: 'DELETE' });
          loadOrders();
        });
      });
    }

    renderPagination(
      document.getElementById('admin-orders-pagination-container'),
      res.page,
      res.totalPages,
      res.total,
      (p) => {
        orderState.page = p;
        loadOrders();
      }
    );
  }

  // 4. CUSTOMERS & VOUCHERS
  async function loadCustomersAndVouchers() {
    const [custRes, vouchRes] = await Promise.all([
      window.DVT.apiRequest('/api/admin/customers'),
      window.DVT.apiRequest('/api/admin/vouchers'),
    ]);

    const cBody = document.getElementById('admin-customers-list');
    if (!custRes.customers.length) {
      cBody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding:20px; color:var(--dark-light);">Chưa có khách hàng nào đăng ký.</td></tr>`;
    } else {
      cBody.innerHTML = custRes.customers
        .map(
          (u) => `
          <tr>
            <td><strong>${window.DVT.escapeHtml(u.name)}</strong></td>
            <td><code>${window.DVT.escapeHtml(u.email)}</code></td>
            <td><strong>${window.DVT.escapeHtml(u.phone || 'Chưa cập nhật')}</strong></td>
            <td>${window.DVT.escapeHtml(u.date)}</td>
          </tr>
        `
        )
        .join('');
    }

    const vBody = document.getElementById('admin-vouchers-list');
    if (!vouchRes.vouchers.length) {
      vBody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:20px; color:var(--dark-light);">Chưa phát hành mã voucher nào.</td></tr>`;
    } else {
      vBody.innerHTML = vouchRes.vouchers
        .map((v) => {
          const badge = v.isExpired
            ? `<span style="background:#dc3545; color:#fff; padding:3px 8px; border-radius:4px; font-size:0.75rem; font-weight:600;">Đã hết hạn</span>`
            : `<span style="background:#28a745; color:#fff; padding:3px 8px; border-radius:4px; font-size:0.75rem; font-weight:600;">Còn hạn</span>`;
          return `
            <tr>
              <td><code><strong>${window.DVT.escapeHtml(v.code)}</strong></code></td>
              <td><strong>${v.discount}%</strong></td>
              <td>${window.DVT.escapeHtml(v.expiryDate || 'Không giới hạn')}</td>
              <td>${badge}</td>
              <td>${window.DVT.escapeHtml(v.desc)}</td>
              <td><button class="btn btn-outline btn-sm btn-delete-voucher" data-id="${window.DVT.escapeHtml(v.id)}" data-code="${window.DVT.escapeHtml(v.code)}" type="button">Xóa</button></td>
            </tr>
          `;
        })
        .join('');

      vBody.querySelectorAll('.btn-delete-voucher').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const code = btn.getAttribute('data-code');
          if (!confirm(`Xóa mã voucher ${code}?`)) return;
          await window.DVT.apiRequest(`/api/admin/vouchers/${encodeURIComponent(btn.getAttribute('data-id') || code)}`, {
            method: 'DELETE',
          });
          loadCustomersAndVouchers();
        });
      });
    }
  }

  // 5. BLOG
  async function loadPosts() {
    const res = await window.DVT.apiRequest('/api/admin/posts');
    cachedPosts = res.posts || [];
    const tbody = document.getElementById('admin-blog-list');

    if (!cachedPosts.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:30px; color:var(--dark-light);">Chưa có bài viết nào.</td></tr>`;
      return;
    }

    tbody.innerHTML = cachedPosts
      .map(
        (p) => `
        <tr class="admin-blog-row" data-id="${window.DVT.escapeHtml(p.id)}" style="cursor:pointer;">
          <td><img class="table-img" src="${window.DVT.escapeHtml(p.image)}" alt="" style="width:50px; height:50px; object-fit:cover; border-radius:4px;"></td>
          <td><strong>${window.DVT.escapeHtml(p.title)}</strong></td>
          <td><span class="category-pill" style="font-size:0.75rem; padding:4px 8px;">${window.DVT.escapeHtml(p.category)}</span></td>
          <td>${window.DVT.escapeHtml(p.author)}</td>
          <td>${window.DVT.escapeHtml(p.date)}</td>
          <td><button class="btn btn-outline btn-sm" type="button">Xem / Sửa</button></td>
        </tr>
      `
      )
      .join('');

    tbody.querySelectorAll('.admin-blog-row').forEach((row) => {
      row.addEventListener('click', () => openBlogModal(row.getAttribute('data-id')));
    });
  }

  function openBlogModal(pid = null) {
    const modal = document.getElementById('modal-admin-blog');
    const form = document.getElementById('admin-blog-form');
    const title = document.getElementById('admin-blog-modal-title');
    const deleteBtn = document.getElementById('btn-admin-delete-blog');
    form.reset();

    const preview = document.getElementById('admin-blog-preview');
    const icon = document.getElementById('admin-blog-icon');

    if (pid) {
      const post = cachedPosts.find((p) => p.id === pid);
      if (!post) return;
      title.innerText = 'Chỉnh sửa bài viết';
      document.getElementById('admin-blog-id').value = post.id;
      document.getElementById('admin-blog-title-input').value = post.title;
      document.getElementById('admin-blog-category').value = post.category;
      document.getElementById('admin-blog-author').value = post.author;
      document.getElementById('admin-blog-img-val').value = post.image;
      document.getElementById('admin-blog-excerpt').value = post.excerpt;
      document.getElementById('admin-blog-content-input').value = post.content;
      preview.src = post.image;
      preview.style.display = post.image ? 'block' : 'none';
      icon.style.display = post.image ? 'none' : 'block';
      deleteBtn.style.display = 'block';
      deleteBtn.onclick = async () => {
        if (!confirm('Xóa bài viết này?')) return;
        await window.DVT.apiRequest(`/api/admin/posts/${encodeURIComponent(pid)}`, { method: 'DELETE' });
        modal.classList.remove('show');
        loadPosts();
      };
      document.getElementById('btn-admin-submit-blog').innerText = 'Cập Nhật Bài Viết';
    } else {
      title.innerText = 'Tạo bài viết mới';
      document.getElementById('admin-blog-id').value = '';
      document.getElementById('admin-blog-img-val').value = '';
      preview.style.display = 'none';
      icon.style.display = 'block';
      deleteBtn.style.display = 'none';
      document.getElementById('btn-admin-submit-blog').innerText = 'Đăng Bài Viết';
    }

    modal.classList.add('show');
  }

  function setupImageUpload(fileId, hiddenId, previewId, iconId) {
    const fileInput = document.getElementById(fileId);
    if (!fileInput) return;
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let w = img.width;
          let h = img.height;
          if (w > 500) {
            h = Math.round((h * 500) / w);
            w = 500;
          }
          if (h > 650) {
            w = Math.round((w * 650) / h);
            h = 650;
          }
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          document.getElementById(hiddenId).value = dataUrl;
          const preview = document.getElementById(previewId);
          preview.src = dataUrl;
          preview.style.display = 'block';
          document.getElementById(iconId).style.display = 'none';
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelectorAll('.admin-nav-item');
    const sections = document.querySelectorAll('.admin-panel-section');

    function activateTab(tabId) {
      tabs.forEach((t) => t.classList.toggle('active', t.getAttribute('data-tab') === tabId));
      sections.forEach((s) => s.classList.toggle('active', s.id === tabId));
      if (tabId === 'admin-tab-stats') loadStats();
      else if (tabId === 'admin-tab-products') loadProducts();
      else if (tabId === 'admin-tab-orders') loadOrders();
      else if (tabId === 'admin-tab-customers') loadCustomersAndVouchers();
      else if (tabId === 'admin-tab-blog') loadPosts();
    }

    tabs.forEach((tab) => {
      tab.addEventListener('click', () => activateTab(tab.getAttribute('data-tab')));
    });

    document.getElementById('admin-chart-filter')?.addEventListener('change', renderChart);

    // Product filters
    let searchTimer = null;
    document.getElementById('admin-prod-search')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        prodState.search = e.target.value;
        prodState.page = 1;
        loadProducts();
      }, 250);
    });
    document.getElementById('admin-prod-filter-cat')?.addEventListener('change', (e) => {
      prodState.category = e.target.value;
      prodState.page = 1;
      loadProducts();
    });
    document.getElementById('admin-prod-filter-sale')?.addEventListener('change', (e) => {
      prodState.sale = e.target.value;
      prodState.page = 1;
      loadProducts();
    });

    // Product modal controls
    document.getElementById('btn-admin-add-product')?.addEventListener('click', () => openProductModal(null));
    document.getElementById('btn-close-admin-product')?.addEventListener('click', () => {
      document.getElementById('modal-admin-product').classList.remove('show');
    });
    document.getElementById('admin-prod-is-sale')?.addEventListener('change', (e) => {
      document.getElementById('wrap-admin-prod-sale-price').style.display = e.target.checked ? 'block' : 'none';
    });

    document.getElementById('admin-product-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pid = document.getElementById('admin-prod-id').value;
      const price = parseInt(document.getElementById('admin-prod-price').value, 10);
      const isSale = document.getElementById('admin-prod-is-sale').checked;
      const salePrice = isSale ? parseInt(document.getElementById('admin-prod-sale-price').value, 10) : null;

      if (isSale && (!salePrice || salePrice <= 0 || salePrice >= price)) {
        alert('Giá SALE phải lớn hơn 0 và nhỏ hơn giá gốc!');
        return;
      }

      const stock = {
        S: parseInt(document.getElementById('admin-prod-stock-s').value, 10) || 0,
        M: parseInt(document.getElementById('admin-prod-stock-m').value, 10) || 0,
        L: parseInt(document.getElementById('admin-prod-stock-l').value, 10) || 0,
      };
      if (stock.S + stock.M + stock.L <= 0) {
        alert('Vui lòng nhập tồn kho > 0 cho ít nhất 1 size!');
        return;
      }

      const images = [1, 2, 3, 4, 5].map((i) => document.getElementById(`admin-prod-img-${i}`).value).filter(Boolean);
      if (images.length === 0) {
        alert('Vui lòng tải lên ít nhất 1 hình ảnh chính cho sản phẩm!');
        return;
      }

      const payload = {
        name: document.getElementById('admin-prod-name').value.trim(),
        price,
        sku: document.getElementById('admin-prod-sku').value.trim(),
        category: document.getElementById('admin-prod-category').value,
        desc: document.getElementById('admin-prod-desc').value.trim(),
        isSale,
        salePrice,
        stock,
        images,
      };

      try {
        if (pid) {
          await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          alert('Đã cập nhật sản phẩm thành công!');
        } else {
          await window.DVT.apiRequest('/api/admin/products', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          prodState.page = 1;
          alert('Đã thêm sản phẩm mới thành công!');
        }
        document.getElementById('modal-admin-product').classList.remove('show');
        loadProducts();
      } catch (err) {
        alert(err.message);
      }
    });

    // Voucher form
    document.getElementById('admin-voucher-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await window.DVT.apiRequest('/api/admin/vouchers', {
          method: 'POST',
          body: JSON.stringify({
            holiday: document.getElementById('admin-voucher-holiday').value.trim(),
            code: document.getElementById('admin-voucher-code').value.trim().toUpperCase(),
            discount: parseInt(document.getElementById('admin-voucher-discount').value, 10),
            expiryDate: document.getElementById('admin-voucher-expiry').value,
            desc: document.getElementById('admin-voucher-desc').value.trim(),
          }),
        });
        document.getElementById('admin-voucher-form').reset();
        loadCustomersAndVouchers();
        alert(`Đã phát hành thành công voucher ${res.voucher.code} cho toàn bộ khách hàng!`);
      } catch (err) {
        alert(err.message);
      }
    });

    // Blog controls
    document.getElementById('btn-admin-add-blog')?.addEventListener('click', () => openBlogModal(null));
    document.getElementById('btn-close-admin-blog')?.addEventListener('click', () => {
      document.getElementById('modal-admin-blog').classList.remove('show');
    });

    document.getElementById('admin-blog-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pid = document.getElementById('admin-blog-id').value;
      const payload = {
        title: document.getElementById('admin-blog-title-input').value.trim(),
        category: document.getElementById('admin-blog-category').value,
        author: document.getElementById('admin-blog-author').value.trim(),
        image: document.getElementById('admin-blog-img-val').value,
        excerpt: document.getElementById('admin-blog-excerpt').value.trim(),
        content: document.getElementById('admin-blog-content-input').value.trim(),
      };

      try {
        if (pid) {
          await window.DVT.apiRequest(`/api/admin/posts/${encodeURIComponent(pid)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          alert('Đã cập nhật bài viết thành công!');
        } else {
          await window.DVT.apiRequest('/api/admin/posts', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          alert('Đã đăng bài viết mới thành công!');
        }
        document.getElementById('modal-admin-blog').classList.remove('show');
        loadPosts();
      } catch (err) {
        alert(err.message);
      }
    });

    for (let i = 1; i <= 5; i++) {
      setupImageUpload(`admin-prod-file-${i}`, `admin-prod-img-${i}`, `admin-prod-preview-${i}`, `admin-prod-upload-icon-${i}`);
    }
    setupImageUpload('admin-blog-file', 'admin-blog-img-val', 'admin-blog-preview', 'admin-blog-icon');

    const initialHash = window.location.hash.replace('#', '');
    const mapHash = {
      stats: 'admin-tab-stats',
      products: 'admin-tab-products',
      orders: 'admin-tab-orders',
      customers: 'admin-tab-customers',
      blog: 'admin-tab-blog',
    };
    activateTab(mapHash[initialHash] || 'admin-tab-stats');
  });
})();
