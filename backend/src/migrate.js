// =====================================================================
// TEST-CBT :: migrate.js — Inisialisasi database otomatis & idempotent
// ---------------------------------------------------------------------
// Dijalankan otomatis pada permintaan pertama setiap isolate Worker (dan
// oleh cron). Aman dipanggil berulang:
//   • Tabel/index dibuat dengan IF NOT EXISTS — struktur yang sudah ada
//     tidak diubah; data pengguna TIDAK pernah dihapus/ditimpa.
//   • Seed peran/kategori/pengaturan dengan ON CONFLICT DO NOTHING.
//   • Akun SUPERADMIN dipastikan ADA, AKTIF, ber-role superadmin, dan
//     (default) dapat login dengan kredensial awal; password bcrypt via
//     pgcrypto — bukan plaintext. Tanpa duplikat (lookup lower(username)).
//   • Advisory lock mencegah dua isolate bermigrasi serentak.
//   • Pemeriksaan akun superadmin diulang sekali per isolate (hemat namun
//     menjaga jaminan kredensial), DDL penuh hanya saat versi naik.
// =====================================================================
import { q, tx } from './db.js';
import { hashPasswordExpr } from './auth.js';
import { audit } from './util.js';
import { SCHEMA_SQL } from './schema.js';

const MIGRATION_VERSION = 1;

export const DEFAULT_SUPERADMIN_USERNAME = 'superadmin';
export const DEFAULT_SUPERADMIN_PASSWORD = 'Admin@2026!Kukar';

let _migrated = false;     // DDL penuh sudah dipastikan (isolate ini)
let _superChecked = false; // akun superadmin sudah dipastikan (isolate ini)

/** Hanya untuk pengujian: paksa pemeriksaan ulang pada isolate ini. */
export function _resetMigrateMemo() {
  _migrated = false;
  _superChecked = false;
}

/** Pecah SQL menjadi statement tunggal (sadar dollar-quote, kutip, komentar). */
export function splitStatements(sql) {
  const out = [];
  let cur = '';
  let inSingle = false;
  let inDollar = false;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const two = sql.slice(i, i + 2);
    if (inDollar) {
      cur += c;
      if (two === '$$') { inDollar = false; cur += '$'; i++; }
      continue;
    }
    if (inSingle) {
      cur += c;
      if (c === "'") {
        if (sql[i + 1] === "'") { cur += "'"; i++; }
        else inSingle = false;
      }
      continue;
    }
    if (two === '$$') { inDollar = true; cur += '$$'; i++; continue; }
    if (c === "'") { inSingle = true; cur += c; continue; }
    if (two === '--') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end;
      cur += '\n';
      continue;
    }
    if (two === '/*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function superadminConfig(env) {
  return {
    username: String(env.SUPERADMIN_USERNAME || DEFAULT_SUPERADMIN_USERNAME).trim(),
    password: String(env.SUPERADMIN_PASSWORD || DEFAULT_SUPERADMIN_PASSWORD),
    enforce: String(env.SUPERADMIN_ENFORCE_CREDENTIALS || 'true') !== 'false',
  };
}

/**
 * Pastikan akun superadmin ada, aktif, ber-role SUPERADMIN, dan (default)
 * dapat login dengan kredensial awal. Mengembalikan aksi yang dilakukan.
 */
