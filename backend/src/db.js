// =====================================================================
// TEST-CBT :: db.js — Akses Neon PostgreSQL
// ---------------------------------------------------------------------
// - q()   : kueri tunggal stateless melalui HTTP driver Neon (cepat,
//           cocok untuk autosave jawaban).
// - tx()  : transaksi penuh melalui WebSocket Client (BEGIN/COMMIT/
//           ROLLBACK) untuk operasi multi-statement atomik.
// - _setDriverFactory() dipakai HANYA oleh test harness lokal untuk
//   menyuntikkan driver PostgreSQL lokal; produksi tidak pernah
//   menyentuhnya.
// =====================================================================
import { neon, Client } from '@neondatabase/serverless';

let _httpSql = null;
let _driverFactory = null; // dipakai test harness (tidak dipakai produksi)

export function _setDriverFactory(fn) {
  _driverFactory = fn;
}

function requireDb(env) {
  if (_driverFactory) return _driverFactory(env);
  if (!env || !env.DATABASE_URL) {
    const e = new Error('DATABASE_URL belum dikonfigurasi di Worker (wrangler secret put DATABASE_URL).');
    e.status = 503;
    e.code = 'DB_NOT_CONFIGURED';
    throw e;
  }
  if (!_httpSql) _httpSql = neon(env.DATABASE_URL);
  return null;
}

async function neonTx(env, fn) {
  const client = new Client(env.DATABASE_URL);
  await client.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(async (text, params) => (await client.query(text, params)).rows);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* abaikan */ }
    throw e;
  } finally {
    try { await client.end(); } catch { /* abaikan */ }
  }
}

/** Kueri tunggal — selalu mengembalikan array baris (objects). */
export async function q(env, text, params = []) {
  const d = requireDb(env);
  if (d) return d.q(text, params);
  return await _httpSql(text, params);
}

/** Transaksi atomik: fn(run) menerima fungsi run(text, params) → rows. */
export async function tx(env, fn) {
  const d = requireDb(env);
  if (d) return d.tx(fn);
  return neonTx(env, fn);
}
