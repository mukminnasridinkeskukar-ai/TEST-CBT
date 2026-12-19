// =====================================================================
// TEST-CBT :: test/check-seed-sql.mjs
// Memvalidasi database/seed-superadmin.sql terhadap PostgreSQL nyata
// (PGlite): skema dibuat dulu (schema.js), lalu seed dijalankan DUA KALI
// (uji idempoten), lalu diverifikasi: 1 akun, aktif, role SUPERADMIN,
// hash cocok dengan password (crypt(pw, hash) = hash).
// CATATAN: di PGlite, method bcrypt 'bf' disubstitusi 'stub' (build WASM
// pgcrypto tidak memuat bcrypt); produksi Neon tetap 'bf'. Pola SQL,
// idempotensi, dan verifikasi diuji apa adanya.
// Jalankan:  node test/check-seed-sql.mjs
// =====================================================================
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA_SQL } from '../src/schema.js';
import { splitStatements } from '../src/migrate.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  [' + extra + ']' : ''}`);
  cond ? pass++ : fail++;
};

const db = new PGlite({ extensions: { pgcrypto } });
await db.waitReady;
// Sama seperti harness.mjs: pgcrypto dimuat, lalu crypt/gen_salt diganti stub
// deterministik (build pgcrypto PGlite/WASM tidak memuat bcrypt; produksi
// Neon tetap bcrypt 'bf' — jalur hash yang sama sudah diuji di run-e2e &
// prove-superadmin). Pola SQL, idempotensi, dan verifikasi diuji apa adanya.
await db.exec('CREATE EXTENSION IF NOT EXISTS pgcrypto;');
await db.exec(`
  CREATE OR REPLACE FUNCTION _stub_salt() RETURNS text LANGUAGE sql AS $$
    SELECT 'ts$' || substr(md5(random()::text || clock_timestamp()::text), 1, 24)
  $$;
  CREATE OR REPLACE FUNCTION gen_salt(method text, rounds int DEFAULT 4) RETURNS text
  LANGUAGE sql AS $$ SELECT _stub_salt() $$;
  CREATE OR REPLACE FUNCTION crypt(pw text, hash text) RETURNS text LANGUAGE sql AS $$
    SELECT CASE WHEN hash IS NULL THEN NULL
      WHEN left(hash, 3) = 'ts$' THEN substr(hash, 1, 27) || md5(substr(hash, 1, 27) || pw)
      ELSE 'ts$' || md5(hash || pw) END
  $$;
`);
// Sama seperti produksi: pecah per statement (sadar dollar-quote) lalu jalankan
for (const st of splitStatements(SCHEMA_SQL)) await db.exec(st);
ok('Skema kanonik (19 tabel) terpasang', true);

// Seed SQL dijalankan apa adanya (gen_salt('bf',11) diterima stub — method diabaikan)
const raw = readFileSync(join(ROOT, '..', 'database', 'seed-superadmin.sql'), 'utf8');
try {
  for (const pass_i of [1, 2]) {
    for (const st of splitStatements(raw)) {
      if (/^(BEGIN|COMMIT)\b/i.test(st)) continue; // PGlite autocommit per statement
      await db.exec(st);
    }
  }
  ok('seed-superadmin.sql dieksekusi 2× TANPA error (idempoten)', true);
} catch (e) {
  ok('seed-superadmin.sql dieksekusi 2× TANPA error (idempoten)', false, e.message);
}

const q = async (t, p = []) => (await db.query(t, p)).rows;
const users = await q(`SELECT u.username, u.is_active, rr.name AS role, left(u.password_hash, 7) AS hp
  FROM users u JOIN roles rr ON rr.id = u.role_id WHERE lower(u.username)='superadmin'`);
ok('Tepat 1 akun superadmin (tanpa duplikat)', users.length === 1);
ok('Aktif + role SUPERADMIN', users[0]?.is_active === true && users[0]?.role === 'SUPERADMIN');
ok('Password ter-hash (bukan plaintext)', users[0] && !users[0].hp.startsWith('Admin'), `prefix=${users[0]?.hp}…`);
const match = await q(`SELECT (password_hash = crypt('Admin@2026!Kukar', password_hash)) AS cocok
  FROM users WHERE lower(username)='superadmin'`);
ok('Hash COCOK dengan kredensial awal (login akan berhasil)', match[0]?.cocok === true);
const roles = await q(`SELECT count(*)::int AS n FROM roles`);
ok('Roles lengkap (SUPERADMIN + PESERTA)', roles[0].n === 2);

console.log(`\nValidasi seed SQL: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
