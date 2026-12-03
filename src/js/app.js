/**
 * Đẹp và Thơm Boutique - Application JavaScript
 * Single Page Application State Management, Routing, Cart, and Admin Dashboard
 */

// ==========================================================================
// DATABASE INITIALIZATION & SYNC
// ==========================================================================

const DEFAULT_PRODUCTS = [];
const DEFAULT_POSTS = [];
const DEFAULT_USERS = [
  {
    name: "Admin Đẹp và Thơm",
    email: "admin@depvathom.vn",
    password: "admin123",
    role: "admin",
    date: "2026-01-01"
  }
];
const DEFAULT_VOUCHERS = [];
const DEFAULT_ORDERS = [];

// Helper to check voucher expiration
function isVoucherExpired(voucher) {
  if (!voucher || !voucher.expiryDate) return false;
  const todayStr = new Date().toISOString().split("T")[0];
  return voucher.expiryDate < todayStr;
}

// Initial Setup function for local storage keys
function initializeDatabase() {
  try {
    if (localStorage.getItem("products") === null) {
      localStorage.setItem("products", JSON.stringify([]));
    }
    if (localStorage.getItem("posts") === null) {
      localStorage.setItem("posts", JSON.stringify([]));
    }
    if (localStorage.getItem("vouchers") === null) {
      localStorage.setItem("vouchers", JSON.stringify([]));
    }
    if (localStorage.getItem("users") === null) {
      localStorage.setItem("users", JSON.stringify(DEFAULT_USERS));
    }
    if (localStorage.getItem("orders") === null) {
      localStorage.setItem("orders", JSON.stringify([]));
    }
    if (localStorage.getItem("cart") === null) {
      localStorage.setItem("cart", JSON.stringify([]));
    }
  } catch (error) {
    console.error("Storage error:", error);
  }
}

// API Real-time Server Sync Helper
const API_BASE = "/api";
let isSyncing = false;
let isFetchingServerDB = false;

function refreshCurrentView() {
  const viewId = (typeof state !== "undefined" && state.activeView) ? state.activeView : "home";
  if (viewId === "home") {
    if (typeof renderHomeProducts === "function") renderHomeProducts();
  } else if (viewId === "cart") {
    if (typeof renderCartFlow === "function") renderCartFlow();
  } else if (viewId === "blog") {
    if (typeof renderBlogFeed === "function") renderBlogFeed();
  } else if (viewId === "profile") {
    if (typeof renderProfileView === "function") renderProfileView();
  } else if (viewId === "admin") {
    const activeTab = document.querySelector(".admin-nav-item.active");
    const sectionId = activeTab ? activeTab.getAttribute("data-tab") : "admin-tab-stats";
    if (sectionId === "admin-tab-stats" && typeof renderAdminStats === "function") renderAdminStats();
    else if (sectionId === "admin-tab-products" && typeof renderAdminProductsTable === "function") renderAdminProductsTable();
    else if (sectionId === "admin-tab-orders" && typeof renderAdminOrdersTable === "function") renderAdminOrdersTable();
    else if (sectionId === "admin-tab-customers") {
      if (typeof renderAdminCustomersInfo === "function") renderAdminCustomersInfo();
      if (typeof renderAdminVouchersTable === "function") renderAdminVouchersTable();
    }
    else if (sectionId === "admin-tab-blog" && typeof renderAdminBlogPostsTable === "function") renderAdminBlogPostsTable();
  }
}

let inMemoryStore = {
  products: null,
  posts: null,
  users: null,
  vouchers: null,
  orders: null
};

const PRODUCT_CHUNK_SIZE = 8;

function applyCollectionUpdate(key, remoteArray) {
  if (!Array.isArray(remoteArray)) return false;
  const newRemote = JSON.stringify(remoteArray);
  const currentMemory = JSON.stringify(inMemoryStore[key] || []);
  if (currentMemory === newRemote) return false;

  inMemoryStore[key] = remoteArray;
  try {
    localStorage.setItem(key, newRemote);
  } catch (e) {
    // Ignore local storage quota limits gracefully
  }
  return true;
}

async function fetchServerDB() {
  if (isSyncing || isFetchingServerDB) return;
  isFetchingServerDB = true;
  try {
    const bootRes = await fetch(`${API_BASE}/bootstrap`);
    if (!bootRes.ok) return;
    if (isSyncing) return;

    const boot = await bootRes.json();
    let hasChanged = false;
    ["posts", "users", "vouchers", "orders"].forEach(key => {
      if (applyCollectionUpdate(key, boot[key])) {
        hasChanged = true;
      }
    });

    if (hasChanged) {
      refreshCurrentView();
    }

    const totalProducts = typeof boot.productsTotal === "number" ? boot.productsTotal : 0;
    if (totalProducts === 0) {
      if (boot.dbConnected && applyCollectionUpdate("products", [])) {
        refreshCurrentView();
      }
      return;
    }

    const allProducts = [];
    for (let offset = 0; offset < totalProducts; offset += PRODUCT_CHUNK_SIZE) {
      if (isSyncing) return;
      const pageRes = await fetch(`${API_BASE}/products?paginated=1&limit=${PRODUCT_CHUNK_SIZE}&offset=${offset}`);
      if (!pageRes.ok) return;
      const pageData = await pageRes.json();
      const items = Array.isArray(pageData.products) ? pageData.products : [];
      allProducts.push(...items);

      // Show first chunk immediately when store has no products yet
      if (offset === 0 && (!inMemoryStore.products || inMemoryStore.products.length === 0) && items.length > 0) {
        inMemoryStore.products = [...allProducts];
        refreshCurrentView();
      }
    }

    if (!isSyncing && applyCollectionUpdate("products", allProducts)) {
      refreshCurrentView();
    }
  } catch (err) {
    console.warn("Server API fetch notice:", err);
  } finally {
    isFetchingServerDB = false;
  }
}

async function runWithSyncLock(taskFn) {
  isSyncing = true;
  try {
    await taskFn();
  } finally {
    setTimeout(() => {
      isSyncing = false;
    }, 800);
  }
}

async function syncCollectionToServer(key, data) {
  await runWithSyncLock(async () => {
    try {
      const payload = {};
      payload[key] = data;
      const res = await fetch(`${API_BASE}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        console.error(`Failed server sync for ${key}: HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn("Failed to sync to backend server:", err);
    }
  });
}

// REST API Helper Endpoints
async function apiPostProduct(prod) {
  await runWithSyncLock(async () => {
    try {
      await fetch(`${API_BASE}/products`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prod)
      });
    } catch (e) {}
  });
}

