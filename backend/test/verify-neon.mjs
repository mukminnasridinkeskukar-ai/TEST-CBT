// =====================================================================
// TEST-CBT :: test/verify-neon.mjs
// VERIFIKASI AKUN SUPERADMIN & KONEKSI DI NEON PRODUKSI.
// Jalankan SETELAH `npx wrangler deploy` (migrasi otomatis men-seed akun):
//
//   cd backend
//   DATABASE_URL="postgres://…neon.tech/db?sslmode=require" \
//   API_BASE="https://test-cbt-api.<akun>.workers.dev" \
//   SUPERADMIN_PASSWORD="Admin@2026!Kukar" \
//   node test/verify-neon.mjs
//
// (PowerShell:  $env:DATABASE_URL="…"; $env:API_BASE="…"; node test/verify-neon.mjs)
// Kredensial HANYA dibaca dari environment — tidak pernah dicetak/di-log.
// Exit code 0 = semua verifikasi lulus; 1 = ada yang gagal.
// =====================================================================
import { neon } from '@neondatabase/serverless';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
  cond ? pass++ : fail++;
};

const DATABASE_URL = process.env.DATABASE_URL;
const API_BASE = (process.env.API_BASE || '').replace(/\/+$/, '');
const USER = process.env.SUPERADMIN_USERNAME || 'superadmin';
const PASS = process.env.SUPERADMIN_PASSWORD;

if (!DATABASE_URL) {
  console.error('Gunakan: DATABASE_URL="postgres://…" node test/verify-neon.mjs  (opsional: API_BASE, SUPERADMIN_PASSWORD)');
  process.exit(1);
}

const sql = neon(DATABASE_URL);

// ---------- 1) Koneksi & struktur ----------
let tables = [];
try {
  const r = await sql(`SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`);
  tables = r.map((x) => x.tablename);
  ok('Koneksi Neon PostgreSQL BERHASIL', true, `${tables.length} tabel`);
} catch (e) {
  ok('Koneksi Neon PostgreSQL BERHASIL', false, e.message);
  console.log(`\nHasil: 0 pass, 1 fail`);
  process.exit(1);
}
const WAJIB = ['users', 'roles', 'participants', 'formations', 'questions', 'question_categories',
  'question_options', 'exam_settings', 'exam_schedules', 'schedule_participants', 'question_packages',
  'package_questions', 'participant_exams', 'exam_sessions', 'participant_exam_questions',
  'participant_answers', 'exam_results', 'sessions', 'audit_logs'];
const kurang = WAJIB.filter((t) => !tables.includes(t));
ok('Skema lengkap — 19 tabel inti aplikasi tersedia', kurang.length === 0,
  kurang.length ? `kurang: ${kurang.join(',')}` : '19/19 ada');

// ---------- 2) Record superadmin ----------
let adm = [];
try {
  adm = await sql(
    `SELECT u.id, u.username, u.full_name, u.is_active, u.deleted_at, rr.name AS role,
            left(u.password_hash, 7) AS hash_prefix, length(u.password_hash) AS hash_len
     FROM users u JOIN roles rr ON rr.id = u.role_id
     WHERE lower(u.username) = $1 AND u.deleted_at IS NULL`, [USER.toLowerCase()]);
} catch { /* ditangani di bawah */ }
ok(`Record superadmin "${USER}" ADA di Neon`, adm.length === 1);
if (adm.length === 1) {
  ok('Role = SUPERADMIN', adm[0].role === 'SUPERADMIN', `role=${adm[0].role}`);
  ok('Status AKTIF', adm[0].is_active === true);
  ok('Password TER-HASH bcrypt (pgcrypto gen_salt bf)',
    /^\$2[aby]\$/.test(adm[0].hash_prefix) || /^\w{1,4}\$/.test(adm[0].hash_prefix),
    `prefix=${adm[0].hash_prefix}… len=${adm[0].hash_len}`);
} else {
  ok('Role = SUPERADMIN', false, 'akun tidak ditemukan → jalankan npx wrangler deploy (migrasi otomatis)');
  ok('Status AKTIF', false);
  ok('Password TER-HASH bcrypt', false);
}

// ---------- 3) Data aplikasi ----------
const cnt = async (t) => Number((await sql(`SELECT count(*)::int AS n FROM ${t}`))[0].n);
const stat = {};
for (const t of ['participants', 'questions', 'exam_schedules', 'exam_results']) {
  try { stat[t] = await cnt(t); } catch { stat[t] = -1; }
}
ok('Tabel data aplikasi terbaca', Object.values(stat).every((v) => v >= 0),
  Object.entries(stat).map(([k, v]) => `${k}=${v}`).join(' '));

// ---------- 4) Login nyata via API (jika API_BASE di-set) ----------
if (API_BASE) {
  if (!PASS) {
    ok('Login via API', false, 'set SUPERADMIN_PASSWORD di environment untuk uji login');
  } else {
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CBT-Client': 'verify-neon' },
        body: JSON.stringify({ username: USER, password: PASS }),
      });
      ok(`LOGIN ${USER} via API produksi → 200`, res.status === 200, `status=${res.status}`);
      const cookie = (res.headers.get('set-cookie') || '').match(/cbt_session=([^;]+)/)?.[1];
      ok('Cookie sesi HttpOnly diterbitkan', !!cookie);
      if (cookie) {
        const me = await fetch(`${API_BASE}/api/auth/me`, { headers: { Cookie: `cbt_session=${cookie}` } });
        const meBody = await me.json().catch(() => null);
        ok('Sesi valid → /api/auth/me role SUPERADMIN',
          me.status === 200 && meBody?.data?.user?.role === 'SUPERADMIN', `status=${me.status}`);
      }
      const dash = await fetch(`${API_BASE}/api/admin/dashboard`, { headers: { Cookie: `cbt_session=${cookie}` } });
      ok('Akses penuh panel admin (dashboard) → 200', dash.status === 200, `status=${dash.status}`);
    } catch (e) {
      ok('Login via API', false, e.message);
    }
  }
} else {
  console.log('INFO  API_BASE tidak di-set — lewati uji login via API (cek DB saja).');
}

console.log(`\nHasil: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
