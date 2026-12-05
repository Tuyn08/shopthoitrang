const { query } = require('../db');

const FALLBACK_BLOG_IMAGE =
  'https://images.unsplash.com/photo-1520006403909-838d6b92c22e?auto=format&fit=crop&w=800&q=80';

function mapPost(row) {
  if (!row) return null;
  const excerpt = row.excerpt || (row.content ? row.content.slice(0, 140) : '');
  return {
    id: row.id,
    title: row.title || 'Bài viết Đẹp & Thơm',
    excerpt,
    desc: excerpt,
    author: row.author || 'Admin Đẹp và Thơm',
    date: row.date_str || '',
    content: row.content || '',
    image: row.image || FALLBACK_BLOG_IMAGE,
    category: row.category || 'Mẹo Phối Đồ',
    createdAt: row.created_at,
  };
}

async function listPosts() {
  const { rows } = await query('SELECT * FROM posts ORDER BY created_at DESC, id DESC');
  return rows.map(mapPost);
}

async function getPostById(id) {
  const { rows } = await query('SELECT * FROM posts WHERE id = $1 LIMIT 1', [id]);
  return mapPost(rows[0]);
}

async function createPost({ title, category, author, image, excerpt, content }) {
  const id = `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const dateStr = new Date().toISOString().split('T')[0];

  const { rows } = await query(
    `INSERT INTO posts (id, title, excerpt, category, author, date_str, image, content)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      id,
      String(title || '').trim(),
      String(excerpt || '').trim(),
      String(category || 'Mẹo Phối Đồ').trim(),
      String(author || 'Admin Đẹp và Thơm').trim(),
      dateStr,
      image || FALLBACK_BLOG_IMAGE,
      String(content || '').trim(),
    ]
  );

  return mapPost(rows[0]);
}

async function updatePost(id, { title, category, author, image, excerpt, content }) {
  const existing = await getPostById(id);
  if (!existing) return null;

  const { rows } = await query(
    `UPDATE posts
     SET title = $2, excerpt = $3, category = $4, author = $5, image = $6, content = $7
     WHERE id = $1
     RETURNING *`,
    [
      id,
      title !== undefined ? String(title).trim() : existing.title,
      excerpt !== undefined ? String(excerpt).trim() : existing.excerpt,
      category !== undefined ? String(category).trim() : existing.category,
      author !== undefined ? String(author).trim() : existing.author,
      image !== undefined && image !== '' ? image : existing.image,
      content !== undefined ? String(content).trim() : existing.content,
    ]
  );

  return mapPost(rows[0]);
}

async function deletePost(id) {
  const { rowCount } = await query('DELETE FROM posts WHERE id = $1', [id]);
  return rowCount > 0;
}

module.exports = {
  mapPost,
  listPosts,
  getPostById,
  createPost,
  updatePost,
  deletePost,
};