async function apiPutProduct(id, prod) {
  await runWithSyncLock(async () => {
    try {
      await fetch(`${API_BASE}/products/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(prod)
      });
    } catch (e) {}
  });
}

async function apiDeleteProduct(id) {
  await runWithSyncLock(async () => {
    try {
      await fetch(`${API_BASE}/products/${id}`, { method: "DELETE" });
    } catch (e) {}
  });
}

async function apiPostVoucher(voucher) {
  await runWithSyncLock(async () => {
    try {
      await fetch(`${API_BASE}/vouchers`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(voucher)
      });
    } catch (e) {}
  });
}

async function apiDeleteVoucher(id) {
  await runWithSyncLock(async () => {
    try {
      await fetch(`${API_BASE}/vouchers/${id}`, { method: "DELETE" });
    } catch (e) {}
  });
}

// Invoke db initialization & initial server fetch immediately
initializeDatabase();
fetchServerDB();

// Poll server every 60 seconds when tab is visible without overlapping requests
setInterval(() => {
  if (document.visibilityState !== "hidden") {
    fetchServerDB();
  }
}, 60000);

// State helpers with In-Memory Caching & Server Sync
const db = {
  getProducts: () => {
    if (inMemoryStore.products && Array.isArray(inMemoryStore.products)) {
      return inMemoryStore.products;
    }
    try {
      const local = JSON.parse(localStorage.getItem("products"));
      if (local && Array.isArray(local)) {
        inMemoryStore.products = local;
        return local;
      }
    } catch (e) {}
    return DEFAULT_PRODUCTS;
  },
  saveProducts: (data, skipServerSync = false) => {
    inMemoryStore.products = data;
    try {
      localStorage.setItem("products", JSON.stringify(data));
    } catch (e) {}
    if (!skipServerSync) {
      syncCollectionToServer("products", data);
    }
  },
  getPosts: () => {
    if (inMemoryStore.posts && Array.isArray(inMemoryStore.posts)) {
      return inMemoryStore.posts;
    }
    try {
      const local = JSON.parse(localStorage.getItem("posts"));
      if (local && Array.isArray(local)) {
        inMemoryStore.posts = local;
        return local;
      }
    } catch (e) {}
    return DEFAULT_POSTS;
  },
  savePosts: (data) => {
    inMemoryStore.posts = data;
    try {
      localStorage.setItem("posts", JSON.stringify(data));
    } catch (e) {}
    syncCollectionToServer("posts", data);
  },
  getUsers: () => {
    if (inMemoryStore.users && Array.isArray(inMemoryStore.users)) {
      return inMemoryStore.users;
    }
    try {
      const local = JSON.parse(localStorage.getItem("users"));
      if (local && Array.isArray(local)) {
        inMemoryStore.users = local;
        return local;
      }
    } catch (e) {}
    return DEFAULT_USERS;
  },
  saveUsers: (data) => {
    inMemoryStore.users = data;
    try {
      localStorage.setItem("users", JSON.stringify(data));
    } catch (e) {}
    syncCollectionToServer("users", data);
  },
  getVouchers: () => {
    if (inMemoryStore.vouchers && Array.isArray(inMemoryStore.vouchers)) {
      return inMemoryStore.vouchers;
    }
    try {
      const local = JSON.parse(localStorage.getItem("vouchers"));
      if (local && Array.isArray(local)) {
        inMemoryStore.vouchers = local;
        return local;
      }
    } catch (e) {}
    return DEFAULT_VOUCHERS;
  },
  saveVouchers: (data) => {
    inMemoryStore.vouchers = data;
    try {
      localStorage.setItem("vouchers", JSON.stringify(data));
    } catch (e) {}
    syncCollectionToServer("vouchers", data);
  },
  getOrders: () => {
    if (inMemoryStore.orders && Array.isArray(inMemoryStore.orders)) {
      return inMemoryStore.orders;
    }
    try {
      const local = JSON.parse(localStorage.getItem("orders"));
      if (local && Array.isArray(local)) {
        inMemoryStore.orders = local;
        return local;
      }
    } catch (e) {}
    return DEFAULT_ORDERS;
  },
  saveOrders: (data) => {
    inMemoryStore.orders = data;
    try {
      localStorage.setItem("orders", JSON.stringify(data));
    } catch (e) {}
    syncCollectionToServer("orders", data);
  },
  getCart: () => {
    try {
      return JSON.parse(localStorage.getItem("cart")) || [];
    } catch (e) {
      return [];
    }
  },
  saveCart: (data) => {
    try {
      localStorage.setItem("cart", JSON.stringify(data));
    } catch (e) {}
  },
};

// Global App State
let state = {
  currentUser: JSON.parse(sessionStorage.getItem("currentUser")) || null,
  activeView: "home",
  activeCategory: "Tất cả",
  searchQuery: "",
  sortOption: "newest",
  currentPage: 1,
  itemsPerPage: 8,
  checkoutState: {
    step: 1,
    shippingType: "standard",
    shippingCost: 0,
    appliedCoupon: null,
    discountValue: 0
  }
};

// Generic Pagination Component Helper
function renderPaginationHelper(container, currentPage, totalPages, totalItems, onPageChange) {
  if (!container) return;

  if (totalPages <= 1) {
    container.innerHTML = "";
    return;
  }

  let buttonsHtml = "";
  
  // Previous button
  buttonsHtml += `
    <button class="pagination-btn btn-prev" ${currentPage === 1 ? "disabled" : ""} type="button">
      &laquo; Trước
    </button>
  `;

  // Page numbers
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= currentPage - 1 && i <= currentPage + 1)) {
      buttonsHtml += `
        <button class="pagination-btn ${i === currentPage ? "active" : ""}" data-page="${i}" type="button">
          ${i}
        </button>
      `;
    } else if (i === currentPage - 2 || i === currentPage + 2) {
      buttonsHtml += `<span style="padding: 0 4px; color: var(--dark-light);">...</span>`;
    }
  }

  // Next button
  buttonsHtml += `
    <button class="pagination-btn btn-next" ${currentPage === totalPages ? "disabled" : ""} type="button">
      Sau &raquo;
    </button>
  `;

  const infoText = `<span class="pagination-info">Trang <strong>${currentPage}</strong> / ${totalPages} (${totalItems} mục)</span>`;

  container.innerHTML = `
    ${infoText}
    <div class="pagination-controls">
      ${buttonsHtml}
    </div>
  `;

  const prevBtn = container.querySelector(".btn-prev");
  if (prevBtn && currentPage > 1) {
    prevBtn.addEventListener("click", () => onPageChange(currentPage - 1));
  }

  const nextBtn = container.querySelector(".btn-next");
  if (nextBtn && currentPage < totalPages) {
    nextBtn.addEventListener("click", () => onPageChange(currentPage + 1));
  }

  container.querySelectorAll(".pagination-btn[data-page]").forEach(btn => {
    btn.addEventListener("click", () => {
      const pageNum = parseInt(btn.getAttribute("data-page"));
      if (pageNum !== currentPage) {
        onPageChange(pageNum);
      }
    });
  });
}

// ==========================================================================
// CLIENT-SIDE ROUTING & VIEW CONTROLLER
// ==========================================================================

function navigateTo(viewId) {
  // Hide mob menu if open
  document.getElementById("nav-mobile-container").classList.remove("show");

  // Validate admin view access
  if (viewId === "admin" && (!state.currentUser || state.currentUser.role !== "admin")) {
    alert("Bạn cần đăng nhập bằng tài khoản Admin để truy cập trang quản trị!");
    openAuthModal();
    return;
  }

  // Update Nav links active state
  document.querySelectorAll(".nav-link").forEach(link => {
    if (link.getAttribute("data-view") === viewId) {
      link.classList.add("active");
    } else {
      link.classList.remove("active");
    }
  });

  // Switch View section active classes
  document.querySelectorAll(".view-section").forEach(sec => {
    if (sec.id === `view-${viewId}`) {
      sec.classList.add("active");
    } else {
      sec.classList.remove("active");
    }
  });

  state.activeView = viewId;
  window.scrollTo({ top: 0, behavior: "smooth" });

  // View specific setups
  if (viewId === "home") {
    renderHomeProducts();
  } else if (viewId === "cart") {
    state.checkoutState.step = 1;
    renderCartFlow();
  } else if (viewId === "blog") {
    renderBlogFeed();
  } else if (viewId === "profile") {
    renderProfileView();
  } else if (viewId === "admin") {
    initAdminPanel();
  }
}

// Bind navigation clicks
document.querySelectorAll("[data-view]").forEach(elem => {
  elem.addEventListener("click", (e) => {
    e.preventDefault();
    const view = elem.getAttribute("data-view");
    navigateTo(view);
  });
});

// Hamburguer toggle for tablet/mobile
document.getElementById("hamburger-btn").addEventListener("click", () => {
  document.getElementById("nav-mobile-container").classList.toggle("show");
});

// Dropdown user menu toggle
document.getElementById("user-menu-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  document.getElementById("user-dropdown-menu").classList.toggle("show");
});

window.addEventListener("click", () => {
  document.getElementById("user-dropdown-menu").classList.remove("show");
});

document.getElementById("user-dropdown-menu").addEventListener("click", (e) => {
  e.stopPropagation();
});

// Footer links direct triggers
document.getElementById("footer-btn-size-chart").addEventListener("click", (e) => {
  e.preventDefault();
  openSizeChartModal();
});
document.getElementById("footer-btn-exchange-policy").addEventListener("click", (e) => {
  e.preventDefault();
  openExchangePolicyModal();
});
document.getElementById("footer-btn-shipping-info").addEventListener("click", (e) => {
  e.preventDefault();
  openShippingInfoModal();
});

// ==========================================================================
// VIEW 1: HOME PAGE (SHOP ONLINE)
// ==========================================================================

function renderCategoriesBar() {
  const pillsList = document.getElementById("categories-pills-list");
  const categories = ["Tất cả", "DRESS", "TOP & BLOUSE", "TOP & SKIRT", "PANTS", "SLEEP WEAR", "ACCESSORIES"];
  
  pillsList.innerHTML = categories.map(cat => `
    <button class="category-pill ${state.activeCategory === cat ? 'active' : ''}" data-cat="${cat}">
      ${cat}
    </button>
  `).join("");

  // Bind click logic
  pillsList.querySelectorAll(".category-pill").forEach(pill => {
    pill.addEventListener("click", () => {
      state.activeCategory = pill.getAttribute("data-cat");
      state.currentPage = 1;
      renderCategoriesBar();
      renderHomeProducts();
    });
  });
}

function renderHomeProducts() {
  const container = document.getElementById("product-grid-container");
  const paginationContainer = document.getElementById("home-pagination-container");
  let products = [...db.getProducts()];

  // Category filter
  if (state.activeCategory !== "Tất cả") {
    products = products.filter(p => p.category === state.activeCategory);
  }

  // Search filter
  if (state.searchQuery.trim() !== "") {
    const q = state.searchQuery.toLowerCase();
    products = products.filter(p => 
      (p.name || "").toLowerCase().includes(q) || 
      (p.sku || "").toLowerCase().includes(q) ||
      (p.desc || "").toLowerCase().includes(q)
    );
  }

  // Sorting
  if (state.sortOption === "price-asc") {
    products.sort((a, b) => a.price - b.price);
  } else if (state.sortOption === "price-desc") {
    products.sort((a, b) => b.price - a.price);
  } else {
    // default/newest (mocked by array index order reverse or sku)
    products.reverse();
  }

  const totalProducts = products.length;
  const itemsPerPage = state.itemsPerPage || 8;
  const totalPages = Math.ceil(totalProducts / itemsPerPage) || 1;

  if (state.currentPage > totalPages) state.currentPage = totalPages;
  if (state.currentPage < 1) state.currentPage = 1;

  if (totalProducts === 0) {
    container.innerHTML = `
      <div style="grid-column: span 4; text-align: center; padding: 40px 0; color: var(--dark-light);">
        <p>Không tìm thấy sản phẩm nào khớp với tìm kiếm.</p>
      </div>
    `;
    if (paginationContainer) paginationContainer.innerHTML = "";
    return;
  }

  const startIndex = (state.currentPage - 1) * itemsPerPage;
  const paginatedProducts = products.slice(startIndex, startIndex + itemsPerPage);

  container.innerHTML = paginatedProducts.map(p => {
    const priceFormatted = new Intl.NumberFormat('vi-VN').format(p.price) + " đ";
    const hasSale = p.isSale && p.salePrice && p.salePrice < p.price;
    
    let badgeHtml = '';
    let priceHtml = `<span class="product-card-price">${priceFormatted}</span>`;

    if (hasSale) {
      const discountPercent = Math.round((1 - (p.salePrice / p.price)) * 100);
      badgeHtml = `<span class="product-card-badge sale-badge">🔥 SALE -${discountPercent}%</span>`;
      const salePriceF = new Intl.NumberFormat('vi-VN').format(p.salePrice) + " đ";
      priceHtml = `
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <span class="product-card-price price-sale" style="color: var(--error); font-weight: 700;">${salePriceF}</span>
          <span style="font-size: 0.8rem; color: var(--dark-light); text-decoration: line-through;">${priceFormatted}</span>
        </div>
      `;
    } else if (p.sales > 50) {
      badgeHtml = `<span class="product-card-badge">Best Seller</span>`;
    }
    
    // Display available sizes on the card
    const sizesList = Array.isArray(p.sizes) ? p.sizes : [];
    const stock = p.stock || sizesList.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
    const availSizes = Object.entries(stock)
      .filter(([size, qty]) => qty > 0)
      .map(([size]) => size)
      .join(", ");
    const sizeBadge = availSizes ? `<div style="font-size: 0.75rem; color: var(--dark-light); margin-top: 4px;">Sizes: <strong>${availSizes}</strong></div>` : `<div style="font-size: 0.75rem; color: var(--error); margin-top: 4px;"><strong>Hết hàng</strong></div>`;
    const primaryImg = (Array.isArray(p.images) && p.images[0]) ? p.images[0] : "";
    
    return `
      <div class="product-card" data-id="${p.id}">
        <div class="product-card-img-wrap">
          <img class="product-card-img" src="${primaryImg}" alt="${p.name || ""}">
          ${badgeHtml}
          <div class="product-card-actions">
            <button class="btn btn-primary btn-sm btn-quick-view" data-id="${p.id}">Xem Chi Tiết</button>
          </div>
        </div>
        <div class="product-card-info">
          <span class="product-card-category">${p.category}</span>
          <h4 class="product-card-title">${p.name}</h4>
          ${priceHtml}
          ${sizeBadge}
        </div>
      </div>
    `;
  }).join("");

  // Bind detail triggers
  container.querySelectorAll(".product-card").forEach(card => {
    card.addEventListener("click", (e) => {
      // Don't trigger if clicked on the quick view button itself
      if (e.target.classList.contains("btn-quick-view")) return;
      const pid = card.getAttribute("data-id");
      showProductDetail(pid);
    });
  });

  container.querySelectorAll(".btn-quick-view").forEach(btn => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-id");
      showProductDetail(pid);
    });
  });

  // Render Home Pagination Controls
  renderPaginationHelper(
    paginationContainer,
    state.currentPage,
    totalPages,
    totalProducts,
    (newPage) => {
      state.currentPage = newPage;
      renderHomeProducts();
      const gridTitle = document.querySelector("#view-home .filter-bar");
      if (gridTitle) gridTitle.scrollIntoView({ behavior: "smooth" });
    }
  );
}

// Listen to Home searches
document.getElementById("search-input").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  state.currentPage = 1;
  renderHomeProducts();
});

document.getElementById("sort-select").addEventListener("change", (e) => {
  state.sortOption = e.target.value;
  state.currentPage = 1;
  renderHomeProducts();
});

// Initialize Categories once
renderCategoriesBar();
renderHomeProducts();

// ==========================================================================
// VIEW 2: PRODUCT DETAIL PAGE
// ==========================================================================

let detailState = {
  selectedSize: null,
  quantity: 1,
  currentImgIndex: 0
};

function showProductDetail(productId) {
  const product = db.getProducts().find(p => p.id === productId);
  if (!product) return;

  // Reset detail state
  detailState.selectedSize = null;
  detailState.quantity = 1;
  detailState.currentImgIndex = 0;

  // Update Breadcrumb
  document.getElementById("detail-breadcrumb-active").innerText = product.name;

  // Switch view
  navigateTo("product-detail");

  const container = document.getElementById("product-detail-content");
  const hasSale = product.isSale && product.salePrice && product.salePrice < product.price;
  const effectivePrice = hasSale ? product.salePrice : product.price;
  const priceFormatted = new Intl.NumberFormat('vi-VN').format(product.price) + " đ";

  let priceDetailHtml = `<div class="product-specs-price">${priceFormatted}</div>`;
  if (hasSale) {
    const salePriceF = new Intl.NumberFormat('vi-VN').format(product.salePrice) + " đ";
    const discountPercent = Math.round((1 - (product.salePrice / product.price)) * 100);
    priceDetailHtml = `
      <div class="product-specs-price" style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 20px;">
        <span style="color: var(--error); font-size: 1.8rem; font-weight: 700;">${salePriceF}</span>
        <span style="color: var(--dark-light); text-decoration: line-through; font-size: 1.2rem; font-weight: normal;">${priceFormatted}</span>
        <span class="badge badge-error" style="font-size: 0.8rem; font-weight: 700;">🔥 SALE -${discountPercent}%</span>
      </div>
    `;
  }

  // Thumbnails html
  const thumbsHtml = product.images.map((img, index) => `
    <img src="${img}" class="gallery-thumb ${index === 0 ? 'active' : ''}" data-index="${index}" alt="Thumbnail">
  `).join("");

  // Sizes button html
  const stock = product.stock || product.sizes.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
  const sizesHtml = Object.entries(stock).map(([size, qty]) => {
    if (qty > 0) {
      return `<button class="size-btn" data-size="${size}">${size} <small style="display:block; font-size:0.6rem; color:var(--dark-light); font-weight:normal;">(${qty})</small></button>`;
    } else {
      return `<button class="size-btn out-of-stock" disabled title="Hết hàng" style="opacity: 0.5; background-color: #f1f1f1; cursor: not-allowed; text-decoration: line-through;">${size}</button>`;
    }
  }).join("");

  container.innerHTML = `
    <!-- Gallery Column (Trái) -->
    <div class="product-gallery">
      <div class="gallery-main-wrap">
        <img class="gallery-main-img" id="detail-main-img" src="${product.images[0]}" alt="${product.name}">
        <button class="gallery-zoom-btn" id="btn-zoom-main-img" aria-label="Phóng to">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:20px;height:20px;">
            <polyline points="15 3 21 3 21 9M9 21 3 21 3 15M21 3 10 14"/>
          </svg>
        </button>
      </div>
      <div class="gallery-thumbs" id="detail-thumbs-wrap">
        ${thumbsHtml}
      </div>
    </div>

    <!-- Specs Column (Phải) -->
    <div class="product-specs">
      <span class="product-specs-brand">Đẹp & Thơm Boutique</span>
      <h2 class="product-specs-title">${product.name}</h2>
      
      <div class="product-specs-meta">
        <span>Mã SP: <strong>${product.sku}</strong></span>
        <span>•</span>
        <span>Phân loại: <strong>${product.category}</strong></span>
      </div>

      ${priceDetailHtml}

      <!-- Size select -->
      <div class="form-group">
        <div class="specs-option-title">
          <span>KÍCH THƯỚC:</span>
          <button class="size-chart-link" id="btn-detail-size-chart">Bảng size</button>
        </div>
        <div class="size-selector" id="detail-sizes-wrap">
          ${sizesHtml}
        </div>
      </div>

      <!-- Qty and actions -->
      <div class="qty-buy-row">
        <div class="qty-selector">
          <button class="qty-btn" id="btn-qty-minus">-</button>
          <input type="text" class="qty-input" id="detail-qty-input" value="1" readonly>
          <button class="qty-btn" id="btn-qty-plus">+</button>
        </div>
        
        <button class="btn btn-primary btn-block" id="btn-add-to-cart-submit">
          Thêm Vào Giỏ Hàng
        </button>
      </div>

      <!-- Accordion policies tabs -->
      <div class="specs-accordion">
        
        <!-- Accordion 1 -->
        <div class="accordion-item active" id="acc-item-desc">
          <button class="accordion-header">
            MÔ TẢ SẢN PHẨM
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <div class="accordion-content">
            <p style="white-space: pre-line;">${product.desc}</p>
          </div>
        </div>

        <!-- Accordion 2 -->
        <div class="accordion-item" id="acc-item-exchange">
          <button class="accordion-header">
            QUY ĐỊNH ĐỔI TRẢ
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <div class="accordion-content">
            <p>1. Đẹp và Thơm hỗ trợ đổi size hoặc đổi mẫu khác trong vòng <strong>7 ngày</strong> kể từ khi khách nhận hàng thành công.<br>
            2. Sản phẩm đổi trả phải còn nguyên nhãn mác, chưa qua giặt ủi, không bẩn hay hư hỏng.<br>
            3. Trường hợp lỗi do nhà sản xuất (tuột chỉ, lỗi vải), shop chịu toàn bộ chi phí vận chuyển thu hồi đổi trả.<br>
            4. Quý khách vui lòng cung cấp video khui hàng (unboxing) để được giải quyết nhanh nhất khi có sự cố phát sinh.<br>
            5. Không áp dụng đổi trả với các sản phẩm trong chương trình xả kho hoặc giảm giá sâu trên 50% (trừ lỗi từ phía sản xuất).<br>
            6. Địa chỉ gửi hàng đổi trả: Vui lòng gửi về văn phòng chính tại Số 10, đường Tạ Quang Bửu, Quận Hai Bà Trưng, Hà Nội. Hotline hỗ trợ: 0987.654.321.</p>
          </div>
        </div>

      </div>
    </div>
  `;

  // Bind Detail gallery thumb click
  const thumbImgs = container.querySelectorAll(".gallery-thumb");
  const mainImg = document.getElementById("detail-main-img");
  thumbImgs.forEach(thumb => {
    thumb.addEventListener("click", () => {
      thumbImgs.forEach(t => t.classList.remove("active"));
      thumb.classList.add("active");
      const idx = parseInt(thumb.getAttribute("data-index"));
      detailState.currentImgIndex = idx;
      mainImg.src = product.images[idx];
    });
  });

  // Zoom Button event
  document.getElementById("btn-zoom-main-img").addEventListener("click", () => {
    alert("Hiển thị ảnh kích thước lớn: " + product.images[detailState.currentImgIndex]);
  });

  // Size buttons clicks
  const sizeBtns = container.querySelectorAll(".size-btn");
  sizeBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      sizeBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      detailState.selectedSize = btn.getAttribute("data-size");
    });
  });

  // Size chart guide modal trigger
  document.getElementById("btn-detail-size-chart").addEventListener("click", () => {
    openSizeChartModal();
  });

  // Qty buttons logic
  const qtyInput = document.getElementById("detail-qty-input");
  document.getElementById("btn-qty-minus").addEventListener("click", () => {
    if (detailState.quantity > 1) {
      detailState.quantity--;
      qtyInput.value = detailState.quantity;
    }
  });
  document.getElementById("btn-qty-plus").addEventListener("click", () => {
    detailState.quantity++;
    qtyInput.value = detailState.quantity;
  });

  // Accordions opening logic
  container.querySelectorAll(".accordion-header").forEach(header => {
    header.addEventListener("click", () => {
      const item = header.parentElement;
      item.classList.toggle("active");
    });
  });

  // Add to cart click
  document.getElementById("btn-add-to-cart-submit").addEventListener("click", () => {
    if (!detailState.selectedSize) {
      // Vibrate size options visually
      const sizeWrap = document.getElementById("detail-sizes-wrap");
      sizeWrap.style.animation = "fadeInUp 0.15s ease-in-out 3";
      setTimeout(() => sizeWrap.style.animation = "", 450);
      alert("Vui lòng chọn Kích thước (Size) trước khi thêm vào giỏ!");
      return;
    }

    // Check available stock
    const currentStock = product.stock || product.sizes.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
    const availStock = currentStock[detailState.selectedSize] || 0;
    if (detailState.quantity > availStock) {
      alert(`Rất tiếc, số lượng sản phẩm size ${detailState.selectedSize} trong kho chỉ còn lại ${availStock} chiếc.`);
      return;
    }

    const activeProductObj = {
      ...product,
      price: effectivePrice
    };
    addToCart(activeProductObj, detailState.selectedSize, detailState.quantity);
  });
}

// ==========================================================================
// CART & CHECKOUT SYSTEMS
// ==========================================================================

function updateCartBadge() {
  const cart = db.getCart();
  const count = cart.reduce((total, item) => total + item.qty, 0);
  document.getElementById("cart-badge-count").innerText = count;
}

// Initialize Badge count
updateCartBadge();

function addToCart(product, size, qty) {
  let cart = db.getCart();
  
  // Check if item already exists in cart with same size
  const existingIdx = cart.findIndex(item => item.product.id === product.id && item.size === size);
  
  if (existingIdx > -1) {
    cart[existingIdx].qty += qty;
  } else {
    cart.push({ product, size, qty });
  }

  db.saveCart(cart);
  updateCartBadge();
  
  // Show confirmation alert
  if (confirm("Đã thêm sản phẩm vào giỏ hàng thành công! Bạn có muốn mở giỏ hàng ngay không?")) {
    navigateTo("cart");
  }
}

function removeFromCart(index) {
  let cart = db.getCart();
  cart.splice(index, 1);
  db.saveCart(cart);
  updateCartBadge();
  renderCartFlow();
}

function updateCartQty(index, newQty) {
  let cart = db.getCart();
  if (newQty < 1) return;
  cart[index].qty = newQty;
  db.saveCart(cart);
  updateCartBadge();
  renderCartFlow();
}

// Checkout Flows rendering
function renderCartFlow() {
  const cart = db.getCart();
  
  // Update Steps layouts visibility
  const step = state.checkoutState.step;
  document.getElementById("checkout-step-1-content").style.display = (step === 1) ? "block" : "none";
  document.getElementById("checkout-step-2-content").style.display = (step === 2) ? "block" : "none";
  document.getElementById("checkout-step-3-content").style.display = (step === 3) ? "block" : "none";
  document.getElementById("checkout-success-view").style.display = "none";
  document.getElementById("checkout-main-content").style.display = "grid";

  // Step Indicators Class bindings
  for (let i = 1; i <= 3; i++) {
    const indicator = document.getElementById(`step-indicator-${i}`);
    if (i < step) {
      indicator.className = "step-indicator completed";
    } else if (i === step) {
      indicator.className = "step-indicator active";
    } else {
      indicator.className = "step-indicator";
    }
  }

  // Draw separator lines states
  if (step >= 2) document.getElementById("step-separator-1").classList.add("completed");
  else document.getElementById("step-separator-1").classList.remove("completed");
  
  if (step >= 3) document.getElementById("step-separator-2").classList.add("completed");
  else document.getElementById("step-separator-2").classList.remove("completed");

  // RENDER STEP 1: Cart Items List
  const itemsContainer = document.getElementById("checkout-cart-items-list");
  const nextToStep2Btn = document.getElementById("btn-go-to-step-2");

  if (cart.length === 0) {
    itemsContainer.innerHTML = `
      <div style="text-align:center; padding: 40px 0; color:var(--dark-light);">
        <p>Giỏ hàng của bạn đang trống.</p>
      </div>
    `;
    nextToStep2Btn.disabled = true;
  } else {
    nextToStep2Btn.disabled = false;
    itemsContainer.innerHTML = cart.map((item, idx) => {
      const priceF = new Intl.NumberFormat('vi-VN').format(item.product.price) + " đ";
      const totalF = new Intl.NumberFormat('vi-VN').format(item.product.price * item.qty) + " đ";
      return `
        <div class="cart-item">
          <img src="${item.product.images[0]}" class="cart-item-img" alt="${item.product.name}">
          <div class="cart-item-details">
            <h5 class="cart-item-name">${item.product.name}</h5>
            <span class="cart-item-size">Size: ${item.size}</span>
            <div class="cart-item-prices">
              <span class="cart-item-price">${priceF}</span>
            </div>
          </div>
          <div class="cart-item-actions">
            <!-- Quantity controls -->
            <div class="qty-selector" style="height: 36px;">
              <button class="qty-btn cart-qty-minus" data-idx="${idx}">-</button>
              <input type="text" class="qty-input" value="${item.qty}" readonly style="width: 30px;">
              <button class="qty-btn cart-qty-plus" data-idx="${idx}">+</button>
            </div>
            <button class="cart-item-remove" data-idx="${idx}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:14px;height:14px;"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              Xóa
            </button>
          </div>
        </div>
      `;
    }).join("");

    // Bind event handlers for Cart
    itemsContainer.querySelectorAll(".cart-qty-minus").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"));
        updateCartQty(idx, cart[idx].qty - 1);
      });
    });
    itemsContainer.querySelectorAll(".cart-qty-plus").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"));
        updateCartQty(idx, cart[idx].qty + 1);
      });
    });
    itemsContainer.querySelectorAll(".cart-item-remove").forEach(btn => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"));
        removeFromCart(idx);
      });
    });
  }

// ==========================================================================
// VIETNAM PROVINCES CITY DROPDOWN HELPER
// ==========================================================================

const ALL_VIETNAM_PROVINCES = [
  "TP. Hồ Chí Minh", "Hà Nội", "Đà Nẵng", "Hải Phòng", "Cần Thơ",
  "An Giang", "Bà Rịa - Vũng Tàu", "Bắc Giang", "Bắc Kạn", "Bạc Liêu", "Bắc Ninh", "Bến Tre", "Bình Định", "Bình Dương", "Bình Phước", "Bình Thuận", "Cà Mau", "Cao Bằng", "Đắk Lắk", "Đắk Nông", "Điện Biên", "Đồng Nai", "Đồng Tháp", "Gia Lai", "Hà Giang", "Hà Nam", "Hà Tĩnh", "Hải Dương", "Hậu Giang", "Hòa Bình", "Hưng Yên", "Khánh Hòa", "Kiên Giang", "Kon Tum", "Lai Châu", "Lâm Đồng", "Lạng Sơn", "Lào Cai", "Long An", "Nam Định", "Nghệ An", "Ninh Bình", "Ninh Thuận", "Phú Thọ", "Phú Yên", "Quảng Bình", "Quảng Nam", "Quảng Ngãi", "Quảng Ninh", "Quảng Trị", "Sóc Trăng", "Sơn La", "Tây Ninh", "Thái Bình", "Thái Nguyên", "Thanh Hóa", "Thừa Thiên Huế", "Tiền Giang", "Trà Vinh", "Tuyên Quang", "Vĩnh Long", "Vĩnh Phúc", "Yên Bái"
];

function initCheckoutCityDropdown() {
  const citySelect = document.getElementById("checkout-city");
  if (!citySelect) return;
  if (citySelect.options.length <= 1) {
    citySelect.innerHTML = `<option value="">-- Chọn Tỉnh / Thành phố --</option>` +
      ALL_VIETNAM_PROVINCES.map(city => `<option value="${city}">${city}</option>`).join("");
  }
}

  // RENDER STEP 2 Guest Checkout Notice & Location Dropdowns
  if (step === 2) {
    initCheckoutCityDropdown();

    const guestNotice = document.getElementById("checkout-guest-notice");
    const guestNoticeText = document.getElementById("checkout-guest-notice-text");
    if (guestNotice && guestNoticeText) {
      if (state.currentUser) {
        guestNoticeText.innerHTML = `Bạn đang đặt hàng bằng tài khoản thành viên: <strong>${state.currentUser.name} (${state.currentUser.email})</strong>.`;
      } else {
        guestNoticeText.innerHTML = `Bạn đang mua hàng với tư cách <strong>Khách vãng lai</strong> (không cần đăng nhập). Bạn có thể <a href="#" id="checkout-login-link" style="color: var(--primary-hover); font-weight: 600; text-decoration: underline;">Đăng nhập / Đăng ký</a> để thanh toán bằng tài khoản thành viên.`;
        
        const loginLink = document.getElementById("checkout-login-link");
        if (loginLink) {
          loginLink.addEventListener("click", (e) => {
            e.preventDefault();
            openAuthModal();
          });
        }
      }
    }
  }

  // RENDER RIGHT SIDEBAR: Order Calculations Summary
  renderOrderCalculations();
}

function renderOrderCalculations() {
  const cart = db.getCart();
  
  // Sidebar items preview
  const previewContainer = document.getElementById("checkout-summary-items-mini");
  previewContainer.innerHTML = cart.map(item => `
    <div class="summary-item-mini">
      <img src="${item.product.images[0]}" alt="${item.product.name}">
      <div>
        <div class="summary-item-mini-name">${item.product.name}</div>
        <div class="summary-item-mini-meta">Size: ${item.size} x ${item.qty}</div>
      </div>
      <span class="summary-item-mini-price">${new Intl.NumberFormat('vi-VN').format(item.product.price * item.qty)} đ</span>
    </div>
  `).join("");

  const subtotal = cart.reduce((total, item) => total + (item.product.price * item.qty), 0);
  
  // Calculate Shipping (Free standard if subtotal >= 500.000)
  let shippingCost = 0;
  if (state.checkoutState.shippingType === "express") {
    shippingCost = 30000;
  } else {
    // standard shipping
    shippingCost = (subtotal >= 500000 || subtotal === 0) ? 0 : 25000;
  }
  state.checkoutState.shippingCost = shippingCost;

  // Calculate Discount
  let discountValue = 0;
  const coupon = state.checkoutState.appliedCoupon;
  if (coupon) {
    discountValue = Math.round(subtotal * (coupon.discount / 100));
  }
  state.checkoutState.discountValue = discountValue;

  const total = subtotal + shippingCost - discountValue;

  // Render to DOM
  document.getElementById("summary-subtotal").innerText = new Intl.NumberFormat('vi-VN').format(subtotal) + " đ";
  document.getElementById("summary-shipping").innerText = shippingCost === 0 ? "MIỄN PHÍ" : new Intl.NumberFormat('vi-VN').format(shippingCost) + " đ";
  
  const discountRow = document.getElementById("summary-discount-row");
  if (coupon) {
    discountRow.style.display = "flex";
    document.getElementById("summary-discount-code").innerText = coupon.code;
    document.getElementById("summary-discount-value").innerText = "-" + new Intl.NumberFormat('vi-VN').format(discountValue) + " đ";
  } else {
    discountRow.style.display = "none";
  }

  document.getElementById("summary-total").innerText = new Intl.NumberFormat('vi-VN').format(total) + " đ";
}

// STEP 1 navigation button
document.getElementById("btn-go-to-step-2").addEventListener("click", () => {
  // Pre-fill email and phone if logged-in customer
  if (state.currentUser && state.currentUser.role === "customer") {
    document.getElementById("checkout-email").value = state.currentUser.email;
    if (state.currentUser.phone) {
      document.getElementById("checkout-phone").value = state.currentUser.phone;
    }
    
    // Autofill name if possible
    const nameParts = state.currentUser.name.split(" ");
    if (nameParts.length > 1) {
      document.getElementById("checkout-firstname").value = nameParts[0];
      document.getElementById("checkout-lastname").value = nameParts.slice(1).join(" ");
    } else {
      document.getElementById("checkout-lastname").value = state.currentUser.name;
    }
  }
  
  state.checkoutState.step = 2;
  renderCartFlow();
});

// STEP 2 Back button
document.getElementById("btn-back-to-step-1").addEventListener("click", () => {
  state.checkoutState.step = 1;
  renderCartFlow();
});

// Shipping option cards selection click
document.querySelectorAll(".shipping-option-card").forEach(card => {
  card.addEventListener("click", () => {
    document.querySelectorAll(".shipping-option-card").forEach(c => c.classList.remove("active"));
    card.classList.add("active");
    state.checkoutState.shippingType = card.getAttribute("data-ship-type");
    renderCartFlow();
  });
});

// STEP 2 Submit Form (Go to step 3)
document.getElementById("shipping-info-form").addEventListener("submit", (e) => {
  e.preventDefault();
  
  // Set mock banking QR info
  const cart = db.getCart();
  const subtotal = cart.reduce((total, item) => total + (item.product.price * item.qty), 0);
  const total = subtotal + state.checkoutState.shippingCost - state.checkoutState.discountValue;
  const tempOrderCode = "DVT" + Math.floor(100000 + Math.random() * 900000);
  
  // Live Dynamic VietQR API
  const qrImage = document.getElementById("checkout-qr-img");
  qrImage.src = `https://img.vietqr.io/image/vietcombank-0123456789-compact2.jpg?amount=${total}&addInfo=${tempOrderCode}&accountName=DEP%20VA%20THOM%20BOUTIQUE`;
  document.getElementById("checkout-qr-memo").innerText = tempOrderCode;

  state.checkoutState.step = 3;
  renderCartFlow();
});

// STEP 3 Back button
document.getElementById("btn-back-to-step-2").addEventListener("click", () => {
  state.checkoutState.step = 2;
  renderCartFlow();
});

// Payment method card click selection
document.querySelectorAll(".payment-method-card").forEach(card => {
  card.addEventListener("click", () => {
    document.querySelectorAll(".payment-method-card").forEach(c => c.classList.remove("active"));
    card.classList.add("active");
    
    // Toggle radio input inside
    const radio = card.querySelector('input[type="radio"]');
    radio.checked = true;
  });
});

// Apply Coupon code logic
document.getElementById("btn-apply-coupon").addEventListener("click", () => {
  const code = document.getElementById("checkout-coupon-input").value.trim().toUpperCase();
  const msgBox = document.getElementById("checkout-coupon-message");
  
  if (!code) {
    msgBox.className = "coupon-applied-msg";
    msgBox.style.color = "var(--error)";
    msgBox.innerText = "Vui lòng nhập mã giảm giá.";
    return;
  }

  // 1. Check if coupon code exists in global list
  const coupons = db.getVouchers();
  const matched = coupons.find(c => c.code === code);
  
  if (!matched) {
    msgBox.className = "coupon-applied-msg";
    msgBox.style.color = "var(--error)";
    msgBox.innerText = "Mã giảm giá không tồn tại.";
    state.checkoutState.appliedCoupon = null;
    renderCartFlow();
    return;
  }

  // 2. Check if coupon is expired
  if (isVoucherExpired(matched)) {
    msgBox.className = "coupon-applied-msg";
    msgBox.style.color = "var(--error)";
    msgBox.innerText = `Mã giảm giá ${matched.code} đã hết hạn sử dụng! (Hạn dùng: ${matched.expiryDate})`;
    state.checkoutState.appliedCoupon = null;
    renderCartFlow();
    return;
  }

  // 3. If customer is logged-in, check if they own this coupon and if it's already used
  if (state.currentUser && state.currentUser.role === "customer") {
    // Reload user record
    const userRec = db.getUsers().find(u => u.email === state.currentUser.email);
    const userVoucher = userRec && userRec.vouchers ? userRec.vouchers.find(v => v.code === code) : null;
    
    if (!userVoucher) {
      msgBox.className = "coupon-applied-msg";
      msgBox.style.color = "var(--error)";
      msgBox.innerText = "Tài khoản của bạn chưa nhận được mã giảm giá này.";
      state.checkoutState.appliedCoupon = null;
      renderCartFlow();
      return;
    }

    if (userVoucher.used) {
      msgBox.className = "coupon-applied-msg";
      msgBox.style.color = "var(--error)";
      msgBox.innerText = `Mã giảm giá ${code} này đã được bạn sử dụng cho đơn hàng trước.`;
      state.checkoutState.appliedCoupon = null;
      renderCartFlow();
      return;
    }
  }

  // Success
  state.checkoutState.appliedCoupon = matched;
  msgBox.className = "coupon-applied-msg";
  msgBox.style.color = "var(--success)";
  msgBox.innerText = `Áp dụng thành công mã ${matched.code} giảm giá ${matched.discount}%!`;
  renderCartFlow();
});

// STEP 3 Confirm Submit Order
document.getElementById("btn-submit-order").addEventListener("click", () => {
  const cart = db.getCart();
  if (cart.length === 0) {
    alert("Giỏ hàng của bạn đang trống! Vui lòng thêm sản phẩm vào giỏ trước khi đặt hàng.");
    return;
  }

  try {
    const email = document.getElementById("checkout-email").value;
    const firstName = document.getElementById("checkout-firstname").value;
    const lastName = document.getElementById("checkout-lastname").value;
    const phone = document.getElementById("checkout-phone").value;
    const city = document.getElementById("checkout-city").value;
    const address = document.getElementById("checkout-address").value;
    
    const activePaymentCard = document.querySelector('.payment-method-card.active');
    if (!activePaymentCard) {
      alert("Vui lòng chọn phương thức thanh toán!");
      return;
    }
    const paymentMethod = activePaymentCard.getAttribute("data-pay-method");
    const tempOrderCode = document.getElementById("checkout-qr-memo").innerText || "DVT" + Math.floor(100000 + Math.random() * 900000);

    const subtotal = cart.reduce((total, item) => total + (item.product.price * item.qty), 0);
    const discount = state.checkoutState.discountValue;
    const shipping = state.checkoutState.shippingCost;
    const total = subtotal + shipping - discount;
    const appliedCode = state.checkoutState.appliedCoupon ? state.checkoutState.appliedCoupon.code : null;

    // Build order object
    const newOrder = {
      code: tempOrderCode,
      customer: `${firstName} ${lastName}`,
      email: email,
      accountEmail: state.currentUser ? state.currentUser.email : null,
      phone: phone,
      address: `${address}, ${city}`,
      city: city,
      appliedVoucherCode: appliedCode,
      products: cart.map(item => ({
        name: item.product.name,
        price: item.product.price,
        size: item.size,
        qty: item.qty
      })),
      subtotal: subtotal,
      shippingCost: shipping,
      discount: discount,
      total: total,
      paymentMethod: paymentMethod,
      status: "Đang xử lý",
      date: new Date().toISOString().split('T')[0]
    };

    // 1. Save order to DB
    let orders = db.getOrders() || [];
    orders.push(newOrder);
    db.saveOrders(orders);

    // 1b. Mark voucher as USED for customer in DB
    if (appliedCode) {
      const targetUserEmail = state.currentUser ? state.currentUser.email : email;
      let users = db.getUsers();
      let targetUser = users.find(u => u.email === targetUserEmail);
      if (targetUser && targetUser.vouchers) {
        let v = targetUser.vouchers.find(item => item.code === appliedCode);
        if (v) {
          v.used = true;
          v.usedOrderCode = tempOrderCode;
          db.saveUsers(users);

          if (state.currentUser && state.currentUser.email === targetUserEmail) {
            sessionStorage.setItem("currentUser", JSON.stringify(targetUser));
            state.currentUser = targetUser;
          }
        }
      }
    }

    // 2. Increment sales stats and subtract size stock for each product
    let products = db.getProducts() || [];
    cart.forEach(item => {
      const prodIdx = products.findIndex(p => p.id === item.product.id);
      if (prodIdx > -1) {
        // Increment sales
        products[prodIdx].sales = (products[prodIdx].sales || 0) + item.qty;

        // Subtract size stock
        const currentStock = products[prodIdx].stock || products[prodIdx].sizes.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
        if (currentStock[item.size] !== undefined) {
          currentStock[item.size] = Math.max(0, currentStock[item.size] - item.qty);
        }

        // Update sizes array to exclude sizes that ran out of stock
        const newSizes = [];
        Object.entries(currentStock).forEach(([size, qty]) => {
          if (qty > 0) newSizes.push(size);
        });

        products[prodIdx].stock = currentStock;
        products[prodIdx].sizes = newSizes;

        apiPutProduct(products[prodIdx].id, {
          sales: products[prodIdx].sales,
          stock: currentStock,
          sizes: newSizes
        });
      }
    });
    db.saveProducts(products, true);

    // 3. Clear cart
    db.saveCart([]);
    updateCartBadge();

    // 4. Update Success UI View
    document.getElementById("success-order-code").innerText = tempOrderCode;
    
    // Add detailed order summary inside the success view
    const successDetailsContainer = document.getElementById("success-order-details");
    if (successDetailsContainer) {
      const paymentMethodText = paymentMethod === "BANK" ? "Chuyển khoản ngân hàng (QR Code)" : "Thanh toán khi nhận hàng (COD)";
      successDetailsContainer.innerHTML = `
        <div style="margin-top: 15px; text-align: left; background-color: var(--light); padding: 18px; border-radius: var(--radius-md); border: 1px dashed var(--border);">
          <h5 style="font-family: var(--font-title); font-size: 1.1rem; margin-bottom: 12px; color: var(--dark); border-bottom: 1px solid var(--border); padding-bottom: 8px;">Thông Tin Nhận Hàng & Thanh Toán:</h5>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Người nhận:</strong> ${firstName} ${lastName}</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Số điện thoại:</strong> ${phone}</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Email:</strong> ${email}</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Địa chỉ:</strong> ${address}, ${ward}, ${district}, ${city}</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Thanh toán:</strong> ${paymentMethodText}</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Tổng tiền sản phẩm:</strong> ${new Intl.NumberFormat('vi-VN').format(subtotal)} đ</p>
          <p style="margin-bottom: 6px; font-size: 0.9rem; color: var(--dark-light);"><strong>Phí vận chuyển:</strong> ${shipping === 0 ? "Miễn phí" : new Intl.NumberFormat('vi-VN').format(shipping) + " đ"}</p>
          <p style="margin-bottom: 8px; font-size: 0.9rem; color: var(--error);"><strong>Giảm giá:</strong> -${new Intl.NumberFormat('vi-VN').format(discount)} đ</p>
          <p style="margin-bottom: 0; font-size: 1rem; border-top: 1px dashed var(--border); padding-top: 8px; color: var(--dark);"><strong>Tổng thanh toán:</strong> <strong style="color: var(--primary-hover); font-size: 1.15rem;">${new Intl.NumberFormat('vi-VN').format(total)} đ</strong></p>
        </div>
      `;
    }

    document.getElementById("checkout-main-content").style.display = "none";
    document.getElementById("checkout-success-view").style.display = "block";
    
    // Alert user about successful placement
    alert(`Đặt hàng thành công! Mã đơn hàng của bạn là: ${tempOrderCode}. Cảm ơn bạn đã lựa chọn Đẹp và Thơm Boutique.`);
    
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    console.error("Lỗi khi đặt hàng:", error);
    alert("Không thể đặt hàng do có lỗi kỹ thuật xảy ra: " + error.message);
  }
});

document.getElementById("btn-success-back-to-shop").addEventListener("click", () => {
  navigateTo("home");
});

// ==========================================================================
// VIEW 5: BLOG PAGE (FACEBOOK POSTS SIMULATION)
// ==========================================================================

function renderBlogFeed() {
  const container = document.getElementById("blog-feed-container");
  if (!container) return;
  const posts = db.getPosts();

  // Create a copy and reverse to show latest first
  let postsCopy = [...posts];
  postsCopy.reverse();

  if (postsCopy.length === 0) {
    container.innerHTML = `
      <div style="grid-column: 1/-1; text-align: center; padding: 40px 0; color: var(--dark-light);">
        Chưa có bài viết nào được chia sẻ.
      </div>
    `;
    return;
  }

  container.innerHTML = postsCopy.map(post => `
    <article class="blog-article-card" id="${post.id}">
      <div class="blog-article-img-wrap">
        <img src="${post.image}" class="blog-article-img" alt="${post.title}">
      </div>
      <div class="blog-article-body">
        <span class="blog-article-meta">Đăng ngày: ${post.date} | Bởi: ${post.author}</span>
        <h4 class="blog-article-title">${post.title}</h4>
        <p class="blog-article-excerpt">${post.desc}</p>
        <button class="blog-article-btn btn-read-article" data-id="${post.id}" type="button">
          Đọc bài viết &rarr;
        </button>
      </div>
    </article>
  `).join("");

  // Bind article read clicks
  container.querySelectorAll(".btn-read-article").forEach(btn => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-id");
      readBlogPost(pid);
    });
  });
}

