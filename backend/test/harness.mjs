// =====================================================================
// TEST-CBT :: test/harness.mjs — Harness pengujian E2E
// ---------------------------------------------------------------------
// Menjalankan kode Worker ASLI (src/index.js) terhadap PostgreSQL lokal
// (PGlite/WASM). Kode API yang diuji 100% identik dengan produksi;
// hanya fungsi crypt/gen_salt pgcrypto diganti stub deterministik karena
// build pgcrypto PGlite tidak memuat bcrypt. Produksi Neon tetap bcrypt.
// Database dimulai KOSONG — pembuatan tabel & seed superadmin dilakukan
// oleh migrate.js (jalur migrasi produksi yang persis sama).
// =====================================================================
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { _setDriverFactory } from '../src/db.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))); // backend/

export async function createTestEnv() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.waitReady;

  // --- Database kosong; ekstensi pgcrypto + stub hash (hanya lingkungan uji).
  // CREATE EXTENSION dijalankan dahulu agar statement ekstensi pada migrasi
  // menjadi no-op dan tidak bentrok dengan stub.
  await db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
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

  // --- Driver PGlite dengan serialisasi ketat (satu koneksi) ---
  let chain = Promise.resolve();
  const enqueue = (fn) => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  };
  const run = async (text, params) => (await db.query(text, params)).rows;

  _setDriverFactory(() => ({
    q: (text, params = []) => enqueue(() => run(text, params)),
    tx: (fn) => enqueue(async () => {
      await db.query('BEGIN');
      try {
        const out = await fn(run);
        await db.query('COMMIT');
        return out;
      } catch (e) {
        try { await db.query('ROLLBACK'); } catch { /* abaikan */ }
        throw e;
      }
    }),
  }));

  // --- Konteks Worker palsu dengan drain() untuk audit deferred ---
  const waitPromises = [];
  const ctx = {
    waitUntil(p) { waitPromises.push(Promise.resolve(p)); },
    async drain() { const list = waitPromises.splice(0); await Promise.allSettled(list); },
  };

  // --- Pemanggil API: menjalankan worker.fetch() asli ---
  const worker = (await import('../src/index.js')).default;
  const env = {
    DATABASE_URL: 'pglite://local/test',
    ALLOWED_ORIGIN: '*',
    TZ_OFFSET_MINUTES: '480',
    PASSWORD_SALT_METHOD: 'stub',
    PASSWORD_SALT_ROUNDS: '4',
    BOOTSTRAP_SECRET: 'rahasia-bootstrap-uji-2026',
  };

  // Cookie jar sederhana untuk menguji sesi berbasis cookie HttpOnly
  const cookieJar = new Map();

  const call = async (method, path, { token, body, useCookie = false, clearJar = false } = {}) => {
    if (clearJar) cookieJar.clear();
    const headers = { 'Content-Type': 'application/json', 'X-CBT-Client': 'e2e-test' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    else if (useCookie && cookieJar.size) {
      headers['Cookie'] = [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const req = new Request(`https://api.testcbt.local${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await worker.fetch(req, env, ctx);
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      for (const part of setCookie.split(/,(?=[^;]+?=)/)) {
        const [pair] = part.split(';');
        const idx = pair.indexOf('=');
        const name = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (value === '') cookieJar.delete(name);
        else cookieJar.set(name, value);
      }
    }
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    await ctx.drain();
    return { status: res.status, body: json, headers: res.headers, setCookie };
  };

  // Akses DB langsung untuk asersi
  const dbq = (text, params = []) => enqueue(() => run(text, params));

  return { call, dbq, ctx, env, worker, getJar: (n) => cookieJar.get(n) || null, clearJar: () => cookieJar.clear() };
}

/** Waktu lokal WITA (YYYY-MM-DDTHH:mm) untuk input jadwal. */
export function localWita(minutesFromNow) {
  // dinding jam WITA = UTC + 8 jam (offset dikonversi balik oleh API)
  const d = new Date(Date.now() + minutesFromNow * 60000 + 480 * 60000);
  return d.toISOString().slice(0, 16);
}