async function ensureSuperadmin(run, env) {
  const { username, password, enforce } = superadminConfig(env);
  const role = await run(`SELECT id FROM roles WHERE name = 'SUPERADMIN' LIMIT 1`);
  if (!role.length) throw new Error('Role SUPERADMIN tidak ditemukan setelah seed.');

  const existing = await run(
    `SELECT u.id, u.is_active, u.deleted_at, r.name AS role,
            (u.password_hash = crypt($1, u.password_hash)) AS pw_ok
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE lower(u.username) = lower($2)
     ORDER BY u.created_at LIMIT 1`,
    [password, username]
  );

  if (!existing.length) {
    const created = await run(
      `INSERT INTO users (username, password_hash, role_id, full_name, is_active)
       VALUES ($1, ${hashPasswordExpr(env, 2)}, $3, $4, true)
       RETURNING id`,
      [username, password, role[0].id, 'Administrator CBT']
    );
    return { action: 'created', userId: created[0].id };
  }

  const u = existing[0];
  let changed = false;
  if (u.deleted_at) {
    await run(`UPDATE users SET deleted_at = NULL WHERE id = $1`, [u.id]);
    changed = true;
  }
  if (!u.is_active) {
    await run(`UPDATE users SET is_active = true WHERE id = $1`, [u.id]);
    changed = true;
  }
  if (u.role !== 'SUPERADMIN') {
    await run(`UPDATE users SET role_id = $2 WHERE id = $1`, [u.id, role[0].id]);
    changed = true;
  }
  if (!u.pw_ok) {
    if (enforce) {
      // Kredensial awal WAJIB dapat dipakai login — sinkronkan hash bcrypt.
      await run(
        `UPDATE users SET password_hash = ${hashPasswordExpr(env, 2)} WHERE id = $1`,
        [u.id, password]
      );
      await run(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [u.id]);
      return { action: 'password-reset', userId: u.id };
    }
    return { action: 'password-left', userId: u.id };
  }
  return { action: changed ? 'verified-fixed' : 'verified', userId: u.id };
}

/**
 * Jalankan migrasi/pemeriksaan bila diperlukan (idempotent). Dipanggil di
 * awal setiap request; setelah sukses pertama per isolate, hanya memo.
 */
export async function ensureMigrated(env, ctx) {
  if (_migrated && _superChecked) return;

  let versionOk = false;
  try {
    const probe = await q(env, `SELECT version FROM _migrations ORDER BY version DESC LIMIT 1`);
    versionOk = probe.length && Number(probe[0].version) >= MIGRATION_VERSION;
  } catch {
    versionOk = false; // _migrations belum ada → migrasi penuh
  }

  const needFull = !versionOk || !_migrated;
  const needSuper = !_superChecked;
  if (!needFull && !needSuper) {
    _migrated = true;
    _superChecked = true;
    return;
  }

  const statements = needFull ? splitStatements(SCHEMA_SQL) : null;
  if (statements && statements.length < 10) throw new Error('Skema migrasi tidak lengkap.');

  let migratedNow = false;
  const result = await tx(env, async (run) => {
    await run(`SELECT pg_advisory_lock(hashtext('cbt_migration'))`);
    try {
      let superadmin = null;
      if (needFull) {
        // Tabel versi dibuat lebih dulu agar re-check tidak meng-abort
        // transaksi pada database yang masih kosong.
        await run(
          `CREATE TABLE IF NOT EXISTS _migrations (version int PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`
        );
        // Cek ulang di dalam lock (isolate lain mungkin sudah bermigrasi)
        const re = await run(`SELECT version FROM _migrations ORDER BY version DESC LIMIT 1`);
        if (!(re.length && Number(re[0].version) >= MIGRATION_VERSION)) {
          for (const st of statements) await run(st);
          await run(
            `INSERT INTO _migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
            [MIGRATION_VERSION]
          );
          migratedNow = true;
        }
      }
      if (needSuper) superadmin = await ensureSuperadmin(run, env);
      return { superadmin };
    } finally {
      await run(`SELECT pg_advisory_unlock(hashtext('cbt_migration'))`).catch(() => {});
    }
  });

  _migrated = true;
  _superChecked = true;
  // Audit di luar transaksi (audit memakai koneksi q terpisah)
  if (migratedNow) {
    audit(env, ctx, {
      action: 'DB_MIGRATE',
      entityType: 'database',
      detail: { version: MIGRATION_VERSION, statements: statements.length },
    });
  }
  if (result?.superadmin && result.superadmin.action !== 'verified') {
    audit(env, ctx, {
      action: 'SUPERADMIN_ENSURE',
      entityType: 'user',
      entityId: result.superadmin.userId,
      detail: { action: result.superadmin.action },
    });
  }
  return result;
}
