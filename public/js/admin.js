/**
 * Admin Dashboard controller — uses authenticated /api/admin/* REST endpoints
 */
(function () {
  let revenueChart = null;
  let cachedStatsOrders = [];
  const prodState = { search: '', category: 'ALL', sale: 'ALL', page: 1 };
  const orderState = { search: '', status: 'ALL', page: 1 };
  let cachedPosts = [];

  function showToast(message, type = 'success') {
    const stack = document.getElementById('admin-toast-stack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = `admin-toast ${type}`;
    toast.textContent = message;
    stack.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  function updateNavBadge(id, count) {
    const el = document.getElementById(id);
    if (!el) return;
    const num = Number(count) || 0;
    el.textContent = num;
    el.hidden = num <= 0;
  }

  function renderLoadingRows(tbody, cols) {
    if (!tbody) return;
    tbody.innerHTML = Array.from({ length: 4 }, () => {
      const cells = Array.from({ length: cols }, (_, i) => {
        const w = i === 0 ? 44 : i === 1 ? 140 : 80;
        return `<td><span class="admin-skeleton-bar" style="width:${w}px;"></span></td>`;
      }).join('');
      return `<tr>${cells}</tr>`;
    }).join('');
  }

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

  function formatCompactVnd(value) {
    const num = Number(value) || 0;
    if (num >= 1000000) return `${(num / 1000000).toFixed(num % 1000000 === 0 ? 0 : 1)}tr`;
    if (num >= 1000) return `${Math.round(num / 1000)}k`;
    return String(num);
  }

  function paymentPillHtml(method) {
    if (method === 'SEPAY') return '<span class="admin-pill admin-pill-sepay">SePay</span>';
    return '<span class="admin-pill admin-pill-cat">COD</span>';
  }

  function statusPillHtml(status) {
    const s = String(status || '');
    if (s.includes('Đã hủy')) return `<span class="admin-pill admin-pill-danger">${window.DVT.escapeHtml(s)}</span>`;
    if (s === 'Đã hoàn thành' || s === 'Đã thanh toán') return `<span class="admin-pill admin-pill-success">${window.DVT.escapeHtml(s)}</span>`;
    if (s === 'Đang giao hàng') return `<span class="admin-pill admin-pill-info">${window.DVT.escapeHtml(s)}</span>`;
    return `<span class="admin-pill admin-pill-warning">${window.DVT.escapeHtml(s)}</span>`;
  }

  // 1. STATS
  async function loadStats() {
    const bestEl = document.getElementById('admin-bestseller-list');
    renderLoadingRows(bestEl, 4);
    try {
      const res = await window.DVT.apiRequest('/api/admin/stats');
      document.getElementById('stat-total-revenue').textContent = window.DVT.formatVnd(res.revenue);
      document.getElementById('stat-total-orders').textContent = res.totalOrders;
      document.getElementById('stat-total-products').textContent = res.totalProducts;
      document.getElementById('stat-total-customers').textContent = res.totalCustomers;

      const pendingEl = document.getElementById('stat-pending-orders');
      if (pendingEl) pendingEl.textContent = `${res.pendingOrders || 0} đơn cần xử lý`;

      updateNavBadge('nav-badge-products', res.totalProducts);
      updateNavBadge('nav-badge-orders', res.pendingOrders || res.totalOrders);
      updateNavBadge('nav-badge-customers', res.totalCustomers);

      if (!res.bestSellers || res.bestSellers.length === 0) {
        bestEl.innerHTML = '<tr><td colspan="4" class="admin-empty-cell">Chưa có dữ liệu bán chạy.</td></tr>';
      } else {
        bestEl.innerHTML = res.bestSellers
          .map(
            (p) => `
            <tr>
              <td><img class="table-img" src="${window.DVT.escapeHtml((p.images && p.images[0]) || '/banner.jpg')}" alt=""></td>
              <td>
                <div class="admin-cell-primary">${window.DVT.escapeHtml(p.name)}</div>
                <div class="admin-cell-sub">${window.DVT.escapeHtml(p.sku || p.category)}</div>
              </td>
              <td class="admin-price-now">${window.DVT.formatVnd(p.effectivePrice)}</td>
              <td><span class="admin-pill admin-pill-success admin-num">${p.sales || 0} đã bán</span></td>
            </tr>
          `
          )
          .join('');
      }

      cachedStatsOrders = res.orders || [];
      renderChart();
    } catch (err) {
      showToast(err.message, 'error');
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
            backgroundColor: 'rgba(124, 148, 109, 0.85)',
            hoverBackgroundColor: 'rgb(100, 123, 86)',
            borderRadius: 6,
            borderSkipped: false,
            maxBarThickness: 44,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#252b23',
            padding: 10,
            cornerRadius: 8,
            callbacks: {
              label: (ctx) => ` Doanh thu: ${window.DVT.formatVnd(ctx.raw)}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#5a6355', font: { size: 12 } },
          },
          y: {
            beginAtZero: true,
            border: { display: false },
            grid: { color: 'rgba(228, 230, 224, 0.7)' },
            ticks: {
              color: '#5a6355',
              callback: (v) => formatCompactVnd(v),
            },
          },
        },
      },
    });
  }

  // Image slot helpers
  function setImageSlot(hiddenId, previewId, iconId, removeId, url) {
    const clean = url || '';
    const hidden = document.getElementById(hiddenId);
    const preview = document.getElementById(previewId);
    const icon = document.getElementById(iconId);
    const removeBtn = document.getElementById(removeId);
    if (hidden) hidden.value = clean;
    if (preview) {
      preview.src = clean;
      preview.style.display = clean ? 'block' : 'none';
    }
    if (icon) icon.style.display = clean ? 'none' : 'block';
    if (removeBtn) removeBtn.style.display = clean ? 'flex' : 'none';
  }

  function setupImageUpload(fileId, hiddenId, previewId, iconId, removeId) {
    const fileInput = document.getElementById(fileId);
    const removeBtn = document.getElementById(removeId);

    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (fileInput) fileInput.value = '';
        setImageSlot(hiddenId, previewId, iconId, removeId, '');
      });
    }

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
          setImageSlot(hiddenId, previewId, iconId, removeId, dataUrl);
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // 2. PRODUCTS
  async function loadProducts() {
    const tbody = document.getElementById('admin-products-list');
    renderLoadingRows(tbody, 6);
    try {
      const qs = new URLSearchParams({
        search: prodState.search,
        category: prodState.category,
        sale: prodState.sale,
        page: prodState.page,
        limit: 8,
      });
      const res = await window.DVT.apiRequest(`/api/admin/products?${qs.toString()}`);

      if (!res.products || res.products.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="admin-empty-cell">Không tìm thấy sản phẩm phù hợp.</td></tr>';
      } else {
        tbody.innerHTML = res.products
          .map((p) => {
            const priceCol = p.isSale
              ? `<span class="admin-price-now is-sale">${window.DVT.formatVnd(p.salePrice)}</span><span class="admin-price-old">${window.DVT.formatVnd(p.price)}</span>`
              : `<span class="admin-price-now">${window.DVT.formatVnd(p.price)}</span>`;
            const saleTag = p.isSale ? '<span class="admin-pill admin-pill-sale" style="margin-left:6px;">SALE</span>' : '';
            const stockPills = ['S', 'M', 'L']
              .map((size) => {
                const qty = Number(p.stock?.[size] ?? 0);
                const cls = qty === 0 ? 'out' : qty <= 5 ? 'low' : '';
                return `<span class="stock-pill ${cls}">${size}: <strong>${qty}</strong></span>`;
              })
              .join('');

            return `
              <tr class="admin-prod-row" data-id="${window.DVT.escapeHtml(p.id)}" style="cursor:pointer;">
                <td><img class="table-img" src="${window.DVT.escapeHtml((p.images && p.images[0]) || '/banner.jpg')}" alt=""></td>
                <td>
                  <div class="admin-cell-primary">${window.DVT.escapeHtml(p.name)}${saleTag}</div>
                  <div class="admin-cell-sub">SKU: ${window.DVT.escapeHtml(p.sku || '—')} &bull; Đã bán: ${p.sales || 0}</div>
                </td>
                <td><span class="admin-pill admin-pill-cat">${window.DVT.escapeHtml(p.category)}</span></td>
                <td>${priceCol}</td>
                <td><div class="stock-pill-group">${stockPills}</div></td>
                <td><button class="admin-btn-subtle btn-edit-prod" data-id="${window.DVT.escapeHtml(p.id)}" type="button">Sửa</button></td>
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
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openProductModal(pid = null) {
    const modal = document.getElementById('modal-admin-product');
    const form = document.getElementById('admin-product-form');
    const title = document.getElementById('admin-product-modal-title');
    const deleteBtn = document.getElementById('btn-admin-delete-prod');
    form.reset();

    try {
      if (pid) {
        const { product: prod } = await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`);
        title.textContent = 'Chỉnh sửa sản phẩm & Tồn kho';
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
          setImageSlot(`admin-prod-img-${i}`, `admin-prod-preview-${i}`, `admin-prod-upload-icon-${i}`, `admin-prod-remove-${i}`, url);
        }

        deleteBtn.style.display = 'block';
        deleteBtn.onclick = async () => {
          if (!confirm(`Bạn có chắc chắn muốn xóa sản phẩm "${prod.name}"?`)) return;
          try {
            await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`, { method: 'DELETE' });
            modal.classList.remove('show');
            showToast('Đã xóa sản phẩm.');
            loadProducts();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
        document.getElementById('btn-admin-submit-prod').textContent = 'Lưu Thay Đổi';
      } else {
        title.textContent = 'Thêm sản phẩm mới';
        document.getElementById('admin-prod-id').value = '';
        document.getElementById('admin-prod-sku').value = `SP${Math.floor(1000 + Math.random() * 9000)}`;
        document.getElementById('admin-prod-stock-s').value = 10;
        document.getElementById('admin-prod-stock-m').value = 10;
        document.getElementById('admin-prod-stock-l').value = 10;
        document.getElementById('wrap-admin-prod-sale-price').style.display = 'none';
        for (let i = 1; i <= 5; i++) {
          setImageSlot(`admin-prod-img-${i}`, `admin-prod-preview-${i}`, `admin-prod-upload-icon-${i}`, `admin-prod-remove-${i}`, '');
        }
        deleteBtn.style.display = 'none';
        document.getElementById('btn-admin-submit-prod').textContent = 'Thêm sản phẩm';
      }

      modal.classList.add('show');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // 3. ORDERS
  async function loadOrders() {
    const tbody = document.getElementById('admin-orders-list');
    renderLoadingRows(tbody, 5);
    try {
      const qs = new URLSearchParams({
        page: orderState.page,
        limit: 8,
        search: orderState.search,
        status: orderState.status,
      });
      const res = await window.DVT.apiRequest(`/api/admin/orders?${qs.toString()}`);

      if (!res.orders || res.orders.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="admin-empty-cell">Không tìm thấy đơn hàng nào phù hợp.</td></tr>';
      } else {
        const baseStatuses = ['Chờ thanh toán', 'Đã thanh toán', 'Đang xử lý', 'Đang giao hàng', 'Đã hoàn thành', 'Đã hủy'];
        tbody.innerHTML = res.orders
          .map((o) => {
            const prodList = (o.products || [])
              .map((p) => `&bull; ${window.DVT.escapeHtml(p.name)} (${window.DVT.escapeHtml(p.size)} &times;${p.qty})`)
              .join('<br>');

            const isExpiredCancel = o.status && o.status !== 'Đã hủy' && o.status.includes('Đã hủy');
            const options = [
              ...(isExpiredCancel ? [`<option value="${window.DVT.escapeHtml(o.status)}" selected disabled>${window.DVT.escapeHtml(o.status)}</option>`] : []),
              ...baseStatuses.map((s) => `<option value="${s}" ${o.status === s ? 'selected' : ''}>${s}</option>`),
            ].join('');

            return `
              <tr>
                <td>
                  <div class="admin-cell-primary admin-num">#${window.DVT.escapeHtml(o.code)}</div>
                  <div class="admin-cell-sub admin-num">${window.DVT.escapeHtml(o.date)}</div>
                  <div style="margin-top:6px;">${paymentPillHtml(o.paymentMethod)}</div>
                </td>
                <td>
                  <div class="admin-cell-primary">${window.DVT.escapeHtml(o.customer)}</div>
                  <div class="admin-cell-sub admin-num">${window.DVT.escapeHtml(o.phone)}</div>
                  <div class="admin-cell-sub">${window.DVT.escapeHtml(o.email)}</div>
                  <div class="admin-cell-sub">${window.DVT.escapeHtml(o.address)}</div>
                </td>
                <td>
                  <div class="admin-order-items">${prodList}</div>
                  <div class="admin-price-now">${window.DVT.formatVnd(o.total)}</div>
                  ${o.appliedVoucherCode ? `<div class="admin-cell-sub">Voucher: <code>${window.DVT.escapeHtml(o.appliedVoucherCode)}</code></div>` : ''}
                </td>
                <td>
                  <div style="margin-bottom:6px;">${statusPillHtml(o.status)}</div>
                  <select class="form-control admin-status-select select-order-status" data-code="${window.DVT.escapeHtml(o.code)}" aria-label="Đổi trạng thái đơn ${window.DVT.escapeHtml(o.code)}">${options}</select>
                </td>
                <td>
                  <div class="admin-row-actions">
                    <button class="admin-btn-subtle danger btn-delete-order" data-code="${window.DVT.escapeHtml(o.code)}" type="button">Xóa</button>
                  </div>
                </td>
              </tr>
            `;
          })
          .join('');

        tbody.querySelectorAll('.select-order-status').forEach((sel) => {
          sel.addEventListener('change', async () => {
            const code = sel.getAttribute('data-code');
            sel.disabled = true;
            try {
              const r = await window.DVT.apiRequest(`/api/admin/orders/${encodeURIComponent(code)}/status`, {
                method: 'PUT',
                body: JSON.stringify({ status: sel.value }),
              });
              showToast(
                r.voucherRefunded
                  ? `Đã cập nhật #${code} → "${sel.value}" và hoàn lại voucher cho khách.`
                  : `Đã cập nhật đơn #${code} → "${sel.value}".`
              );
              loadOrders();
            } catch (err) {
              showToast(err.message, 'error');
              loadOrders();
            }
          });
        });

        tbody.querySelectorAll('.btn-delete-order').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const code = btn.getAttribute('data-code');
            if (!confirm(`Xóa vĩnh viễn đơn hàng #${code}?`)) return;
            try {
              await window.DVT.apiRequest(`/api/admin/orders/${encodeURIComponent(code)}`, { method: 'DELETE' });
              showToast(`Đã xóa đơn hàng #${code}.`);
              loadOrders();
            } catch (err) {
              showToast(err.message, 'error');
            }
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
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // 4. CUSTOMERS & VOUCHERS
  async function loadCustomersAndVouchers() {
    const cBody = document.getElementById('admin-customers-list');
    const vBody = document.getElementById('admin-vouchers-list');
    renderLoadingRows(cBody, 3);
    renderLoadingRows(vBody, 6);

    try {
      const [custRes, vouchRes] = await Promise.all([
        window.DVT.apiRequest('/api/admin/customers'),
        window.DVT.apiRequest('/api/admin/vouchers'),
      ]);

      updateNavBadge('nav-badge-customers', custRes.customers.length);

      if (!custRes.customers.length) {
        cBody.innerHTML = '<tr><td colspan="3" class="admin-empty-cell">Chưa có khách hàng nào đăng ký.</td></tr>';
      } else {
        cBody.innerHTML = custRes.customers
          .map(
            (u) => `
            <tr>
              <td>
                <div class="admin-cell-primary">${window.DVT.escapeHtml(u.name)}</div>
                <div class="admin-cell-sub">${window.DVT.escapeHtml(u.address || 'Chưa cập nhật địa chỉ')}</div>
              </td>
              <td>
                <div class="admin-cell-primary admin-num">${window.DVT.escapeHtml(u.phone || 'Chưa có SĐT')}</div>
                <div class="admin-cell-sub"><code>${window.DVT.escapeHtml(u.email)}</code></div>
              </td>
              <td class="admin-num">${window.DVT.escapeHtml(u.date)}</td>
            </tr>
          `
          )
          .join('');
      }

      if (!vouchRes.vouchers.length) {
        vBody.innerHTML = '<tr><td colspan="6" class="admin-empty-cell">Chưa phát hành mã voucher nào.</td></tr>';
      } else {
        vBody.innerHTML = vouchRes.vouchers
          .map((v) => {
            const badge = v.isExpired
              ? '<span class="admin-pill admin-pill-danger">Hết hạn</span>'
              : '<span class="admin-pill admin-pill-success">Còn hạn</span>';
            const minLabel = v.minOrder > 0 ? `<div class="admin-cell-sub">Đơn từ ${window.DVT.formatVnd(v.minOrder)}</div>` : '';
            return `
              <tr>
                <td><code><strong>${window.DVT.escapeHtml(v.code)}</strong></code></td>
                <td>
                  <strong class="admin-num">-${v.discount}%</strong>
                  ${minLabel}
                </td>
                <td class="admin-num">${window.DVT.escapeHtml(v.expiryDate || 'Không giới hạn')}</td>
                <td>${badge}</td>
                <td>${window.DVT.escapeHtml(v.desc)}</td>
                <td><button class="admin-btn-subtle danger btn-delete-voucher" data-id="${window.DVT.escapeHtml(v.id)}" data-code="${window.DVT.escapeHtml(v.code)}" type="button">Xóa</button></td>
              </tr>
            `;
          })
          .join('');

        vBody.querySelectorAll('.btn-delete-voucher').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const code = btn.getAttribute('data-code');
            if (!confirm(`Xóa mã voucher ${code} khỏi hệ thống và ví khách hàng?`)) return;
            try {
              await window.DVT.apiRequest(`/api/admin/vouchers/${encodeURIComponent(btn.getAttribute('data-id') || code)}`, {
                method: 'DELETE',
              });
              showToast(`Đã xóa voucher ${code}.`);
              loadCustomersAndVouchers();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        });
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // 5. BLOG
  async function loadPosts() {
    const tbody = document.getElementById('admin-blog-list');
    renderLoadingRows(tbody, 6);
    try {
      const res = await window.DVT.apiRequest('/api/admin/posts');
      cachedPosts = res.posts || [];

      if (!cachedPosts.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="admin-empty-cell">Chưa có bài viết nào.</td></tr>';
        return;
      }

      tbody.innerHTML = cachedPosts
        .map(
          (p) => `
          <tr class="admin-blog-row" data-id="${window.DVT.escapeHtml(p.id)}" style="cursor:pointer;">
            <td><img class="table-img table-img-square" src="${window.DVT.escapeHtml(p.image)}" alt=""></td>
            <td>
              <div class="admin-cell-primary">${window.DVT.escapeHtml(p.title)}</div>
              <div class="admin-cell-sub">${window.DVT.escapeHtml((p.excerpt || '').slice(0, 90))}</div>
            </td>
            <td><span class="admin-pill admin-pill-cat">${window.DVT.escapeHtml(p.category)}</span></td>
            <td>${window.DVT.escapeHtml(p.author)}</td>
            <td class="admin-num">${window.DVT.escapeHtml(p.date)}</td>
            <td><button class="admin-btn-subtle" type="button">Sửa</button></td>
          </tr>
        `
        )
        .join('');

      tbody.querySelectorAll('.admin-blog-row').forEach((row) => {
        row.addEventListener('click', () => openBlogModal(row.getAttribute('data-id')));
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function openBlogModal(pid = null) {
    const modal = document.getElementById('modal-admin-blog');
    const form = document.getElementById('admin-blog-form');
    const title = document.getElementById('admin-blog-modal-title');
    const deleteBtn = document.getElementById('btn-admin-delete-blog');
    form.reset();

    if (pid) {
      const post = cachedPosts.find((p) => p.id === pid);
      if (!post) return;
      title.textContent = 'Chỉnh sửa bài viết';
      document.getElementById('admin-blog-id').value = post.id;
      document.getElementById('admin-blog-title-input').value = post.title;
      document.getElementById('admin-blog-category').value = post.category;
      document.getElementById('admin-blog-author').value = post.author;
      document.getElementById('admin-blog-excerpt').value = post.excerpt;
      document.getElementById('admin-blog-content-input').value = post.content;
      setImageSlot('admin-blog-img-val', 'admin-blog-preview', 'admin-blog-icon', 'admin-blog-remove', post.image);

      deleteBtn.style.display = 'block';
      deleteBtn.onclick = async () => {
        if (!confirm(`Xóa bài viết "${post.title}"?`)) return;
        try {
          await window.DVT.apiRequest(`/api/admin/posts/${encodeURIComponent(pid)}`, { method: 'DELETE' });
          modal.classList.remove('show');
          showToast('Đã xóa bài viết.');
          loadPosts();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
      document.getElementById('btn-admin-submit-blog').textContent = 'Cập Nhật Bài Viết';
    } else {
      title.textContent = 'Tạo bài viết mới';
      document.getElementById('admin-blog-id').value = '';
      setImageSlot('admin-blog-img-val', 'admin-blog-preview', 'admin-blog-icon', 'admin-blog-remove', '');
      deleteBtn.style.display = 'none';
      document.getElementById('btn-admin-submit-blog').textContent = 'Đăng Bài Viết';
    }

    modal.classList.add('show');
  }

  document.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelectorAll('.admin-nav-item');
    const sections = document.querySelectorAll('.admin-panel-section');
    const tabToHash = {
      'admin-tab-stats': 'stats',
      'admin-tab-products': 'products',
      'admin-tab-orders': 'orders',
      'admin-tab-customers': 'customers',
      'admin-tab-blog': 'blog',
    };
    const hashToTab = {
      stats: 'admin-tab-stats',
      products: 'admin-tab-products',
      orders: 'admin-tab-orders',
      customers: 'admin-tab-customers',
      blog: 'admin-tab-blog',
    };

    function activateTab(tabId, updateUrl = true) {
      tabs.forEach((t) => t.classList.toggle('active', t.getAttribute('data-tab') === tabId));
      sections.forEach((s) => s.classList.toggle('active', s.id === tabId));
      if (updateUrl && tabToHash[tabId]) {
        window.history.replaceState(null, '', `#${tabToHash[tabId]}`);
      }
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
    document.getElementById('btn-admin-refresh-stats')?.addEventListener('click', () => {
      loadStats();
      showToast('Đã làm mới số liệu thống kê.');
    });

    // Product filters
    let prodSearchTimer = null;
    document.getElementById('admin-prod-search')?.addEventListener('input', (e) => {
      clearTimeout(prodSearchTimer);
      prodSearchTimer = setTimeout(() => {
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

    // Order filters
    let orderSearchTimer = null;
    document.getElementById('admin-order-search')?.addEventListener('input', (e) => {
      clearTimeout(orderSearchTimer);
      orderSearchTimer = setTimeout(() => {
        orderState.search = e.target.value;
        orderState.page = 1;
        loadOrders();
      }, 250);
    });
    document.getElementById('admin-order-filter-status')?.addEventListener('change', (e) => {
      orderState.status = e.target.value;
      orderState.page = 1;
      loadOrders();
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
        showToast('Giá SALE phải lớn hơn 0 và nhỏ hơn giá gốc.', 'error');
        return;
      }

      const stock = {
        S: parseInt(document.getElementById('admin-prod-stock-s').value, 10) || 0,
        M: parseInt(document.getElementById('admin-prod-stock-m').value, 10) || 0,
        L: parseInt(document.getElementById('admin-prod-stock-l').value, 10) || 0,
      };
      if (stock.S + stock.M + stock.L <= 0) {
        showToast('Vui lòng nhập tồn kho > 0 cho ít nhất 1 size.', 'error');
        return;
      }

      const images = [1, 2, 3, 4, 5].map((i) => document.getElementById(`admin-prod-img-${i}`).value).filter(Boolean);
      if (images.length === 0) {
        showToast('Vui lòng tải lên ít nhất 1 hình ảnh chính cho sản phẩm.', 'error');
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

      const submitBtn = document.getElementById('btn-admin-submit-prod');
      submitBtn.disabled = true;
      try {
        if (pid) {
          await window.DVT.apiRequest(`/api/admin/products/${encodeURIComponent(pid)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          showToast('Đã cập nhật sản phẩm thành công.');
        } else {
          await window.DVT.apiRequest('/api/admin/products', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          prodState.page = 1;
          showToast('Đã thêm sản phẩm mới thành công.');
        }
        document.getElementById('modal-admin-product').classList.remove('show');
        loadProducts();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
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
            minOrder: parseInt(document.getElementById('admin-voucher-min-order').value, 10) || 0,
            expiryDate: document.getElementById('admin-voucher-expiry').value,
            desc: document.getElementById('admin-voucher-desc').value.trim(),
          }),
        });
        document.getElementById('admin-voucher-form').reset();
        loadCustomersAndVouchers();
        showToast(`Đã phát hành voucher ${res.voucher.code} cho toàn bộ thành viên.`);
      } catch (err) {
        showToast(err.message, 'error');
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

      const submitBtn = document.getElementById('btn-admin-submit-blog');
      submitBtn.disabled = true;
      try {
        if (pid) {
          await window.DVT.apiRequest(`/api/admin/posts/${encodeURIComponent(pid)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          showToast('Đã cập nhật bài viết thành công.');
        } else {
          await window.DVT.apiRequest('/api/admin/posts', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          showToast('Đã đăng bài viết mới thành công.');
        }
        document.getElementById('modal-admin-blog').classList.remove('show');
        loadPosts();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
      }
    });

    for (let i = 1; i <= 5; i++) {
      setupImageUpload(
        `admin-prod-file-${i}`,
        `admin-prod-img-${i}`,
        `admin-prod-preview-${i}`,
        `admin-prod-upload-icon-${i}`,
        `admin-prod-remove-${i}`
      );
    }
    setupImageUpload('admin-blog-file', 'admin-blog-img-val', 'admin-blog-preview', 'admin-blog-icon', 'admin-blog-remove');

    // Keyboard Escape closes open modals
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.getElementById('modal-admin-product')?.classList.remove('show');
        document.getElementById('modal-admin-blog')?.classList.remove('show');
      }
    });

    const initialHash = window.location.hash.replace('#', '');
    activateTab(hashToTab[initialHash] || 'admin-tab-stats', false);
  });
})();
