module.exports = (vouchers) => {
  const activeWallet = vouchers.map((v) => ({
    id: v.id,
    code: v.code,
    discount: v.discountPercent,
    discountPercent: v.discountPercent,
    minOrder: v.minOrder,
    expiryDate: v.expiryDate,
    desc: v.desc,
    used: false,
  }));

  const huongWallet = activeWallet.map((v) =>
    v.code === 'CHAOHE15' ? { ...v, used: true, usedOrderCode: 'DVT260101' } : v
  );

  return [
    {
      id: 'admin-1',
      name: 'Admin Đẹp và Thơm',
      email: process.env.ADMIN_EMAIL || 'admin@depvathom.vn',
      phone: '02836222206',
      address: '2 Trần Doãn Khanh, Đa Kao, Quận 1, TP. HCM',
      password: process.env.ADMIN_PASSWORD || 'admin123',
      role: 'admin',
      date: '2026-01-01',
      vouchers: [],
    },
    {
      id: 'u-cust-01',
      name: 'Nguyễn Thị Hương',
      email: 'huong.nguyen@gmail.com',
      phone: '0912345678',
      address: '45 Hai Bà Trưng, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
      password: 'password123',
      role: 'customer',
      date: '2026-03-15',
      vouchers: huongWallet,
    },
    {
      id: 'u-cust-02',
      name: 'Trần Minh Anh',
      email: 'minhanh.tran@gmail.com',
      phone: '0987654321',
      address: '12 Phan Đình Phùng, Quận Ba Đình, Hà Nội',
      password: 'password123',
      role: 'customer',
      date: '2026-05-20',
      vouchers: activeWallet,
    },
    {
      id: 'u-cust-03',
      name: 'Lê Thảo Vy',
      email: 'thaovy.le@gmail.com',
      phone: '0933445566',
      address: '88 Bạch Đằng, Quận Hải Châu, Đà Nẵng',
      password: 'password123',
      role: 'customer',
      date: '2026-08-10',
      vouchers: activeWallet,
    },
  ];
};
