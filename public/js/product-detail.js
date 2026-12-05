/**
 * Product Detail interactions: gallery, lightbox zoom, size/qty selection, add-to-cart
 */
(function () {
  document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('product-detail-root');
    if (!root) return;

    const product = JSON.parse(root.getAttribute('data-product') || '{}');
    let selectedSize = null;
    let quantity = 1;

    // Gallery thumbnails
    const mainImg = document.getElementById('detail-main-img');
    const thumbs = root.querySelectorAll('.gallery-thumb');
    thumbs.forEach((thumb) => {
      thumb.addEventListener('click', () => {
        thumbs.forEach((t) => t.classList.remove('active'));
        thumb.classList.add('active');
        mainImg.src = thumb.getAttribute('data-src');
      });
    });

    // Real Lightbox zoom
    const zoomBtn = document.getElementById('btn-zoom-main-img');
    if (zoomBtn && mainImg) {
      zoomBtn.addEventListener('click', () => window.DVT.openLightbox(mainImg.src));
      mainImg.addEventListener('click', () => window.DVT.openLightbox(mainImg.src));
    }

    // Size buttons
    const sizeBtns = root.querySelectorAll('.size-btn:not([disabled])');
    sizeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        sizeBtns.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        selectedSize = btn.getAttribute('data-size');
      });
    });

    // Size chart trigger
    const sizeChartBtn = document.getElementById('btn-detail-size-chart');
    if (sizeChartBtn) {
      sizeChartBtn.addEventListener('click', () => window.DVT.openSizeChartModal());
    }

    // Qty controls
    const qtyInput = document.getElementById('detail-qty-input');
    document.getElementById('btn-qty-minus')?.addEventListener('click', () => {
      if (quantity > 1) {
        quantity--;
        qtyInput.value = quantity;
      }
    });
    document.getElementById('btn-qty-plus')?.addEventListener('click', () => {
      quantity++;
      qtyInput.value = quantity;
    });

    // Accordions
    root.querySelectorAll('.accordion-header').forEach((header) => {
      header.addEventListener('click', () => header.parentElement.classList.toggle('active'));
    });

    // Add to cart
    document.getElementById('btn-add-to-cart-submit')?.addEventListener('click', () => {
      if (!selectedSize) {
        const sizeWrap = document.getElementById('detail-sizes-wrap');
        if (sizeWrap) {
          sizeWrap.style.animation = 'fadeInUp 0.15s ease-in-out 3';
          setTimeout(() => (sizeWrap.style.animation = ''), 450);
        }
        alert('Vui lòng chọn Kích thước (Size) trước khi thêm vào giỏ!');
        return;
      }

      const avail = (product.stock && product.stock[selectedSize]) || 0;
      if (quantity > avail) {
        alert(`Rất tiếc, size ${selectedSize} trong kho chỉ còn ${avail} chiếc.`);
        return;
      }

      window.DVT.addToCart(
        {
          id: product.id,
          name: product.name,
          price: product.price,
          images: [product.image],
        },
        selectedSize,
        quantity
      );
    });
  });
})();
