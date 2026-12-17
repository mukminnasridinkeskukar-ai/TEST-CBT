// =====================================================================
// TEST-CBT :: routes-auth.js — Login, logout, sesi, bootstrap superadmin
// =====================================================================
import { q } from './db.js';
import { createSession, revokeSession, hashPasswordExpr, sessionCookie, clearSessionCookie, COOKIE_NAME } from './auth.js';
import {
  HttpError, json, readJson, rateLimit, clientIp, userAgent,
  reqStr, reqPassword, username, audit, nowISO,
} from './util.js';

async function sha256hex(str) {
  const data = new TextEncoder().encode(str);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getParticipantProfile(env, userId) {
  const rows = await q(
    env,
    `SELECT p.id, p.participant_code, p.full_name, p.status, p.photo_data,
            f.name AS formation_name, f.code AS formation_code
     FROM participants p
     LEFT JOIN formations f ON f.id = p.formation_id
     WHERE p.user_id = $1 AND p.deleted_at IS NULL`,
    [userId]
  );
  return rows[0] || null;
}

// ---------------------------------------------------------------------
// POST /api/auth/login
// ---------------------------------------------------------------------
export async function login(request, env, ctx) {
  const ip = clientIp(request);
  const ua = userAgent(request);
  const body = await readJson(request);
  const uname = reqStr(body.username, 'Username', 1, 64);
  const pw = reqStr(body.password, 'Password', 1, 72);
  rateLimit(`login:${ip}:${uname.toLowerCase()}`, 10, 5 * 60 * 1000);
  rateLimit(`login-ip:${ip}`, 40, 5 * 60 * 1000);

  const rows = await q(
    env,
    `SELECT u.id, u.username, u.full_name, u.is_active, r.name AS role,
            (u.password_hash = crypt($2, u.password_hash)) AS pw_ok
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE lower(u.username) = lower($1) AND u.deleted_at IS NULL`,
    [uname, pw]
  );

  const user = rows[0];
  if (!user || !user.pw_ok) {
    audit(env, ctx, { action: 'LOGIN_FAIL', entityType: 'user', detail: { username: uname }, ip, userAgent: ua });
    throw new HttpError(401, 'LOGIN_FAILED', 'Username atau password salah.');
  }
  if (!user.is_active) {
    audit(env, ctx, { userId: user.id, action: 'LOGIN_INACTIVE', entityType: 'user', entityId: user.id, ip, userAgent: ua });
    throw new HttpError(403, 'ACCOUNT_INACTIVE', 'Akun Anda dinonaktifkan. Hubungi panitia.');
  }

  const token = await createSession(env, ctx, user.id, ip, ua);
  await q(env, `UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);

  const participant = user.role === 'PESERTA' ? await getParticipantProfile(env, user.id) : null;

  audit(env, ctx, {
    userId: user.id, participantId: participant?.id || null,
    action: 'LOGIN_OK', entityType: 'user', entityId: user.id, ip, userAgent: ua,
  });

  // Sesi tersimpan di server (tabel sessions). Browser menerima cookie
  // HttpOnly+Secure+SameSite=None; token TIDAK disimpan di storage JS.
  return json({
    ok: true,
    data: {
      server_time: nowISO(),
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
      },
      participant,
    },
  }, 200, { 'Set-Cookie': sessionCookie(token) });
}

// ---------------------------------------------------------------------
// POST /api/auth/logout
// ---------------------------------------------------------------------
export async function logout(request, env, ctx, { auth }) {
  // Terima token dari cookie sesi (utama) atau Authorization (fallback)
  const raw = request.headers.get('Cookie') || '';
  const cm = raw.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([A-Za-z0-9]{32,128})`));
  const header = request.headers.get('Authorization') || '';
  const bm = header.match(/^Bearer\s+(\S{32,128})$/i);
  const tokenValue = cm ? cm[1] : (bm ? bm[1] : null);
  if (tokenValue) await revokeSession(env, tokenValue);
  if (auth) {
    audit(env, ctx, { userId: auth.userId, action: 'LOGOUT', entityType: 'user', entityId: auth.userId });
  }
  return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
}

// ---------------------------------------------------------------------
// GET /api/auth/me
// ---------------------------------------------------------------------
export async function me(request, env, ctx, { auth }) {
  const participant = auth.role === 'PESERTA' ? await getParticipantProfile(env, auth.userId) : null;
  return json({
    ok: true,
    data: {
      user: { id: auth.userId, username: auth.username, full_name: auth.fullName, role: auth.role },
      participant,
      server_time: nowISO(),
    },
  });
}

// ---------------------------------------------------------------------
// GET /api/time  — sinkronisasi jam (publik)
// ---------------------------------------------------------------------
export async function serverTime() {
  return json({ ok: true, data: { server_time: nowISO() } });
}

// ---------------------------------------------------------------------
// POST /api/setup/bootstrap — buat SUPERADMIN pertama (sekali saja)
// ---------------------------------------------------------------------
export async function bootstrap(request, env, ctx) {
  const ip = clientIp(request);
  const ua = userAgent(request);
  rateLimit(`bootstrap:${ip}`, 5, 15 * 60 * 1000);
  if (!env.BOOTSTRAP_SECRET) {
    throw new HttpError(503, 'BOOTSTRAP_DISABLED', 'BOOTSTRAP_SECRET belum diatur di Worker.');
  }
  const body = await readJson(request);
  const secret = reqStr(body.bootstrap_secret || body.secret, 'Secret', 8, 200);
  if ((await sha256hex(secret)) !== (await sha256hex(env.BOOTSTRAP_SECRET))) {
    throw new HttpError(403, 'BOOTSTRAP_FORBIDDEN', 'Secret bootstrap salah.');
  }
  const uname = username(body.username);
  const pw = reqPassword(body.password);
  const fullName = reqStr(body.full_name, 'Nama lengkap', 3, 150);

  const existing = await q(
    env,
    `SELECT count(*) AS n FROM users u JOIN roles r ON r.id = u.role_id
     WHERE r.name = 'SUPERADMIN' AND u.deleted_at IS NULL`
  );
  if (Number(existing[0].n) > 0) {
    throw new HttpError(409, 'BOOTSTRAP_DONE', 'Superadmin sudah ada. Fitur bootstrap dinonaktifkan.');
  }

  const created = await q(
    env,
    `INSERT INTO users (username, password_hash, role_id, full_name)
     VALUES ($1, ${hashPasswordExpr(env, 2)}, (SELECT id FROM roles WHERE name='SUPERADMIN'), $3)
     RETURNING id, username, full_name`,
    [uname, pw, fullName]
  );
  audit(env, ctx, {
    userId: created[0].id, action: 'BOOTSTRAP_ADMIN', entityType: 'user',
    entityId: created[0].id, detail: { username: uname }, ip, userAgent: ua,
  });
  return json({ ok: true, data: { user: created[0], message: 'Superadmin pertama berhasil dibuat.' } }, 201);
}
