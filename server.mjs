import express from 'express';
import { createPool } from 'mysql2/promise';
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const app = express();
const server = createServer(app);
const port = Number(process.env.PORT || 3000);
const sessionCookie = 'keyvault_admin_session';
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
const loginAttempts = new Map();
const lookupAttempts = new Map();
let pool;

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  next();
});

function secretMatches(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string') return false;
  const input = Buffer.from(candidate, 'utf8');
  const actual = Buffer.from(expected, 'utf8');
  if (input.length !== actual.length) {
    const dummy = Buffer.alloc(actual.length);
    timingSafeEqual(dummy, actual);
    return false;
  }
  return timingSafeEqual(input, actual);
}

function sessionDigest(sessionId) {
  return createHash('sha256').update(sessionId).digest('hex');
}

function getSessionId(req) {
  const cookieHeader = req.headers.cookie || '';
  for (const piece of cookieHeader.split(';')) {
    const [name, ...rest] = piece.trim().split('=');
    if (name === sessionCookie) return rest.join('=');
  }
  return '';
}

async function getSession(req) {
  const id = getSessionId(req);
  if (!id) return null;
  const [rows] = await pool.execute(
    'SELECT csrf_token FROM keyvault_admin_sessions WHERE session_digest = ? AND expires_at > CURRENT_TIMESTAMP LIMIT 1',
    [sessionDigest(id)],
  );
  if (!rows.length) return null;
  return { id, csrfToken: rows[0].csrf_token };
}

async function requireAdmin(req, res, next) {
  try {
    const session = await getSession(req);
    if (!session) return res.status(401).json({ error: 'unauthorized' });
    req.adminSession = session;
    next();
  } catch {
    res.status(503).json({ error: 'admin_unavailable' });
  }
}

function requireCsrf(req, res, next) {
  const supplied = req.get('X-CSRF-Token') || '';
  const expected = req.adminSession?.csrfToken || '';
  if (!secretMatches(supplied, expected)) return res.status(403).json({ error: 'csrf_failed' });
  next();
}

function withinRateLimit(bucket, key, maximum, windowMs) {
  const now = Date.now();
  const current = bucket.get(key);
  if (!current || now - current.start > windowMs) {
    bucket.set(key, { start: now, count: 1 });
    return true;
  }
  if (current.count >= maximum) return false;
  current.count += 1;
  if (bucket.size > 5000) {
    for (const [entryKey, entry] of bucket) {
      if (now - entry.start > windowMs * 2) bucket.delete(entryKey);
    }
  }
  return true;
}

app.get('/_app/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});

app.post('/api/admin/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!withinRateLimit(loginAttempts, ip, 8, 15 * 60 * 1000)) {
    return res.status(429).json({ error: 'rate_limited' });
  }
  const configuredUser = process.env.ADMIN_USERNAME;
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredUser || !configuredPassword) {
    return res.status(503).json({ error: 'admin_not_configured' });
  }
  const { username, password } = req.body || {};
  if (!secretMatches(username, configuredUser) || !secretMatches(password, configuredPassword)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  try {
    const id = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionLifetimeMs);
    await pool.execute(
      'INSERT INTO keyvault_admin_sessions (session_digest, csrf_token, expires_at) VALUES (?, ?, ?)',
      [sessionDigest(id), csrfToken, expiresAt],
    );
    await pool.execute('DELETE FROM keyvault_admin_sessions WHERE expires_at <= CURRENT_TIMESTAMP');
    res.setHeader('Set-Cookie', `${sessionCookie}=${id}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${Math.floor(sessionLifetimeMs / 1000)}`);
    res.json({ authenticated: true, csrfToken });
  } catch {
    res.status(503).json({ error: 'admin_unavailable' });
  }
});

app.get('/api/admin/session', async (req, res) => {
  try {
    const session = await getSession(req);
    if (!session) return res.json({ authenticated: false });
    res.json({ authenticated: true, csrfToken: session.csrfToken });
  } catch {
    res.status(503).json({ error: 'admin_unavailable' });
  }
});

app.post('/api/admin/logout', requireAdmin, requireCsrf, async (req, res) => {
  try {
    await pool.execute('DELETE FROM keyvault_admin_sessions WHERE session_digest = ?', [sessionDigest(req.adminSession.id)]);
    res.setHeader('Set-Cookie', `${sessionCookie}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`);
    res.json({ authenticated: false });
  } catch {
    res.status(503).json({ error: 'admin_unavailable' });
  }
});

