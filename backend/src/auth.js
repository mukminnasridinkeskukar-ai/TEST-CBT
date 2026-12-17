// =====================================================================
// TEST-CBT :: auth.js — Autentikasi sesi token & hashing password
// ---------------------------------------------------------------------
// Password di-hash dengan bcrypt di dalam PostgreSQL (pgcrypto crypt),
// sehingga tidak ada operasi hashing berat di Worker. Kredensial database
// hanya ada di environment variables Worker, tidak pernah di frontend.
// =====================================================================
import { q } from './db.js';
import { HttpError } from './util.js';

const SESSION_TTL_HOURS = 12;
export const COOKIE_NAME = 'cbt_session';

/**
 * Cookie sesi berbasis server: HttpOnly (tidak terbaca JavaScript), Secure
 * (khusus HTTPS), SameSite=None (frontend GitHub Pages ↔ API Workers lintas
 * situs; None mewajibkan Secure). Token TIDAK disimpan di storage browser.
 */
export function sessionCookie(token, maxAgeSec = SESSION_TTL_HOURS * 3600) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${maxAgeSec}`;
}

export function clearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`;
}

function getCookieToken(request) {
  const raw = request.headers.get('Cookie') || '';
  const m = raw.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([A-Za-z0-9]{32,128})`));
  return m ? m[1] : null;
}

function getBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const m = header.match(/^Bearer\s+(\S{32,128})$/i);
  return m ? m[1] : null;
}

function sha256hex(str) {
  const data = new TextEncoder().encode(str);
  return crypto.subtle.digest('SHA-256', data).then((buf) =>
    Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')
  );
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Validasi dan susun ekspresi SQL pgcrypto untuk hash password baru. */
export function hashPasswordExpr(env, paramIndex) {
  const method = String(env.PASSWORD_SALT_METHOD || 'bf').toLowerCase();
  if (!/^[a-z0-9]{1,10}$/.test(method)) throw new HttpError(500, 'CONFIG_ERROR', 'PASSWORD_SALT_METHOD tidak valid.');
  const rounds = Number.parseInt(env.PASSWORD_SALT_ROUNDS || '11', 10);
  if (!Number.isInteger(rounds) || rounds < 4 || rounds > 31) {
    throw new HttpError(500, 'CONFIG_ERROR', 'PASSWORD_SALT_ROUNDS tidak valid.');
  }
  return `crypt($${paramIndex}, gen_salt('${method}', ${rounds}))`;
}

/** Buat sesi login baru, kembalikan token bearer. */
export async function createSession(env, ctx, userId, ip, ua) {
  const token = randomToken();
  const tokenHash = await sha256hex(token);
  await q(
    env,
    `INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     VALUES ($1,$2, now() + interval '${SESSION_TTL_HOURS} hours', $3,$4)`,
    [userId, tokenHash, ip, (ua || '').slice(0, 280)]
  );
  return token;
}

export async function revokeSession(env, token) {
  const tokenHash = await sha256hex(token);
  await q(env, `UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [tokenHash]);
}

export async function revokeAllUserSessions(env, userId) {
  await q(env, `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
}

/** Ambil konteks auth dari cookie sesi (utama) atau header Authorization (fallback API client). */
export async function authenticate(request, env, ctx) {
  const token = getCookieToken(request) || getBearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256hex(token);
  const rows = await q(
    env,
    `SELECT u.id, u.username, u.full_name, u.is_active, r.name AS role, s.id AS session_id
     FROM sessions s
     JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
     JOIN roles r ON r.id = u.role_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [tokenHash]
  );
  if (!rows.length) return null;
  const u = rows[0];
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(
      q(env, `UPDATE sessions SET last_used_at = now() WHERE id = $1`, [u.session_id]).catch(() => {})
    );
  }
  return { userId: u.id, username: u.username, fullName: u.full_name, isActive: u.is_active, role: u.role, sessionId: u.session_id };
}

export function requireAuth(auth) {
  if (!auth) throw new HttpError(401, 'UNAUTHENTICATED', 'Sesi tidak valid atau telah berakhir. Silakan login kembali.');
  if (!auth.isActive) throw new HttpError(403, 'ACCOUNT_INACTIVE', 'Akun Anda dinonaktifkan. Hubungi panitia.');
}

export function requireRole(auth, role) {
  requireAuth(auth);
  if (auth.role !== role) {
    throw new HttpError(403, 'FORBIDDEN', 'Anda tidak memiliki izin untuk mengakses sumber daya ini.');
  }
}