function readBlogPost(id) {
  const post = db.getPosts().find(p => p.id === id);
  if (!post) return;

  document.getElementById("read-blog-title").innerText = post.title;
  document.getElementById("read-blog-img").src = post.image;
  document.getElementById("read-blog-meta").innerText = `Đăng ngày: ${post.date} | Tác giả: ${post.author}`;
  document.getElementById("read-blog-content").innerText = post.content;

  document.getElementById("modal-read-blog").classList.add("show");
}

// Bind close button for read blog post modal
document.getElementById("btn-close-read-blog").addEventListener("click", () => {
  document.getElementById("modal-read-blog").classList.remove("show");
});

// ==========================================================================
// VIEW 6: CUSTOMER PROFILE & VOUCHER WALLET
// ==========================================================================

// Tabs internal triggers inside profile page
document.getElementById("btn-profile-tab-vouchers").addEventListener("click", () => {
  document.getElementById("btn-profile-tab-vouchers").classList.add("active");
  document.getElementById("btn-profile-tab-history").classList.remove("active");
  
  document.getElementById("profile-tab-vouchers-content").style.display = "block";
  document.getElementById("profile-tab-history-content").style.display = "none";
});

document.getElementById("btn-profile-tab-history").addEventListener("click", () => {
  document.getElementById("btn-profile-tab-vouchers").classList.remove("active");
  document.getElementById("btn-profile-tab-history").classList.add("active");
  
  document.getElementById("profile-tab-vouchers-content").style.display = "none";
  document.getElementById("profile-tab-history-content").style.display = "block";
  
  renderProfileOrderHistory();
});

