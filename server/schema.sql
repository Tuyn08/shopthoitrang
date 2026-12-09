-- PostgreSQL Schema for Đẹp và Thơm Boutique

CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(100) PRIMARY KEY,
    name TEXT NOT NULL,
    price INT NOT NULL DEFAULT 0,
    sku VARCHAR(100),
    category VARCHAR(100),
    images JSONB DEFAULT '[]'::jsonb,
    desc_text TEXT,
    sizes JSONB DEFAULT '[]'::jsonb,
    stock JSONB DEFAULT '{}'::jsonb,
    is_sale BOOLEAN DEFAULT false,
    sale_price INT,
    sales INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS posts (
    id VARCHAR(100) PRIMARY KEY,
    title TEXT,
    excerpt TEXT,
    author VARCHAR(200),
    author_avatar TEXT,
    date_str VARCHAR(50),
    time_str VARCHAR(50),
    content TEXT,
    image TEXT,
    likes INT DEFAULT 0,
    comments INT DEFAULT 0,
    shares INT DEFAULT 0,
    category VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(100) PRIMARY KEY,
    name VARCHAR(200) NOT NULL,
    email VARCHAR(200) UNIQUE NOT NULL,
    phone VARCHAR(50) DEFAULT '',
    address TEXT DEFAULT '',
    password VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'customer',
    date_str VARCHAR(50),
    avatar TEXT,
    is_blocked BOOLEAN DEFAULT false,
    vouchers JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vouchers (
    id VARCHAR(100) PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    discount_percent INT DEFAULT 0,
    min_order INT DEFAULT 0,
    expiry_date VARCHAR(50),
    desc_text TEXT,
    is_used BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS orders (
    id VARCHAR(100) PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    customer VARCHAR(200),
    phone VARCHAR(50),
    email VARCHAR(200),
    account_email VARCHAR(200),
    address TEXT,
    city VARCHAR(120),
    date_str VARCHAR(50),
    subtotal INT DEFAULT 0,
    shipping_cost INT DEFAULT 0,
    discount INT DEFAULT 0,
    total INT DEFAULT 0,
    status VARCHAR(100) DEFAULT 'Đang xử lý',
    payment_method VARCHAR(100),
    payment_status VARCHAR(50) DEFAULT 'PENDING',
    payment_expires_at TIMESTAMP,
    items JSONB DEFAULT '[]'::jsonb,
    applied_voucher_code VARCHAR(100),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
