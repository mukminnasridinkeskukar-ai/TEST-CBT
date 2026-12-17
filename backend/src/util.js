// =====================================================================
// TEST-CBT :: util.js — Helper umum backend
// =====================================================================
import { q } from './db.js';

/** Kesalahan terkontrol yang diterjemahkan menjadi respons JSON. */
export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export function corsHeaders(env, request) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const origin = request.headers.get('Origin') || '';
  // Sesi berbasis cookie memerlukan Allow-Credentials + origin eksplisit
  // (bukan '*') untuk request lintas origin.
  let allowOrigin;
  if (allowed === '*') {
    allowOrigin = origin || '*'; // mode pengembangan lokal
  } else {
    const list = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = list.includes(origin) ? origin : (list[0] || '');
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-CBT-Client',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** Baca body JSON dengan batas ukuran. */
export async function readJson(request, maxBytes = 2 * 1024 * 1024) {
  const raw = await request.text();
  if (raw.length > maxBytes) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Ukuran data terlalu besar.');
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Format JSON tidak valid.');
  }
}

export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

export function userAgent(request) {
  return (request.headers.get('User-Agent') || '').slice(0, 280);
}

// ---------------------------------------------------------------------
// Rate limiting sederhana (per-isolate, lapisan pertama; dilindungi pula
// oleh batas Neon dan praktik keamanan di sisi klien).
// ---------------------------------------------------------------------
const buckets = new Map();

export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let arr = buckets.get(key);
  if (!arr) {
    arr = [];
    buckets.set(key, arr);
  }
  while (arr.length && now - arr[0] > windowMs) arr.shift();
  if (arr.length >= max) {
    const retryAfter = Math.ceil((windowMs - (now - arr[0])) / 1000);
    throw new HttpError(429, 'RATE_LIMITED', `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`, { retry_after: retryAfter });
  }
  arr.push(now);
  if (buckets.size > 5000) {
    // pencegahan kebocoran memori pada isolate berumur panjang
    for (const [k, v] of buckets) {
      if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
    }
  }
}

// ---------------------------------------------------------------------
// Validator
// ---------------------------------------------------------------------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(v, name = 'ID') {
  if (typeof v !== 'string' || !UUID_RE.test(v)) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} tidak valid.`);
  }
  return v;
}

export function reqStr(v, name, min = 1, max = 500) {
  if (typeof v !== 'string' || v.trim().length < min || v.trim().length > max) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'),
      `${name} wajib diisi (${min}-${max} karakter).`);
  }
  return v.trim();
}

export function optStr(v, name, max = 500) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > max) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} maksimal ${max} karakter.`);
  }
  const t = v.trim();
  return t === '' ? null : t;
}

export function reqInt(v, name, min, max) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} harus angka ${min}-${max}.`);
  }
  return n;
}

export function reqBool(v, name) {
  if (typeof v !== 'boolean') throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} harus boolean.`);
  return v;
}

export function optBool(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v;
  throw new HttpError(400, 'INVALID_BOOLEAN', 'Nilai boolean tidak valid.');
}

export function oneOf(v, values, name) {
  if (!values.includes(v)) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} harus salah satu dari: ${values.join(', ')}.`);
  }
  return v;
}

export function labelABCDE(v, name = 'Label') {
  return oneOf(v, ['A', 'B', 'C', 'D', 'E'], name);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function emailish(v, name = 'Email') {
  const s = optStr(v, name, 150);
  if (s && !EMAIL_RE.test(s)) throw new HttpError(400, 'INVALID_EMAIL', `${name} tidak valid.`);
  return s;
}

export function reqPassword(v, name = 'Password', min = 8, max = 72) {
  if (typeof v !== 'string' || v.length < min || v.length > max) {
    throw new HttpError(400, 'INVALID_PASSWORD', `${name} harus ${min}-${max} karakter.`);
  }
  return v;
}

export function username(v) {
  const s = reqStr(v, 'Username', 4, 64);
  if (!/^[a-zA-Z0-9._-]+$/.test(s)) {
    throw new HttpError(400, 'INVALID_USERNAME', 'Username hanya boleh huruf, angka, titik, garis bawah, dan strip.');
  }
  return s;
}

export function nik16(v) {
  const s = reqStr(v, 'NIK', 16, 16);
  if (!/^\d{16}$/.test(s)) throw new HttpError(400, 'INVALID_NIK', 'NIK harus 16 digit angka.');
  return s;
}

/** Validasi foto data URL (JPEG/PNG/WEBP) dengan batas ukuran. */
export function photoDataUrl(v, maxKB = 400) {
  const s = optStr(v, 'Foto', Math.ceil(maxKB * 1024 * 1.4));
  if (!s) return null;
  const m = s.match(/^data:image\/(jpeg|jpg|png|webp);base64,/);
  if (!m) throw new HttpError(400, 'INVALID_PHOTO', 'Foto harus berformat data URL JPEG/PNG/WEBP.');
  const base64 = s.slice(s.indexOf(',') + 1);
  const bytes = Math.floor(base64.length * 0.75);
  if (bytes > maxKB * 1024) {
    throw new HttpError(400, 'PHOTO_TOO_LARGE', `Foto maksimal ${maxKB} KB setelah kompresi.`);
  }
  return s;
}

/** Tanggal lokal "YYYY-MM-DDTHH:mm" (zona pelaksanaan) → ISO UTC. */
export function localToUtcISO(v, offsetMinutes, name = 'Waktu') {
  const s = reqStr(v, name, 16, 30);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(:\d{2})?$/);
  if (!m) throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} format harus YYYY-MM-DD HH:mm.`);
  const [, y, mo, d, h, mi] = m;
  const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi) - offsetMinutes * 60000);
  if (Number.isNaN(dt.getTime())) throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} tidak valid.`);
  return dt.toISOString();
}

export function reqDateISO(v, name = 'Tanggal') {
  const s = reqStr(v, name, 10, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new HttpError(400, 'INVALID_' + name.toUpperCase().replace(/-/g, '_'), `${name} format harus YYYY-MM-DD.`);
  }
  return s;
}

// ---------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------
export function audit(env, ctx, entry) {
  const run = (async () => {
    try {
      await q(
        env,
        `INSERT INTO audit_logs (user_id, participant_id, action, entity_type, entity_id, detail, ip_address, user_agent)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)`,
        [
          entry.userId || null,
          entry.participantId || null,
          entry.action,
          entry.entityType || null,
          entry.entityId || null,
          JSON.stringify(entry.detail || {}),
          entry.ip || null,
          (entry.userAgent || '').slice(0, 280),
        ]
      );
    } catch (e) {
      // audit tidak boleh menggagalkan operasi utama
      console.error('AUDIT_FAIL', entry.action, e.message || e);
    }
  })();
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(run);
  return run;
}

/** Escape sel CSV (pemisah titik-koma, Excel Indonesia). */
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[";\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function csvResponse(filename, rows, headers = {}) {
  const body = '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      ...headers,
    },
  });
}

export const nowISO = () => new Date().toISOString();