function renderProfileView() {
  if (!state.currentUser) return;

  // Header card info
  document.getElementById("profile-card-name").innerText = state.currentUser.name;
  document.getElementById("profile-avatar-char").innerText = state.currentUser.name.charAt(0).toUpperCase();

  // Draw vouchers list
  const container = document.getElementById("profile-vouchers-container");
  
  // Reload current user from localstorage for latest voucher wallet updates
  const users = db.getUsers();
  const me = users.find(u => u.email === state.currentUser.email);
  
  if (!me || !me.vouchers || me.vouchers.length === 0) {
    container.innerHTML = `
      <div style="grid-column: span 2; text-align: center; padding: 20px 0; color: var(--dark-light);">
        Bạn chưa nhận được mã voucher dịp lễ nào. Đăng ký sớm và theo dõi tin nhắn của shop nhé!
      </div>
    `;
  } else {
    container.innerHTML = me.vouchers.map(v => {
      const expired = isVoucherExpired(v);
      const used = v.used === true;

      let badgeHtml = `<span style="background: #28a745; color: #fff; padding: 2px 6px; border-radius: 4px; font-size: 0.7rem; font-weight: 600; margin-left: 6px;">CÒN HẠN</span>`;
      if (used) {
        badgeHtml = `<span style="background: #6c757d; color: #fff; padding: 2px 6px; border-radius: 4px; font-size: 0.7rem; font-weight: 600; margin-left: 6px;">ĐÃ SỬ DỤNG</span>`;
      } else if (expired) {
        badgeHtml = `<span style="background: #dc3545; color: #fff; padding: 2px 6px; border-radius: 4px; font-size: 0.7rem; font-weight: 600; margin-left: 6px;">ĐÃ HẾT HẠN</span>`;
      }

      const expiryText = v.expiryDate ? `<div style="font-size: 0.75rem; color: var(--dark-light); margin-top: 4px;">Hạn sử dụng: <strong>${v.expiryDate}</strong></div>` : '';
      
      let buttonHtml = `<button class="voucher-copy-btn" data-code="${v.code}">SAO CHÉP</button>`;
      if (used) {
        buttonHtml = `<button class="voucher-copy-btn" disabled style="opacity: 0.5; background: #6c757d; cursor: not-allowed;">ĐÃ DÙNG</button>`;
      } else if (expired) {
        buttonHtml = `<button class="voucher-copy-btn" disabled style="opacity: 0.5; background: #dc3545; cursor: not-allowed;">HẾT HẠN</button>`;
      }

      return `
        <div class="voucher-card" style="${(expired || used) ? 'opacity: 0.65; filter: grayscale(50%);' : ''}">
          <div class="voucher-icon-wrap" style="${(expired || used) ? 'background: #ececec; color: #888;' : ''}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
          </div>
          <div class="voucher-details">
            <span class="voucher-code-label">MÃ GIẢM GIÁ ${badgeHtml}</span>
            <span class="voucher-code">${v.code}</span>
            <span class="voucher-desc">${v.desc}</span>
            ${expiryText}
          </div>
          ${buttonHtml}
        </div>
      `;
    }).join("");

    // Bind copy triggers
    container.querySelectorAll(".voucher-copy-btn:not([disabled])").forEach(btn => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-code");
        navigator.clipboard.writeText(code).then(() => {
          btn.innerText = "ĐÃ CHÉP";
          setTimeout(() => btn.innerText = "SAO CHÉP", 2000);
        });
      });
    });
  }
}

