-- =====================================================================
-- TEST-CBT :: database/seed-superadmin.sql
-- FALLBACK bootstrap akun superadmin langsung di Neon — SQL MURNI,
-- tanpa meta-command psql, sehingga dapat dijalankan langsung di
-- Neon Console → SQL Editor (atau psql).
--
-- CATATAN: mekanisme UTAMA adalah seeding otomatis oleh migrasi Worker
-- (backend/src/migrate.js) saat `npx wrangler deploy`. Gunakan skrip ini
-- HANYA bila jalur utama tidak tersedia.
--
-- CARA PAKAI:
--   1. GANTI nilai password pada baris bertanda "<<< GANTI" (password
--      kuat & unik, minimal 8 karakter — disarankan 12+).
--   2. Jalankan seluruh skrip. IDEMPOTEN: aman diulang; akun superadmin
--      yang sudah ada (atau yang sudah Anda ganti passwordnya) TIDAK
--      pernah ditimpa.
--   3. Jalankan blok VERIFIKASI di bagian bawah: harus mengembalikan
--      tepat 1 baris dengan hash_prefix $2a$ (bcrypt pgcrypto).
--
-- KEAMANAN: password di-hash pgcrypto crypt(gen_salt('bf',11)) = bcrypt
-- — persis metode yang dipakai backend saat login (PASSWORD_SALT_METHOD='bf').
-- =====================================================================

BEGIN;

-- Ekstensi pgcrypto untuk bcrypt (idempotent)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Role aplikasi (idempotent)
INSERT INTO roles (name, description) VALUES
  ('SUPERADMIN', 'Pengelola sistem TEST-CBT'),
  ('PESERTA',    'Peserta seleksi CBT')
ON CONFLICT (name) DO NOTHING;

-- Akun superadmin utama — password di bawah adalah kredensial awal.
--                    ┌─────────────────────────── GANTI bila perlu ─────────────────────────┐
INSERT INTO users (username, password_hash, role_id, full_name, email, is_active)
SELECT
  'superadmin',                                                    -- <<< username superadmin
  crypt('Admin@2026!Kukar', gen_salt('bf', 11)),                   -- <<< GANTI password awal di sini
  (SELECT id FROM roles WHERE name = 'SUPERADMIN'),
  'Superadmin Utama',
  NULL,
  true
WHERE NOT EXISTS (
  SELECT 1 FROM users
  WHERE lower(username) = 'superadmin' AND deleted_at IS NULL
);

COMMIT;

-- ---------- VERIFIKASI (jalankan setelah COMMIT) ----------
-- Harus mengembalikan tepat 1 baris: role=SUPERADMIN, is_active=t, hash_prefix=$2a$11$
SELECT u.username, rr.name AS role, u.is_active,
       left(u.password_hash, 7) AS hash_prefix
FROM users u
JOIN roles rr ON rr.id = u.role_id
WHERE lower(u.username) = 'superadmin' AND u.deleted_at IS NULL;

-- Uji hash cocok dengan password (harus bernilai true):
SELECT (password_hash = crypt('Admin@2026!Kukar', password_hash)) AS password_cocok
FROM users WHERE lower(username) = 'superadmin' AND deleted_at IS NULL;