app.get('/api/lookup', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!withinRateLimit(lookupAttempts, ip, 40, 60 * 1000)) {
    return res.status(429).json({ error: 'rate_limited' });
  }
  const icNumber = typeof req.query.ic === 'string' ? req.query.ic : '';
  if (!/^\d{12}$/.test(icNumber)) return res.status(400).json({ error: 'invalid_ic' });
  try {
    const [rows] = await pool.execute(
      'SELECT user_id, password_value FROM keyvault_records WHERE ic_number = ? LIMIT 1',
      [icNumber],
    );
    if (!rows.length) return res.status(404).json({ error: 'not_found' });
    res.json({ record: { userId: rows[0].user_id, password: rows[0].password_value } });
  } catch {
    res.status(503).json({ error: 'lookup_unavailable' });
  }
});

app.get('/api/admin/records', requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT ic_number, user_id, updated_at FROM keyvault_records ORDER BY updated_at DESC LIMIT 1000',
    );
    res.json({ records: rows.map((row) => ({
      icNumber: row.ic_number,
      userId: row.user_id,
      updatedAt: new Date(row.updated_at).toISOString(),
    })) });
  } catch {
    res.status(503).json({ error: 'records_unavailable' });
  }
});

app.get('/api/admin/records/:icNumber/password', requireAdmin, async (req, res) => {
  const icNumber = req.params.icNumber;
  if (!/^\d{12}$/.test(icNumber)) return res.status(400).json({ error: 'invalid_ic' });
  try {
    const [rows] = await pool.execute(
      'SELECT password_value FROM keyvault_records WHERE ic_number = ? LIMIT 1',
      [icNumber],
    );
    if (!rows.length) return res.status(404).json({ error: 'not_found' });
    res.json({ password: rows[0].password_value });
  } catch {
    res.status(503).json({ error: 'records_unavailable' });
  }
});

app.post('/api/admin/records', requireAdmin, requireCsrf, async (req, res) => {
  const { icNumber, userId, password } = req.body || {};
  if (typeof icNumber !== 'string' || !/^\d{12}$/.test(icNumber)
      || typeof userId !== 'string' || !userId.trim() || userId.trim().length > 191
      || typeof password !== 'string' || !password || password.length > 512) {
    return res.status(400).json({ error: 'invalid_record' });
  }
  try {
    await pool.execute(
      `INSERT INTO keyvault_records (ic_number, user_id, password_value)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), password_value = VALUES(password_value), updated_at = CURRENT_TIMESTAMP`,
      [icNumber, userId.trim(), password],
    );
    res.status(201).json({ saved: true });
  } catch {
    res.status(503).json({ error: 'save_unavailable' });
  }
});

app.delete('/api/admin/records/:icNumber', requireAdmin, requireCsrf, async (req, res) => {
  const icNumber = req.params.icNumber;
  if (!/^\d{12}$/.test(icNumber)) return res.status(400).json({ error: 'invalid_ic' });
  try {
    await pool.execute('DELETE FROM keyvault_records WHERE ic_number = ?', [icNumber]);
    res.json({ removed: true });
  } catch {
    res.status(503).json({ error: 'remove_unavailable' });
  }
});

app.use(express.static(dist, { index: false, etag: true }));
app.get(['/', '/admin', '/admin/'], (_req, res) => {
  res.sendFile(path.join(dist, 'index.html'));
});
app.use((_req, res) => { res.status(404).send('Not found'); });

async function initializeDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Managed database is not configured.');
  const connection = new URL(connectionString);
  if (!['mysql:', 'mysqls:'].includes(connection.protocol)) throw new Error('Unsupported managed database protocol.');
  pool = createPool({
    host: connection.hostname,
    port: Number(connection.port || 3306),
    user: decodeURIComponent(connection.username),
    password: decodeURIComponent(connection.password),
    database: decodeURIComponent(connection.pathname.replace(/^\//, '')),
    ssl: { rejectUnauthorized: true },
    waitForConnections: true,
    connectionLimit: 8,
    queueLimit: 40,
    charset: 'utf8mb4',
  });
  await pool.query(`
    CREATE TABLE IF NOT EXISTS keyvault_records (
      ic_number CHAR(12) NOT NULL PRIMARY KEY,
      user_id VARCHAR(191) NOT NULL,
      password_value TEXT NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS keyvault_admin_sessions (
      session_digest CHAR(64) NOT NULL PRIMARY KEY,
      csrf_token CHAR(43) NOT NULL,
      expires_at DATETIME(3) NOT NULL,
      INDEX idx_keyvault_admin_sessions_expiry (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await pool.query('SELECT 1');
}

try {
  await initializeDatabase();
  server.listen(port, '0.0.0.0', () => {
    console.log(`KeyVault server listening on port ${port}`);
  });
} catch {
  console.error('KeyVault could not start. Check the managed database and protected server configuration.');
  process.exitCode = 1;
}