function renderProfileOrderHistory() {
  const container = document.getElementById("profile-order-history-list");
  if (!state.currentUser) return;

  const meEmail = (state.currentUser.email || "").toLowerCase();
  const mePhone = (state.currentUser.phone || "").trim();

  const orders = db.getOrders().filter(o => {
    const oAccountEmail = (o.accountEmail || "").toLowerCase();
    const oEmail = (o.email || "").toLowerCase();
    const oPhone = (o.phone || "").trim();

    // 1. If order was placed while logged into an account, match strictly by accountEmail
    if (oAccountEmail) {
      return oAccountEmail === meEmail;
    }

    // 2. If order was placed as guest (no accountEmail), match guest email OR guest phone
    if (oEmail && oEmail === meEmail) return true;
    if (mePhone && oPhone && oPhone === mePhone) return true;

    return false;
  });

  if (orders.length === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="6" class="text-center" style="padding: 24px 0;">Bạn chưa đặt đơn hàng nào.</td>
      </tr>
    `;
    return;
  }

  container.innerHTML = orders.map(order => {
    const prodSummary = order.products.map(p => `${p.name} (x${p.qty})`).join("<br>");
    const totalF = new Intl.NumberFormat('vi-VN').format(order.total) + " đ";
    
    let statusClass = "badge-warning";
    if (order.status === "Đã hoàn thành") statusClass = "badge-success";
    if (order.status === "Đã hủy") statusClass = "badge-error";
    if (order.status === "Đang giao hàng") statusClass = "badge-primary";

    const cancelBtn = order.status === "Đang xử lý" 
      ? `<button class="btn btn-outline btn-sm btn-customer-cancel-order" data-code="${order.code}" style="color: var(--error); border-color: var(--error);">Hủy Đơn</button>`
      : `-`;

    return `
      <tr>
        <td><strong>#${order.code}</strong></td>
        <td>${order.date}</td>
        <td><div style="max-height: 80px; overflow-y:auto; line-height: 1.4;">${prodSummary}</div></td>
        <td><strong>${totalF}</strong></td>
        <td><span class="badge ${statusClass}">${order.status}</span></td>
        <td>${cancelBtn}</td>
      </tr>
    `;
  }).join("");

  // Customer cancel order listener
  container.querySelectorAll(".btn-customer-cancel-order").forEach(btn => {
    btn.addEventListener("click", () => {
      const code = btn.getAttribute("data-code");
      if (confirm(`Bạn có chắc chắn muốn hủy đơn hàng #${code}?`)) {
        cancelCustomerOrder(code);
      }
    });
  });
}

function cancelCustomerOrder(code) {
  let orders = db.getOrders();
  const idx = orders.findIndex(o => o.code === code);
  if (idx > -1) {
    const targetOrder = orders[idx];
    targetOrder.status = "Đã hủy";
    db.saveOrders(orders);

    const wasRefunded = refundVoucherForOrder(targetOrder);
    let refundMsg = wasRefunded ? `\n🎁 Mã giảm giá "${targetOrder.appliedVoucherCode}" đã được hoàn lại vào Ví Voucher của bạn!` : "";
    
    alert(`Đã hủy đơn hàng #${code} thành công!${refundMsg}`);
    renderProfileView();
    renderProfileOrderHistory();
  }
}

// ==========================================================================
// VIEW 7: ADMIN CONTROLS PORTAL
// ==========================================================================

let adminProdSearchQuery = "";
let adminProdCatFilter = "ALL";
let adminProdSaleFilter = "ALL";
let adminProdCurrentPage = 1;
const adminProdItemsPerPage = 8;

function bindAdminProductFilterListeners() {
  const searchInput = document.getElementById("admin-prod-search");
  const catSelect = document.getElementById("admin-prod-filter-cat");
  const saleSelect = document.getElementById("admin-prod-filter-sale");

  if (searchInput && !searchInput.dataset.listenerBound) {
    searchInput.addEventListener("input", (e) => {
      adminProdSearchQuery = e.target.value;
      adminProdCurrentPage = 1;
      renderAdminProductsTable();
    });
    searchInput.dataset.listenerBound = "true";
  }

  if (catSelect && !catSelect.dataset.listenerBound) {
    catSelect.addEventListener("change", (e) => {
      adminProdCatFilter = e.target.value;
      adminProdCurrentPage = 1;
      renderAdminProductsTable();
    });
    catSelect.dataset.listenerBound = "true";
  }

  if (saleSelect && !saleSelect.dataset.listenerBound) {
    saleSelect.addEventListener("change", (e) => {
      adminProdSaleFilter = e.target.value;
      adminProdCurrentPage = 1;
      renderAdminProductsTable();
    });
    saleSelect.dataset.listenerBound = "true";
  }
}

function initAdminPanel() {
  // Bind Admin Sub-tabs switching
  const tabs = document.querySelectorAll(".admin-nav-item");
  const sections = document.querySelectorAll(".admin-panel-section");

  tabs.forEach(tab => {
    if (!tab.dataset.listenerBound) {
      tab.addEventListener("click", () => {
        tabs.forEach(t => t.classList.remove("active"));
        tab.classList.add("active");

        const sectionId = tab.getAttribute("data-tab");
        sections.forEach(sec => {
          if (sec.id === sectionId) sec.classList.add("active");
          else sec.classList.remove("active");
        });

        // reload data inside admin panel
        if (sectionId === "admin-tab-stats") renderAdminStats();
        if (sectionId === "admin-tab-products") renderAdminProductsTable();
        if (sectionId === "admin-tab-orders") renderAdminOrdersTable();
        if (sectionId === "admin-tab-customers") {
          renderAdminCustomersInfo();
          renderAdminVouchersTable();
        }
        if (sectionId === "admin-tab-blog") renderAdminBlogPostsTable();
      });
      tab.dataset.listenerBound = "true";
    }
  });

  bindAdminProductFilterListeners();

  // initial load active section
  const activeTab = document.querySelector(".admin-nav-item.active");
  const activeSectionId = activeTab ? activeTab.getAttribute("data-tab") : "admin-tab-stats";
  if (activeSectionId === "admin-tab-stats") renderAdminStats();
  else if (activeSectionId === "admin-tab-products") renderAdminProductsTable();
  else if (activeSectionId === "admin-tab-orders") renderAdminOrdersTable();
  else if (activeSectionId === "admin-tab-customers") {
    renderAdminCustomersInfo();
    renderAdminVouchersTable();
  }
  else if (activeSectionId === "admin-tab-blog") renderAdminBlogPostsTable();
}

// 1. STATS TAB
function renderAdminStats() {
  const orders = db.getOrders();
  const products = db.getProducts();
  const users = db.getUsers();

  // Active revenue (excluding cancelled orders)
  const revenue = orders
    .filter(o => o.status !== "Đã hủy")
    .reduce((sum, o) => sum + o.total, 0);

  // Products sold sum
  const soldQty = orders
    .filter(o => o.status !== "Đã hủy")
    .reduce((sum, o) => {
      const itemsQty = o.products.reduce((acc, p) => acc + p.qty, 0);
      return sum + itemsQty;
    }, 0);

  const registeredUsersCount = users.filter(u => u.role === "customer").length;

  document.getElementById("stat-total-revenue").innerText = new Intl.NumberFormat('vi-VN').format(revenue) + " đ";
  document.getElementById("stat-total-orders").innerText = orders.length;
  document.getElementById("stat-total-products").innerText = products.length;
  document.getElementById("stat-total-customers").innerText = registeredUsersCount;

  // Best Sellers (sort products by sales count)
  let bestSellers = [...products];
  bestSellers.sort((a, b) => (b.sales || 0) - (a.sales || 0));
  
  const bList = document.getElementById("admin-bestseller-list");
  bList.innerHTML = bestSellers.slice(0, 3).map(p => `
    <tr>
      <td><img class="table-img" src="${p.images[0]}" alt="${p.name}"></td>
      <td><strong>${p.name}</strong></td>
      <td>${new Intl.NumberFormat('vi-VN').format(p.price)} đ</td>
      <td><span class="badge badge-success">${p.sales || 0} Đã bán</span></td>
    </tr>
  `).join("");

  // Bind chart filter once
  const chartFilter = document.getElementById("admin-chart-filter");
  if (chartFilter && !chartFilter.dataset.listenerBound) {
    chartFilter.addEventListener("change", () => {
      renderAdminStatsChart();
    });
    chartFilter.dataset.listenerBound = "true";
  }

  // Render the chart
  renderAdminStatsChart();
}

let adminRevenueChartInstance = null;

function renderAdminStatsChart() {
  const chartCanvas = document.getElementById("admin-revenue-chart");
  if (!chartCanvas) return;

  const filter = document.getElementById("admin-chart-filter").value;
  const orders = (db.getOrders() || []).filter(o => o.status !== "Đã hủy");

  let labels = [];
  let dataPoints = [];
  let labelText = "Doanh thu";

  if (filter === "7days") {
    const dates = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      dates.push(d.toISOString().split("T")[0]);
    }
    labels = dates.map(d => {
      const parts = d.split("-");
      return `${parts[2]}/${parts[1]}`;
    });

    dataPoints = dates.map(dateStr => {
      return orders
        .filter(o => o.date === dateStr)
        .reduce((sum, o) => sum + o.total, 0);
    });
  } else if (filter === "month") {
    const currentYear = new Date().getFullYear().toString();
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = (i + 1).toString().padStart(2, "0");
      return `${currentYear}-${m}`;
    });
    
    labels = Array.from({ length: 12 }, (_, i) => `T${i + 1}`);
    dataPoints = months.map(monthStr => {
      return orders
        .filter(o => o.date && o.date.startsWith(monthStr))
        .reduce((sum, o) => sum + o.total, 0);
    });
  } else if (filter === "year") {
    const yearsSet = new Set();
    orders.forEach(o => {
      if (o.date) {
        const yr = o.date.split("-")[0];
        if (yr) yearsSet.add(yr);
      }
    });
    if (yearsSet.size === 0) {
      yearsSet.add(new Date().getFullYear().toString());
    }
    labels = Array.from(yearsSet).sort();
    dataPoints = labels.map(yrStr => {
      return orders
        .filter(o => o.date && o.date.startsWith(yrStr))
        .reduce((sum, o) => sum + o.total, 0);
    });
  }

  if (adminRevenueChartInstance) {
    adminRevenueChartInstance.destroy();
  }

  const ctx = chartCanvas.getContext("2d");
  adminRevenueChartInstance = new Chart(ctx, {
    type: "bar",
    data: {
      labels: labels,
      datasets: [{
        label: labelText,
        data: dataPoints,
        backgroundColor: "rgba(141, 164, 126, 0.85)",
        borderColor: "rgb(115, 138, 101)",
        borderWidth: 1.5,
        borderRadius: 4,
        barPercentage: 0.6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              let label = context.dataset.label || "";
              if (label) label += ": ";
              label += new Intl.NumberFormat("vi-VN").format(context.raw) + " đ";
              return label;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: function(value) {
              return new Intl.NumberFormat("vi-VN").format(value) + " đ";
            },
            font: {
              size: 10,
              family: "Montserrat"
            }
          },
          grid: {
            color: "rgba(219, 223, 215, 0.4)"
          }
        },
        x: {
          ticks: {
            font: {
              size: 10,
              family: "Montserrat"
            }
          },
          grid: {
            display: false
          }
        }
      }
    }
  });
}

