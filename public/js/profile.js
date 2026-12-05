/**
 * Customer Profile interactions: tabs, edit profile, change password, voucher copy, cancel order
 */
(function () {
  document.addEventListener('DOMContentLoaded', () => {
    const tabBtns = document.querySelectorAll('[data-profile-tab]');
    const panels = {
      info: document.getElementById('profile-tab-info'),
      vouchers: document.getElementById('profile-tab-vouchers'),
      history: document.getElementById('profile-tab-history'),
    };

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-profile-tab');
        tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
        Object.entries(panels).forEach(([key, panel]) => {
          if (panel) panel.style.display = key === target ? 'block' : 'none';
        });
        const url = new URL(window.location.href);
        url.searchParams.set('tab', target);
        window.history.replaceState({}, '', url);
      });
    });

    // Self-service Edit Profile
    const editForm = document.getElementById('profile-edit-form');
    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('profile-edit-msg');
        msg.innerText = '';

        const name = document.getElementById('profile-name').value.trim();
        const phone = document.getElementById('profile-phone').value.trim();
        const address = document.getElementById('profile-address').value.trim();

        try {
          const res = await window.DVT.apiRequest('/api/account/profile', {
            method: 'PUT',
            body: JSON.stringify({ name, phone, address }),
          });
          msg.style.color = 'var(--success)';
          msg.innerText = res.message;

          // Update visible profile name/avatar & header
          const cardName = document.getElementById('profile-card-name');
          const avatarChar = document.getElementById('profile-avatar-char');
          const headerName = document.getElementById('header-user-name');
          if (cardName) cardName.innerText = res.user.name;
          if (avatarChar) avatarChar.innerText = res.user.name.charAt(0).toUpperCase();
          if (headerName) headerName.innerText = res.user.name;
        } catch (err) {
          msg.style.color = 'var(--error)';
          msg.innerText = err.message;
        }
      });
    }

    // Change Password
    const passForm = document.getElementById('profile-password-form');
    if (passForm) {
      passForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msg = document.getElementById('profile-password-msg');
        msg.innerText = '';

        const currentPassword = document.getElementById('current-password').value;
        const newPassword = document.getElementById('new-password').value;
        const confirmPass = document.getElementById('confirm-new-password').value;

        if (newPassword !== confirmPass) {
          msg.style.color = 'var(--error)';
          msg.innerText = 'Mật khẩu xác nhận không khớp!';
          return;
        }

        try {
          const res = await window.DVT.apiRequest('/api/account/password', {
            method: 'PUT',
            body: JSON.stringify({ currentPassword, newPassword }),
          });
          msg.style.color = 'var(--success)';
          msg.innerText = res.message;
          passForm.reset();
        } catch (err) {
          msg.style.color = 'var(--error)';
          msg.innerText = err.message;
        }
      });
    }

    // Copy voucher code
    document.querySelectorAll('.voucher-copy-btn:not([disabled])').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.getAttribute('data-code');
        navigator.clipboard?.writeText(code).then(() => {
          btn.innerText = 'ĐÃ CHÉP';
          setTimeout(() => (btn.innerText = 'SAO CHÉP'), 2000);
        });
      });
    });

    // Cancel order
    document.querySelectorAll('.btn-customer-cancel-order').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.getAttribute('data-code');
        if (!confirm(`Bạn có chắc chắn muốn hủy đơn hàng #${code}?`)) return;
        try {
          const res = await window.DVT.apiRequest(`/api/orders/${encodeURIComponent(code)}/cancel`, {
            method: 'POST',
            body: JSON.stringify({}),
          });
          alert(res.message);
          window.location.href = '/profile?tab=history';
        } catch (err) {
          alert(err.message);
        }
      });
    });
  });
})();
