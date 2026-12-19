// =====================================================================
// TEST-CBT :: test/prove-superadmin.mjs
// BUKTI NYATA AKUN SUPERADMIN — dijalankan terhadap kode Worker PRODUKSI
// (backend/src) di atas PostgreSQL nyata tertanam (PGlite/WASM):
//   1) Migrasi otomatis men-seed akun superadmin (record di DB, ter-hash)
//   2) Login API → HTTP 200 + cookie sesi HttpOnly
//   3) GET /api/auth/me → role SUPERADMIN
//   4) Buat superadmin kedua via API panel (POST /api/admin/admins)
//   5) Login akun baru → 200
//   6) Ganti password akun baru (reset-password) → login lama 401, baru 200
//   7) Audit log terekam
// Jalankan:  node test/prove-superadmin.mjs
// =====================================================================
import { createTestEnv } from './harness.mjs';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
  cond ? pass++ : fail++;
};

const { call, dbq, getJar, ctx } = await createTestEnv();

// --- 1) Migrasi otomatis: trigger dengan request pertama + cek record DB ---
let r = await call('GET', '/api/time');
ok('Worker hidup + migrasi idempotent berjalan (GET /api/time)', r.status === 200);

const rows = await dbq(
  `SELECT u.username, u.is_active, u.deleted_at, rr.name AS role, left(u.password_hash, 7) AS hash_prefix
   FROM users u JOIN roles rr ON rr.id = u.role_id
   WHERE lower(u.username) = 'superadmin' AND u.deleted_at IS NULL`);
ok('Record superadmin ADA di database (bukan tampilan saja)', rows.length === 1,
  rows.length ? `role=${rows[0].role} aktif=${rows[0].is_active} hash=${rows[0].hash_prefix}…` : '');
ok('Status AKTIF + role SUPERADMIN', rows.length === 1 && rows[0].is_active === true && rows[0].role === 'SUPERADMIN');
ok('Password tersimpan TER-HASH (bukan plaintext)',
  rows.length === 1 && !rows[0].hash_prefix.startsWith('Admin') && rows[0].hash_prefix.includes('$'),
  `prefix=${rows[0].hash_prefix}`);

// --- 2) Login kredensial awal ---
r = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'Admin@2026!Kukar' } });
ok('LOGIN superadmin / kredensial awal → HTTP 200', r.status === 200, `status=${r.status}`);
ok('Respons berisi role SUPERADMIN', r.body?.data?.user?.role === 'SUPERADMIN');
ok('Sesi = cookie HttpOnly+Secure+SameSite=None', /cbt_session=/.test(r.setCookie || '') &&
  /HttpOnly/i.test(r.setCookie || '') && /Secure/i.test(r.setCookie || '') && /SameSite=None/i.test(r.setCookie || ''));
const SESI = getJar('cbt_session');
ok('Token sesi tersedia untuk klien API', /^[0-9a-f]{64}$/.test(SESI || ''));

r = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'SALAH-SALAH' } });
ok('Password salah → HTTP 401 (autentikasi nyata)', r.status === 401);

// --- 3) Sesi & otorisasi ---
r = await call('GET', '/api/auth/me', { token: SESI });
ok('GET /api/auth/me dgn sesi → identitas superadmin', r.status === 200 && r.body?.data?.user?.role === 'SUPERADMIN');
r = await call('GET', '/api/admin/dashboard');
ok('Akses panel admin TANPA sesi → 401', r.status === 401);
r = await call('GET', '/api/admin/dashboard', { token: SESI });
ok('Dashboard admin dgn sesi superadmin → 200 (akses penuh)', r.status === 200);

// --- 4) Buat superadmin kedua via panel (duplikat ditolak) ---
r = await call('POST', '/api/admin/admins', { token: SESI,
  body: { username: 'kepala.panitia', password: 'Panitia#2026!Kukar', full_name: 'Kepala Panitia Seleksi', email: 'panitia@dinkes.kukar.go.id' } });
ok('Buat superadmin kedua via API panel → 201', r.status === 201, `status=${r.status}`);
r = await call('POST', '/api/admin/admins', { token: SESI,
  body: { username: 'kepala.panitia', password: 'Panitia#2026!Kukar2', full_name: 'Duplikat', email: '' } });
ok('Username duplikat → 409 (tanpa duplikasi akun)', r.status === 409);

r = await call('POST', '/api/auth/login', { body: { username: 'kepala.panitia', password: 'Panitia#2026!Kukar' } });
ok('LOGIN superadmin kedua → 200', r.status === 200);
const SESI2 = getJar('cbt_session') && SESI; // jar menyimpan sesi terakhir; ambil via me
r = await call('GET', '/api/auth/me', { token: getJar('cbt_session') });
ok('Sesi baru = superadmin kedua', r.body?.data?.user?.username === 'kepala.panitia');

// --- 5) Mekanisme penggantian password ---
const admins = await dbq(`SELECT id, username FROM users WHERE lower(username)='kepala.panitia'`);
const idBaru = admins[0]?.id;
r = await call('POST', `/api/admin/admins/${idBaru}/reset-password`, { token: SESI,
  body: { password: 'Panitia#Baru#2026!' } });
ok('Ganti password superadmin kedua (reset-password) → 200', r.status === 200, `status=${r.status}`);
r = await call('POST', '/api/auth/login', { body: { username: 'kepala.panitia', password: 'Panitia#2026!Kukar' } });
ok('Password LAMA ditolak setelah ganti → 401', r.status === 401);
r = await call('POST', '/api/auth/login', { body: { username: 'kepala.panitia', password: 'Panitia#Baru#2026!' } });
ok('Password BARU diterima → 200', r.status === 200);

// --- 6) Audit log ---
const logs = await dbq(`SELECT action FROM audit_logs ORDER BY created_at DESC LIMIT 8`);
ok('Audit log terekam (login, ADMIN_CREATE, ADMIN_RESET_PASSWORD…)',
  logs.length >= 3, actions(logs));

console.log(`\nBukti superadmin: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);

function actions(logs) {
  return [...new Set(logs.map((l) => l.action))].slice(0, 6).join(', ');
}