// 2. PRODUCTS CRUD TAB
function renderAdminProductsTable() {
  const container = document.getElementById("admin-products-list");
  const paginationContainer = document.getElementById("admin-prod-pagination-container");
  if (!container) return;

  let products = db.getProducts();

  // Search filter (name or SKU)
  if (adminProdSearchQuery.trim() !== "") {
    const q = adminProdSearchQuery.trim().toLowerCase();
    products = products.filter(p => 
      (p.name && p.name.toLowerCase().includes(q)) || 
      (p.sku && p.sku.toLowerCase().includes(q))
    );
  }

  // Category filter
  if (adminProdCatFilter !== "ALL") {
    products = products.filter(p => p.category && p.category.trim().toUpperCase() === adminProdCatFilter.trim().toUpperCase());
  }

  // Sale filter
  if (adminProdSaleFilter === "SALE") {
    products = products.filter(p => p.isSale && p.salePrice && p.salePrice < p.price);
  } else if (adminProdSaleFilter === "NORMAL") {
    products = products.filter(p => !p.isSale || !p.salePrice || p.salePrice >= p.price);
  }

  const totalProducts = products.length;
  const totalPages = Math.ceil(totalProducts / adminProdItemsPerPage) || 1;

  if (adminProdCurrentPage > totalPages) adminProdCurrentPage = totalPages;
  if (adminProdCurrentPage < 1) adminProdCurrentPage = 1;

  if (totalProducts === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="5" style="text-align: center; color: var(--dark-light); padding: 30px;">
          Không tìm thấy sản phẩm nào phù hợp với tìm kiếm / lọc.
        </td>
      </tr>
    `;
    if (paginationContainer) paginationContainer.innerHTML = "";
    return;
  }

  const startIndex = (adminProdCurrentPage - 1) * adminProdItemsPerPage;
  const paginatedProducts = products.slice(startIndex, startIndex + adminProdItemsPerPage);

  container.innerHTML = paginatedProducts.map((p) => {
    const hasSale = p.isSale && p.salePrice && p.salePrice < p.price;
    const priceF = new Intl.NumberFormat('vi-VN').format(p.price) + " đ";
    const salePriceF = hasSale ? new Intl.NumberFormat('vi-VN').format(p.salePrice) + " đ" : "";
    
    const priceCol = hasSale 
      ? `<div><strong style="color: var(--error);">${salePriceF}</strong> <small style="text-decoration: line-through; color: var(--dark-light); display: block;">Gốc: ${priceF}</small></div>`
      : `<strong>${priceF}</strong>`;

    const saleTag = hasSale ? `<span class="badge badge-error" style="font-size:0.7rem; margin-left: 6px;">🔥 SALE</span>` : ``;

    const stock = p.stock || p.sizes.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
    const stockStr = Object.entries(stock).map(([size, qty]) => `${size}: <strong>${qty}</strong>`).join(" | ");

    return `
      <tr class="admin-prod-row" data-id="${p.id}" style="cursor: pointer;">
        <td><img class="table-img" src="${p.images[0]}" alt="${p.name}"></td>
        <td><strong>${p.name}</strong> ${saleTag}</td>
        <td><span class="category-pill" style="font-size:0.75rem; padding: 4px 8px;">${p.category}</span></td>
        <td>${priceCol}</td>
        <td>
          <button class="btn btn-outline btn-sm btn-prod-edit" data-id="${p.id}" type="button">
            📋 ${stockStr} (Nhấn để xem / chỉnh sửa)
          </button>
        </td>
      </tr>
    `;
  }).join("");

  // Edit / view modal click triggers on row
  container.querySelectorAll(".admin-prod-row").forEach(row => {
    row.addEventListener("click", () => {
      const pid = row.getAttribute("data-id");
      openAdminProductModal(pid);
    });
  });

  // Render Admin Product Pagination Controls
  renderPaginationHelper(
    paginationContainer,
    adminProdCurrentPage,
    totalPages,
    totalProducts,
    (newPage) => {
      adminProdCurrentPage = newPage;
      renderAdminProductsTable();
    }
  );
}

function deleteProduct(id) {
  if (!confirm("Bạn có chắc chắn muốn xóa sản phẩm này ra khỏi cửa hàng?")) return;
  
  let products = db.getProducts();
  const idx = products.findIndex(p => p.id === id);
  if (idx > -1) {
    products.splice(idx, 1);
    db.saveProducts(products, true);
    apiDeleteProduct(id);
    renderAdminProductsTable();
    renderHomeProducts(); // update main grid too
    alert("Đã xóa sản phẩm thành công!");
  }
}

// Open Product Admin add/edit modal
document.getElementById("btn-admin-add-product").addEventListener("click", () => {
  openAdminProductModal(null);
});

// Listener for Sale Checkbox toggle
const checkboxSaleToggle = document.getElementById("admin-prod-is-sale");
if (checkboxSaleToggle) {
  checkboxSaleToggle.addEventListener("change", (e) => {
    const wrap = document.getElementById("wrap-admin-prod-sale-price");
    if (wrap) wrap.style.display = e.target.checked ? "block" : "none";
  });
}

function openAdminProductModal(pid = null) {
  const modal = document.getElementById("modal-admin-product");
  const form = document.getElementById("admin-product-form");
  const title = document.getElementById("admin-product-modal-title");
  const deleteBtn = document.getElementById("btn-admin-delete-prod");
  
  form.reset();

  if (pid) {
    // EDIT MODE
    title.innerText = "Chỉnh sửa sản phẩm & Tồn kho";
    const prod = db.getProducts().find(p => p.id === pid);
    if (!prod) return;

    document.getElementById("admin-prod-id").value = prod.id;
    document.getElementById("admin-prod-name").value = prod.name;
    document.getElementById("admin-prod-price").value = prod.price;
    document.getElementById("admin-prod-sku").value = prod.sku || ("SP" + Math.floor(1000 + Math.random() * 9000));
    document.getElementById("admin-prod-category").value = prod.category;
    document.getElementById("admin-prod-img-1").value = prod.images[0] || "";
    document.getElementById("admin-prod-img-2").value = prod.images[1] || "";
    document.getElementById("admin-prod-img-3").value = prod.images[2] || "";
    document.getElementById("admin-prod-img-4").value = prod.images[3] || "";
    document.getElementById("admin-prod-img-5").value = prod.images[4] || "";
    document.getElementById("admin-prod-desc").value = prod.desc;

    // Load Sale properties
    document.getElementById("admin-prod-is-sale").checked = prod.isSale || false;
    document.getElementById("admin-prod-sale-price").value = prod.salePrice || "";
    document.getElementById("wrap-admin-prod-sale-price").style.display = (prod.isSale ? "block" : "none");

    // Load size stock values
    const stock = prod.stock || prod.sizes.reduce((acc, s) => ({ ...acc, [s]: 10 }), {});
    document.getElementById("admin-prod-stock-s").value = stock.S !== undefined ? stock.S : 0;
    document.getElementById("admin-prod-stock-m").value = stock.M !== undefined ? stock.M : 0;
    document.getElementById("admin-prod-stock-l").value = stock.L !== undefined ? stock.L : 0;

    // Load images preview
    for (let i = 1; i <= 5; i++) {
      const imgUrl = prod.images[i - 1] || "";
      const hiddenInput = document.getElementById(`admin-prod-img-${i}`);
      const previewImg = document.getElementById(`admin-prod-preview-${i}`);
      const icon = document.getElementById(`admin-prod-upload-icon-${i}`);
      const fileInput = document.getElementById(`admin-prod-file-${i}`);

      if (hiddenInput) hiddenInput.value = imgUrl;
      if (fileInput) fileInput.required = (i === 1 && !imgUrl); // Only first image is required if not existing

      if (imgUrl && previewImg && icon) {
        previewImg.src = imgUrl;
        previewImg.style.display = "block";
        icon.style.display = "none";
      } else if (previewImg && icon) {
        previewImg.style.display = "none";
        icon.style.display = "block";
      }
    }

    deleteBtn.style.display = "block";
    deleteBtn.onclick = () => {
      deleteProduct(pid);
      modal.classList.remove("show");
    };

    document.getElementById("btn-admin-submit-prod").innerText = "Lưu Thay Đổi";
  } else {
    // ADD NEW MODE
    title.innerText = "Thêm sản phẩm mới";
    document.getElementById("admin-prod-id").value = "";
    document.getElementById("admin-prod-sku").value = "SP" + Math.floor(1000 + Math.random() * 9000);
    document.getElementById("admin-prod-stock-s").value = 10;
    document.getElementById("admin-prod-stock-m").value = 10;
    document.getElementById("admin-prod-stock-l").value = 10;

    // Reset Sale properties
    document.getElementById("admin-prod-is-sale").checked = false;
    document.getElementById("admin-prod-sale-price").value = "";
    document.getElementById("wrap-admin-prod-sale-price").style.display = "none";

    // Reset images preview
    for (let i = 1; i <= 5; i++) {
      const hiddenInput = document.getElementById(`admin-prod-img-${i}`);
      const previewImg = document.getElementById(`admin-prod-preview-${i}`);
      const icon = document.getElementById(`admin-prod-upload-icon-${i}`);
      const fileInput = document.getElementById(`admin-prod-file-${i}`);

      if (hiddenInput) hiddenInput.value = "";
      if (previewImg) previewImg.style.display = "none";
      if (icon) icon.style.display = "block";
      if (fileInput) fileInput.required = (i === 1);
    }

    deleteBtn.style.display = "none";
    document.getElementById("btn-admin-submit-prod").innerText = "Thêm sản phẩm";
  }

  modal.classList.add("show");
}

document.getElementById("btn-close-admin-product").addEventListener("click", () => {
  document.getElementById("modal-admin-product").classList.remove("show");
});

document.getElementById("admin-product-form").addEventListener("submit", (e) => {
  e.preventDefault();

  const pid = document.getElementById("admin-prod-id").value;
  const name = document.getElementById("admin-prod-name").value;
  const price = parseInt(document.getElementById("admin-prod-price").value);
  const sku = document.getElementById("admin-prod-sku").value || ("SP" + Math.floor(1000 + Math.random() * 9000));
  const cat = document.getElementById("admin-prod-category").value;

  const isSale = document.getElementById("admin-prod-is-sale").checked;
  const salePriceVal = document.getElementById("admin-prod-sale-price").value;
  const salePrice = isSale ? parseInt(salePriceVal) : null;

  if (isSale) {
    if (!salePrice || isNaN(salePrice) || salePrice <= 0) {
      alert("Vui lòng nhập giá SALE hợp lệ (lớn hơn 0)!");
      return;
    }
    if (salePrice >= price) {
      alert("Giá SALE phải nhỏ hơn giá gốc ban đầu!");
      return;
    }
  }
  
  const img1 = document.getElementById("admin-prod-img-1").value;
  const img2 = document.getElementById("admin-prod-img-2").value;
  const img3 = document.getElementById("admin-prod-img-3").value;
  const img4 = document.getElementById("admin-prod-img-4").value;
  const img5 = document.getElementById("admin-prod-img-5").value;
  
  const desc = document.getElementById("admin-prod-desc").value;

  // Stock values read
  const stockS = parseInt(document.getElementById("admin-prod-stock-s").value) || 0;
  const stockM = parseInt(document.getElementById("admin-prod-stock-m").value) || 0;
  const stockL = parseInt(document.getElementById("admin-prod-stock-l").value) || 0;
  const stock = {
    S: stockS,
    M: stockM,
    L: stockL
  };

  // Determine available sizes (stock > 0)
  const sizes = [];
  Object.entries(stock).forEach(([size, qty]) => {
    if (qty > 0) {
      sizes.push(size);
    }
  });

  if (sizes.length === 0) {
    alert("Vui lòng nhập số lượng > 0 cho tối thiểu 1 kích thước (size)!");
    return;
  }

  const images = [img1, img2, img3, img4, img5].filter(Boolean);

  let products = db.getProducts();

  if (pid) {
    // update edit mode
    const idx = products.findIndex(p => p.id === pid);
    if (idx > -1) {
      const updatedProd = {
        ...products[idx],
        name, price, sku, category: cat, images, desc, sizes, stock, isSale, salePrice
      };
      products[idx] = updatedProd;
      apiPutProduct(pid, updatedProd);
      alert("Đã cập nhật sản phẩm thành công!");
    }
  } else {
    // insert new mode
    const newProd = {
      id: "prod-" + Date.now(),
      name, price, sku, category: cat, images, desc, sizes, stock, isSale, salePrice,
      sales: 0
    };
    products.unshift(newProd);
    apiPostProduct(newProd);
    adminProdCurrentPage = 1;
    state.currentPage = 1;
    alert("Đã thêm sản phẩm mới thành công!");
  }

  db.saveProducts(products, true);
  document.getElementById("modal-admin-product").classList.remove("show");
  renderAdminProductsTable();
  renderHomeProducts(); // update main grid too
});

// 3. ORDERS TAB
let adminOrdersCurrentPage = 1;
const adminOrdersItemsPerPage = 8;

function renderAdminOrdersTable() {
  const container = document.getElementById("admin-orders-list");
  const paginationContainer = document.getElementById("admin-orders-pagination-container");
  if (!container) return;

  const orders = db.getOrders();

  orders.reverse(); // show latest first

  const totalOrders = orders.length;
  const totalPages = Math.ceil(totalOrders / adminOrdersItemsPerPage) || 1;

  if (adminOrdersCurrentPage > totalPages) adminOrdersCurrentPage = totalPages;
  if (adminOrdersCurrentPage < 1) adminOrdersCurrentPage = 1;

  if (totalOrders === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--dark-light); padding: 30px;">
          Chưa có đơn hàng nào.
        </td>
      </tr>
    `;
    if (paginationContainer) paginationContainer.innerHTML = "";
    return;
  }

  const startIndex = (adminOrdersCurrentPage - 1) * adminOrdersItemsPerPage;
  const paginatedOrders = orders.slice(startIndex, startIndex + adminOrdersItemsPerPage);

  container.innerHTML = paginatedOrders.map(order => {
    const totalF = new Intl.NumberFormat('vi-VN').format(order.total) + " đ";
    const prodList = order.products.map(p => `• ${p.name} (Size ${p.size} x${p.qty})`).join("<br>");
    
    // Status selection select tag
    const statuses = ["Đang xử lý", "Đang giao hàng", "Đã hoàn thành", "Đã hủy"];
    const selectOptions = statuses.map(s => `
      <option value="${s}" ${order.status === s ? 'selected' : ''}>${s}</option>
    `).join("");

    return `
      <tr>
        <td><strong>#${order.code}</strong></td>
        <td>
          <div style="font-weight: 600; color:var(--dark);">${order.customer}</div>
          <div style="font-size:0.75rem; color:var(--dark-light);">${order.phone}</div>
          <div style="font-size:0.75rem; color:var(--dark-light);">${order.email}</div>
          <div style="font-size:0.75rem; color:var(--dark-light);">${order.address}</div>
        </td>
        <td>${order.date}</td>
        <td>
          <div style="max-height:80px; overflow-y:auto; line-height: 1.4; margin-bottom: 6px; font-size:0.8rem;">
            ${prodList}
          </div>
          <div>Tổng: <strong>${totalF}</strong> <small style="display:block; color:var(--accent-hover);">PTTT: ${order.paymentMethod}</small></div>
        </td>
        <td>
          <select class="form-control form-control-sm select-order-status" data-code="${order.code}">
            ${selectOptions}
          </select>
        </td>
        <td>
          <button class="btn btn-outline btn-sm btn-delete-order" data-code="${order.code}">Xóa Đơn</button>
        </td>
      </tr>
    `;
  }).join("");

  // Bind status change listener
  container.querySelectorAll(".select-order-status").forEach(select => {
    select.addEventListener("change", (e) => {
      const code = select.getAttribute("data-code");
      const newStatus = e.target.value;
      updateOrderStatus(code, newStatus);
    });
  });

  // Bind order delete listener
  container.querySelectorAll(".btn-delete-order").forEach(btn => {
    btn.addEventListener("click", () => {
      const code = btn.getAttribute("data-code");
      deleteOrder(code);
    });
  });

  // Render Admin Orders Pagination Controls
  renderPaginationHelper(
    paginationContainer,
    adminOrdersCurrentPage,
    totalPages,
    totalOrders,
    (newPage) => {
      adminOrdersCurrentPage = newPage;
      renderAdminOrdersTable();
    }
  );
}

