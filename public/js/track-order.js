/**
 * Guest order tracking actions (cancel order verified by phone/email)
 */
(function () {
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.btn-guest-cancel-order').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.getAttribute('data-code');
        let contact = (btn.getAttribute('data-contact') || '').trim();

        if (!contact) {
          contact = (prompt(`Để xác nhận hủy đơn #${code}, vui lòng nhập Số điện thoại hoặc Email đặt hàng:`) || '').trim();
          if (!contact) return;
        } else if (!confirm(`Bạn có chắc chắn muốn hủy đơn hàng #${code}?`)) {
          return;
        }

        try {
          const res = await window.DVT.apiRequest(`/api/orders/${encodeURIComponent(code)}/cancel`, {
            method: 'POST',
            body: JSON.stringify({ contact }),
          });
          alert(res.message);
          window.location.reload();
        } catch (err) {
          alert(err.message);
        }
      });
    });
  });
})();