// Helper to refund voucher when order is cancelled or deleted
function refundVoucherForOrder(order) {
  if (!order || !order.appliedVoucherCode) return false;
  
  const vCode = order.appliedVoucherCode;
  const userEmail = order.accountEmail || order.email;
  let refunded = false;

  let users = db.getUsers();
  users.forEach(user => {
    if (user.vouchers && (user.email === userEmail || user.email === order.accountEmail)) {
      const v = user.vouchers.find(item => item.code === vCode);
      if (v && v.used) {
        v.used = false;
        delete v.usedOrderCode;
        refunded = true;
      }
    }
  });

  if (refunded) {
    db.saveUsers(users);
    if (state.currentUser && (state.currentUser.email === userEmail || state.currentUser.email === order.accountEmail)) {
      const me = users.find(u => u.email === state.currentUser.email);
      sessionStorage.setItem("currentUser", JSON.stringify(me));
      state.currentUser = me;
    }
  }

  return refunded;
}

function updateOrderStatus(code, status) {
  let orders = db.getOrders();
  const idx = orders.findIndex(o => o.code === code);
  if (idx > -1) {
    const oldStatus = orders[idx].status;
    orders[idx].status = status;
    db.saveOrders(orders);
    
    let refundMsg = "";
    if (status === "Đã hủy" && oldStatus !== "Đã hủy") {
      const wasRefunded = refundVoucherForOrder(orders[idx]);
      if (wasRefunded) {
        refundMsg = `\n🎁 Đã hoàn lại mã Voucher "${orders[idx].appliedVoucherCode}" về Ví Voucher của khách hàng!`;
      }
    }

    renderAdminStats();
    alert(`Đã cập nhật trạng thái đơn #${code} thành "${status}"${refundMsg}`);
  }
}

function deleteOrder(code) {
  if (!confirm(`Bạn có chắc chắn muốn xóa hẳn đơn hàng #${code} này khỏi hệ thống?`)) return;
  
  let orders = db.getOrders();
  const idx = orders.findIndex(o => o.code === code);
  if (idx > -1) {
    const targetOrder = orders[idx];
    const wasRefunded = refundVoucherForOrder(targetOrder);
    orders.splice(idx, 1);
    db.saveOrders(orders);
    
    renderAdminOrdersTable();
    renderAdminStats();

    let refundMsg = wasRefunded ? ` (Đã hoàn lại Voucher "${targetOrder.appliedVoucherCode}" cho khách hàng)` : "";
    alert(`Đã xóa đơn hàng thành công!${refundMsg}`);
  }
}

// 4. CUSTOMERS & VOUCHER GIFTING TAB
function renderAdminCustomersInfo() {
  const container = document.getElementById("admin-customers-list");
  const users = db.getUsers().filter(u => u.role === "customer");

  if (users.length === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="4" style="text-align: center; color: var(--dark-light); padding: 20px;">
          Chưa có khách hàng nào đăng ký.
        </td>
      </tr>
    `;
    return;
  }

  container.innerHTML = users.map(u => `
    <tr>
      <td><strong>${u.name}</strong></td>
      <td><code>${u.email}</code></td>
      <td><strong>${u.phone || 'Chưa cập nhật'}</strong></td>
      <td>${u.date}</td>
    </tr>
  `).join("");
}

// Gửi tặng voucher cho toàn bộ khách hàng
document.getElementById("admin-voucher-form").addEventListener("submit", (e) => {
  e.preventDefault();

  const holiday = document.getElementById("admin-voucher-holiday").value.trim();
  const code = document.getElementById("admin-voucher-code").value.trim().toUpperCase();
  const discount = parseInt(document.getElementById("admin-voucher-discount").value);
  const expiryDate = document.getElementById("admin-voucher-expiry").value;
  const desc = document.getElementById("admin-voucher-desc").value.trim();

  // Create new voucher object
  const newVoucher = {
    id: "vouch-" + code,
    code: code,
    discount: discount,
    discountPercent: discount,
    expiryDate: expiryDate,
    desc: `Ví Voucher ${holiday}: ${desc}`
  };

  // 1. Add to global vouchers list if not exists
  let vouchers = db.getVouchers();
  if (vouchers.some(v => v.code === code)) {
    alert("Mã code voucher này đã tồn tại trên hệ thống!");
    return;
  }
  vouchers.unshift(newVoucher);
  db.saveVouchers(vouchers);
  apiPostVoucher(newVoucher);

  // 2. Inject voucher to EVERY registered customer's account in database
  let users = db.getUsers();
  users.forEach((user, idx) => {
    if (user.role === "customer") {
      if (!user.vouchers) user.vouchers = [];
      // avoid double entry just in case
      if (!user.vouchers.some(v => v.code === code)) {
        user.vouchers.push(newVoucher);
      }
    }
  });
  db.saveUsers(users);

  // Update session currentUser state if currently logged in user is a customer (should update their wallet too)
  if (state.currentUser && state.currentUser.role === "customer") {
    const updatedMe = users.find(u => u.email === state.currentUser.email);
    sessionStorage.setItem("currentUser", JSON.stringify(updatedMe));
    state.currentUser = updatedMe;
    renderProfileView(); // reload wallet
  }

  // Clear form and notify
  document.getElementById("admin-voucher-form").reset();
  renderAdminVouchersTable();
  alert(`Đã phát hành thành công mã giảm giá ${code} nhân dịp "${holiday}" (Hạn dùng: ${expiryDate})!`);
});

// Render Admin Vouchers List Table
function renderAdminVouchersTable() {
  const container = document.getElementById("admin-vouchers-list");
  if (!container) return;
  const vouchers = db.getVouchers();

  if (vouchers.length === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--dark-light); padding: 20px;">
          Chưa phát hành mã voucher nào.
        </td>
      </tr>
    `;
    return;
  }

  container.innerHTML = vouchers.map(v => {
    const expired = isVoucherExpired(v);
    const statusBadge = expired
      ? `<span style="background: #dc3545; color: #fff; padding: 3px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">Đã hết hạn</span>`
      : `<span style="background: #28a745; color: #fff; padding: 3px 8px; border-radius: 4px; font-size: 0.75rem; font-weight: 600;">Còn hạn</span>`;

    return `
      <tr>
        <td><code><strong>${v.code}</strong></code></td>
        <td><strong>${v.discount}%</strong></td>
        <td>${v.expiryDate || "Không giới hạn"}</td>
        <td>${statusBadge}</td>
        <td>${v.desc}</td>
        <td>
          <button class="btn btn-outline btn-sm btn-delete-voucher" data-code="${v.code}" data-id="${v.id || ''}">Xóa</button>
        </td>
      </tr>
    `;
  }).join("");

  // Bind delete voucher button
  container.querySelectorAll(".btn-delete-voucher").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const code = btn.getAttribute("data-code");
      const id = btn.getAttribute("data-id");
      deleteVoucher(code, id);
    });
  });
}

function deleteVoucher(code, id) {
  const identifier = code || id;
  if (!confirm(`Bạn có chắc chắn muốn xóa mã voucher ${identifier}?`)) return;

  let vouchers = db.getVouchers();
  vouchers = vouchers.filter(v => {
    if (code && v.code === code) return false;
    if (id && v.id === id) return false;
    return true;
  });
  db.saveVouchers(vouchers);
  apiDeleteVoucher(id || code);

  // Also remove from customers' wallets
  let users = db.getUsers();
  users.forEach(user => {
    if (user.vouchers) {
      user.vouchers = user.vouchers.filter(v => {
        if (code && v.code === code) return false;
        if (id && v.id === id) return false;
        return true;
      });
    }
  });
  db.saveUsers(users);

  renderAdminVouchersTable();
  alert(`Đã xóa thành công mã voucher ${identifier}!`);
}

// 5. BLOG POSTS MANAGEMENT TAB
function renderAdminBlogPostsTable() {
  const container = document.getElementById("admin-blog-list");
  if (!container) return;
  const posts = db.getPosts();

  if (posts.length === 0) {
    container.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; color: var(--dark-light); padding: 30px;">
          Chưa có bài viết nào. Nhấn "Tạo bài viết mới" để chia sẻ nội dung!
        </td>
      </tr>
    `;
    return;
  }

  container.innerHTML = posts.map(p => `
    <tr class="admin-blog-row" data-id="${p.id}" style="cursor: pointer;">
      <td><img class="table-img" src="${p.image}" alt="${p.title}" style="width: 50px; height: 50px; object-fit: cover; border-radius: 4px;"></td>
      <td><strong>${p.title}</strong></td>
      <td><span class="category-pill" style="font-size:0.75rem; padding: 4px 8px;">${p.category || 'Mẹo Phối Đồ'}</span></td>
      <td>${p.author || 'Admin'}</td>
      <td>${p.date}</td>
      <td>
        <button class="btn btn-outline btn-sm btn-blog-edit" data-id="${p.id}" type="button">
          ✏️ Xem / Sửa
        </button>
      </td>
    </tr>
  `).join("");

  container.querySelectorAll(".admin-blog-row").forEach(row => {
    row.addEventListener("click", () => {
      const pid = row.getAttribute("data-id");
      openAdminBlogModal(pid);
    });
  });
}

function openAdminBlogModal(pid = null) {
  const modal = document.getElementById("modal-admin-blog");
  const form = document.getElementById("admin-blog-form");
  const title = document.getElementById("admin-blog-modal-title");
  const deleteBtn = document.getElementById("btn-admin-delete-blog");

  if (!modal || !form) return;
  form.reset();

  if (pid) {
    title.innerText = "Chỉnh sửa bài viết";
    const post = db.getPosts().find(p => p.id === pid);
    if (!post) return;

    document.getElementById("admin-blog-id").value = post.id;
    document.getElementById("admin-blog-title-input").value = post.title;
    document.getElementById("admin-blog-category").value = post.category || "Mẹo Phối Đồ";
    document.getElementById("admin-blog-author").value = post.author || (state.currentUser ? state.currentUser.name : "Admin Đẹp và Thơm");
    document.getElementById("admin-blog-img-val").value = post.image;
    document.getElementById("admin-blog-excerpt").value = post.excerpt || post.desc || "";
    document.getElementById("admin-blog-content-input").value = post.content || "";

    const preview = document.getElementById("admin-blog-preview");
    const icon = document.getElementById("admin-blog-icon");
    if (post.image && preview && icon) {
      preview.src = post.image;
      preview.style.display = "block";
      icon.style.display = "none";
    } else if (preview && icon) {
      preview.style.display = "none";
      icon.style.display = "block";
    }

    deleteBtn.style.display = "block";
    deleteBtn.onclick = () => {
      deleteBlogPost(pid);
      modal.classList.remove("show");
    };

    document.getElementById("btn-admin-submit-blog").innerText = "Cập Nhật Bài Viết";
  } else {
    title.innerText = "Tạo bài viết mới";
    document.getElementById("admin-blog-id").value = "";
    document.getElementById("admin-blog-author").value = state.currentUser ? state.currentUser.name : "Admin Đẹp và Thơm";
    document.getElementById("admin-blog-img-val").value = "";
    
    const preview = document.getElementById("admin-blog-preview");
    const icon = document.getElementById("admin-blog-icon");
    if (preview) preview.style.display = "none";
    if (icon) icon.style.display = "block";

    deleteBtn.style.display = "none";
    document.getElementById("btn-admin-submit-blog").innerText = "Đăng Bài Viết";
  }

  modal.classList.add("show");
}

function deleteBlogPost(id) {
  if (!confirm("Bạn có chắc chắn muốn xóa bài viết này?")) return;

  let posts = db.getPosts();
  const idx = posts.findIndex(p => p.id === id);
  if (idx > -1) {
    posts.splice(idx, 1);
    db.savePosts(posts);
    renderBlogFeed();
    renderAdminBlogPostsTable();
    alert("Đã xóa bài viết thành công!");
  }
}

// Blog Triggers
const btnBlogCreate = document.getElementById("btn-blog-create-post");
if (btnBlogCreate) {
  btnBlogCreate.addEventListener("click", () => {
    openAdminBlogModal(null);
  });
}

const btnAdminAddBlog = document.getElementById("btn-admin-add-blog");
if (btnAdminAddBlog) {
  btnAdminAddBlog.addEventListener("click", () => {
    openAdminBlogModal(null);
  });
}

const btnCloseAdminBlog = document.getElementById("btn-close-admin-blog");
if (btnCloseAdminBlog) {
  btnCloseAdminBlog.addEventListener("click", () => {
    document.getElementById("modal-admin-blog").classList.remove("show");
  });
}

const adminBlogForm = document.getElementById("admin-blog-form");
if (adminBlogForm) {
  adminBlogForm.addEventListener("submit", (e) => {
    e.preventDefault();

    const pid = document.getElementById("admin-blog-id").value;
    const title = document.getElementById("admin-blog-title-input").value.trim();
    const category = document.getElementById("admin-blog-category").value;
    const author = document.getElementById("admin-blog-author").value.trim();
    let image = document.getElementById("admin-blog-img-val").value;
    const excerpt = document.getElementById("admin-blog-excerpt").value.trim();
    const content = document.getElementById("admin-blog-content-input").value.trim();

    if (!image) {
      image = "https://images.unsplash.com/photo-1520006403909-838d6b92c22e?auto=format&fit=crop&w=800&q=80";
    }

    let posts = db.getPosts();

    if (pid) {
      const idx = posts.findIndex(p => p.id === pid);
      if (idx > -1) {
        posts[idx] = {
          ...posts[idx],
          title, category, author, image, excerpt, desc: excerpt, content
        };
        alert("Đã cập nhật bài viết thành công!");
      }
    } else {
      const newPost = {
        id: "post-" + Date.now(),
        title,
        category,
        author,
        date: new Date().toISOString().split("T")[0],
        image,
        excerpt,
        desc: excerpt,
        content
      };
      posts.unshift(newPost);
      alert("Đã đăng bài viết mới thành công!");
    }

    db.savePosts(posts);
    document.getElementById("modal-admin-blog").classList.remove("show");
    renderBlogFeed();
    renderAdminBlogPostsTable();
  });
}

// ==========================================================================
// USER AUTHENTICATION SYSTEM (LOGIN/SIGNUP MODAL)
// ==========================================================================

function openAuthModal() {
  const modal = document.getElementById("modal-auth");
  
  // Reset active tab to login
  document.getElementById("btn-tab-login").classList.add("active");
  document.getElementById("btn-tab-signup").classList.remove("active");
  document.getElementById("modal-login-form-wrap").classList.add("active");
  document.getElementById("modal-signup-form-wrap").classList.remove("active");

  modal.classList.add("show");
}

function closeAuthModal() {
  document.getElementById("modal-auth").classList.remove("show");
}

document.getElementById("btn-open-login").addEventListener("click", (e) => {
  e.preventDefault();
  openAuthModal();
});

document.getElementById("btn-close-auth").addEventListener("click", () => {
  closeAuthModal();
});

// Switch modal tabs login/signup/forgot
function switchToLoginTab() {
  document.getElementById("btn-tab-login").classList.add("active");
  document.getElementById("btn-tab-signup").classList.remove("active");
  document.getElementById("modal-login-form-wrap").classList.add("active");
  document.getElementById("modal-signup-form-wrap").classList.remove("active");
  document.getElementById("modal-forgot-form-wrap").classList.remove("active");
}

document.getElementById("btn-tab-login").addEventListener("click", () => {
  switchToLoginTab();
});

document.getElementById("btn-tab-signup").addEventListener("click", () => {
  document.getElementById("btn-tab-login").classList.remove("active");
  document.getElementById("btn-tab-signup").classList.add("active");
  document.getElementById("modal-login-form-wrap").classList.remove("active");
  document.getElementById("modal-signup-form-wrap").classList.add("active");
  document.getElementById("modal-forgot-form-wrap").classList.remove("active");
});

document.getElementById("btn-open-forgot-pass").addEventListener("click", (e) => {
  e.preventDefault();
  document.getElementById("btn-tab-login").classList.remove("active");
  document.getElementById("btn-tab-signup").classList.remove("active");
  document.getElementById("modal-login-form-wrap").classList.remove("active");
  document.getElementById("modal-signup-form-wrap").classList.remove("active");
  document.getElementById("modal-forgot-form-wrap").classList.add("active");
});

document.getElementById("btn-back-to-login").addEventListener("click", (e) => {
  e.preventDefault();
  switchToLoginTab();
});

// Handle Forgot Password Form Submit
document.getElementById("forgot-password-form").addEventListener("submit", (e) => {
  e.preventDefault();
  
  const email = document.getElementById("forgot-email").value.trim().toLowerCase();
  const phone = document.getElementById("forgot-phone").value.trim();
  const newPassword = document.getElementById("forgot-new-password").value;
  const confirmPass = document.getElementById("forgot-confirm-password").value;

  if (newPassword.length < 6) {
    alert("Mật khẩu mới phải dài tối thiểu 6 ký tự!");
    return;
  }

  if (newPassword !== confirmPass) {
    alert("Xác nhận mật khẩu mới không khớp!");
    return;
  }

  let users = db.getUsers();
  const idx = users.findIndex(u => u.email === email && (!u.phone || u.phone === phone));

  if (idx > -1) {
    users[idx].password = newPassword;
    db.saveUsers(users);
    alert(`Đặt lại mật khẩu thành công cho tài khoản ${email}! Vui lòng đăng nhập với mật khẩu mới.`);
    
    document.getElementById("forgot-password-form").reset();
    document.getElementById("login-email").value = email;
    switchToLoginTab();
  } else {
    alert("Không tìm thấy tài khoản hợp lệ với Email và Số điện thoại này! Vui lòng kiểm tra lại.");
  }
});

// Handle Login Form Submit
document.getElementById("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  
  const email = document.getElementById("login-email").value.trim().toLowerCase();
  const password = document.getElementById("login-password").value;

  const users = db.getUsers();
  const matched = users.find(u => u.email === email && u.password === password);

  if (matched) {
    // Set Session user state
    sessionStorage.setItem("currentUser", JSON.stringify(matched));
    state.currentUser = matched;
    
    closeAuthModal();
    updateHeaderUserSection();
    alert(`Đăng nhập thành công! Xin chào ${matched.name}.`);

    if (matched.role === "admin") {
      navigateTo("admin");
    } else {
      navigateTo("home");
    }
  } else {
    alert("Email hoặc mật khẩu không chính xác! Vui lòng kiểm tra lại.");
  }
});

// Handle Signup Form Submit
document.getElementById("signup-form").addEventListener("submit", (e) => {
  e.preventDefault();
  
  const name = document.getElementById("signup-name").value.trim();
  const email = document.getElementById("signup-email").value.trim().toLowerCase();
  const phone = document.getElementById("signup-phone") ? document.getElementById("signup-phone").value.trim() : "";
  const password = document.getElementById("signup-password").value;
  const confirmPass = document.getElementById("signup-confirm-password").value;

  if (password.length < 6) {
    alert("Mật khẩu phải dài tối thiểu 6 ký tự!");
    return;
  }

  if (password !== confirmPass) {
    alert("Mật khẩu xác nhận không khớp!");
    return;
  }

  let users = db.getUsers();
  if (users.some(u => u.email === email)) {
    alert("Email này đã được đăng ký! Vui lòng chọn đăng nhập hoặc dùng email khác.");
    return;
  }

  // Build new customer user
  const newUser = {
    name: name,
    email: email,
    phone: phone,
    password: password,
    role: "customer",
    date: new Date().toISOString().split('T')[0],
    vouchers: []
  };

  users.push(newUser);
  db.saveUsers(users);

  // Set Session and Login immediately
  sessionStorage.setItem("currentUser", JSON.stringify(newUser));
  state.currentUser = newUser;
  
  closeAuthModal();
  updateHeaderUserSection();
  
  alert(`Đăng ký thành viên thành công! Xin chào ${name}.`);
  navigateTo("profile");
});

// Handle Logout click
document.getElementById("btn-logout").addEventListener("click", (e) => {
  e.preventDefault();
  sessionStorage.removeItem("currentUser");
  state.currentUser = null;
  updateHeaderUserSection();
  alert("Bạn đã đăng xuất khỏi tài khoản.");
  navigateTo("home");
});

// Update navigation header login status display
function updateHeaderUserSection() {
  const guestDiv = document.getElementById("user-dropdown-guest-views");
  const memberDiv = document.getElementById("user-dropdown-member-views");
  const adminBtn = document.getElementById("menu-btn-admin");
  const profileBtn = document.getElementById("menu-btn-profile");
  const userNameSpan = document.getElementById("header-user-name");

  if (state.currentUser) {
    guestDiv.style.display = "none";
    memberDiv.style.display = "block";
    
    document.getElementById("user-display-name").innerText = state.currentUser.name;
    document.getElementById("user-display-email").innerText = state.currentUser.email;

    if (userNameSpan) {
      userNameSpan.innerText = state.currentUser.name;
      userNameSpan.style.display = "inline-block";
    }

    if (state.currentUser.role === "admin") {
      adminBtn.style.display = "flex";
      profileBtn.style.display = "none";
    } else {
      adminBtn.style.display = "none";
      profileBtn.style.display = "flex";
    }
  } else {
    guestDiv.style.display = "block";
    memberDiv.style.display = "none";
    adminBtn.style.display = "none";
    profileBtn.style.display = "none";
    
    if (userNameSpan) {
      userNameSpan.innerText = "";
      userNameSpan.style.display = "none";
    }
  }
}

// Initial draw user headers
updateHeaderUserSection();

// ==========================================================================
// ADDITIONAL MODAL WINDOWS (SIZE CHART, ETC.)
// ==========================================================================

function openSizeChartModal() {
  document.getElementById("modal-size-chart").classList.add("show");
}

document.getElementById("btn-close-size-chart").addEventListener("click", () => {
  document.getElementById("modal-size-chart").classList.remove("show");
});

function openExchangePolicyModal() {
  alert(
    "QUY ĐỊNH ĐỔI TRẢ SẢN PHẨM:\n\n" +
    "1. Đổi size hoặc đổi mẫu trong vòng 7 ngày kể từ khi nhận hàng.\n" +
    "2. Sản phẩm phải nguyên nhãn mác, chưa qua sử dụng, chưa giặt ủi.\n" +
    "3. Vui lòng giữ hóa đơn mua hàng hoặc cung cấp SĐT mua hàng để shop tra cứu đơn.\n" +
    "4. Hỗ trợ đổi trả trực tiếp tại showroom hoặc qua bưu điện. Shop trả phí ship nếu lỗi do nhà sản xuất."
  );
}

function openShippingInfoModal() {
  alert(
    "CHÍNH SÁCH VẬN CHUYỂN & GIAO HÀNG:\n\n" +
    "• Đơn hàng từ 500.000đ: MIỄN PHÍ Giao hàng tiêu chuẩn toàn quốc.\n" +
    "• Đơn dưới 500.000đ: Đồng giá ship 25.000đ.\n" +
    "• Giao hàng hỏa tốc trong ngày (Nội thành HN & HCM): Đồng giá ship 30.000đ.\n" +
    "• Thời gian vận chuyển:\n" +
    "  - Khu vực trung tâm: 1-3 ngày làm việc.\n" +
    "  - Các tỉnh thành khác: 3-5 ngày làm việc."
  );
}

// General Modal background click triggers closing
document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) {
      backdrop.classList.remove("show");
    }
  });
});

// Setup image upload handlers
function setupImageUploadHandlers(fileInputId, hiddenInputId, previewImgId, iconId) {
  const fileInput = document.getElementById(fileInputId);
  const hiddenInput = document.getElementById(hiddenInputId);
  const previewImg = document.getElementById(previewImgId);
  const icon = document.getElementById(iconId);

  if (!fileInput) return;

  fileInput.addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        // Resize image to max 500px width/height while keeping ratio
        const maxW = 500;
        const maxH = 650;
        let width = img.width;
        let height = img.height;

        if (width > maxW) {
          height = Math.round((height * maxW) / width);
          width = maxW;
        }
        if (height > maxH) {
          width = Math.round((width * maxH) / height);
          height = maxH;
        }

        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(img, 0, 0, width, height);

        // Compress to JPEG with 0.7 quality
        const dataUrl = canvas.toDataURL("image/jpeg", 0.7);

        hiddenInput.value = dataUrl;
        previewImg.src = dataUrl;
        previewImg.style.display = "block";
        icon.style.display = "none";
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  });
}

// Initialize product image upload fields (1-5) and blog image field
setupImageUploadHandlers("admin-prod-file-1", "admin-prod-img-1", "admin-prod-preview-1", "admin-prod-upload-icon-1");
setupImageUploadHandlers("admin-prod-file-2", "admin-prod-img-2", "admin-prod-preview-2", "admin-prod-upload-icon-2");
setupImageUploadHandlers("admin-prod-file-3", "admin-prod-img-3", "admin-prod-preview-3", "admin-prod-upload-icon-3");
setupImageUploadHandlers("admin-prod-file-4", "admin-prod-img-4", "admin-prod-preview-4", "admin-prod-upload-icon-4");
setupImageUploadHandlers("admin-prod-file-5", "admin-prod-img-5", "admin-prod-preview-5", "admin-prod-upload-icon-5");

setupImageUploadHandlers("admin-blog-file", "admin-blog-img-val", "admin-blog-preview", "admin-blog-icon");


