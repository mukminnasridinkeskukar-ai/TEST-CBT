// =====================================================================
// TEST-CBT :: index.js — Router utama Cloudflare Worker + cron
// ---------------------------------------------------------------------
// Semua akses database melalui modul db.js; kredensial hanya ada di
// environment variables Worker. Setiap endpoint memvalidasi autentikasi
// dan peran lewat backend (frontend tidak pernah dipercaya).
// =====================================================================
import { corsHeaders, HttpError, json, clientIp, userAgent, rateLimit } from './util.js';
import { authenticate, requireRole } from './auth.js';
import { ensureMigrated } from './migrate.js';
import { login, logout, me, serverTime, bootstrap } from './routes-auth.js';
import {
  participantMe, examStart, examGet, examAnswer, examHeartbeat, examFinish, participantResult,
} from './routes-participant.js';
import {
  listParticipants, createParticipant, getParticipant, updateParticipant,
  resetParticipantPassword, toggleParticipantActive, deleteParticipant, importParticipants,
  exportParticipants, listFormations, createFormation, updateFormation, deleteFormation,
  listAdmins, createAdmin, updateAdmin, resetAdminPassword, deleteAdmin,
} from './routes-admin-people.js';
import {
  listQuestions, createQuestion, updateQuestion, deleteQuestion, importQuestions,
  listPackages, getPackage, savePackage, lockPackage, unlockPackage, generateFormationPackages,
} from './routes-admin-bank.js';
import {
  listSchedules, getSchedule, createSchedule, updateSchedule, cancelSchedule,
  updateScheduleStatus, deleteSchedule, monitoring, listResults, getResultDetail,
  exportResultsCsv, dashboard, getSettingsAdmin, updateSettingsAdmin, listAuditLogs, backupData,
} from './routes-admin-exams.js';

// [method, pattern, handler, opts]
const ROUTES = [
  ['POST', '/api/auth/login', login, { public: true }],
  ['GET', '/api/time', serverTime, { public: true }],
  ['POST', '/api/setup/bootstrap', bootstrap, { public: true }],

  ['POST', '/api/auth/logout', logout, {}],
  ['GET', '/api/auth/me', me, {}],

  // Peserta
  ['GET', '/api/participant/me', participantMe, { role: 'PESERTA' }],
  ['POST', '/api/participant/exam/start', examStart, { role: 'PESERTA' }],
  ['GET', '/api/participant/exam', examGet, { role: 'PESERTA' }],
  ['PUT', '/api/participant/exam/answer', examAnswer, { role: 'PESERTA' }],
  ['POST', '/api/participant/exam/heartbeat', examHeartbeat, { role: 'PESERTA' }],
  ['POST', '/api/participant/exam/finish', examFinish, { role: 'PESERTA' }],
  ['GET', '/api/participant/result', participantResult, { role: 'PESERTA' }],

  // Superadmin — dashboard & monitoring
  ['GET', '/api/admin/dashboard', dashboard, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/monitoring', monitoring, { role: 'SUPERADMIN' }],

  // Superadmin — peserta
  ['GET', '/api/admin/participants/export', exportParticipants, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/participants/import', importParticipants, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/participants', listParticipants, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/participants', createParticipant, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/participants/:id', getParticipant, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/participants/:id', updateParticipant, { role: 'SUPERADMIN' }],
  ['DELETE', '/api/admin/participants/:id', deleteParticipant, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/participants/:id/reset-password', resetParticipantPassword, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/participants/:id/toggle-active', toggleParticipantActive, { role: 'SUPERADMIN' }],

  // Superadmin — formasi
  ['GET', '/api/admin/formations', listFormations, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/formations', createFormation, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/formations/:id', updateFormation, { role: 'SUPERADMIN' }],
  ['DELETE', '/api/admin/formations/:id', deleteFormation, { role: 'SUPERADMIN' }],

  // Superadmin — akun superadmin
  ['GET', '/api/admin/admins', listAdmins, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/admins', createAdmin, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/admins/:id', updateAdmin, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/admins/:id/reset-password', resetAdminPassword, { role: 'SUPERADMIN' }],
  ['DELETE', '/api/admin/admins/:id', deleteAdmin, { role: 'SUPERADMIN' }],

  // Superadmin — bank soal
  ['POST', '/api/admin/questions/import', importQuestions, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/questions', listQuestions, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/questions', createQuestion, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/questions/:id', updateQuestion, { role: 'SUPERADMIN' }],
  ['DELETE', '/api/admin/questions/:id', deleteQuestion, { role: 'SUPERADMIN' }],

  // Superadmin — paket soal
  ['POST', '/api/admin/packages/save', savePackage, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/packages/generate-formation', generateFormationPackages, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/packages', listPackages, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/packages/:id', getPackage, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/packages/:id/lock', lockPackage, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/packages/:id/unlock', unlockPackage, { role: 'SUPERADMIN' }],

  // Superadmin — jadwal
  ['GET', '/api/admin/schedules', listSchedules, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/schedules', createSchedule, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/schedules/:id', getSchedule, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/schedules/:id', updateSchedule, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/schedules/:id/cancel', cancelSchedule, { role: 'SUPERADMIN' }],
  ['POST', '/api/admin/schedules/:id/status', updateScheduleStatus, { role: 'SUPERADMIN' }],
  ['DELETE', '/api/admin/schedules/:id', deleteSchedule, { role: 'SUPERADMIN' }],

  // Superadmin — hasil
  ['GET', '/api/admin/results/export', exportResultsCsv, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/results', listResults, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/results/:id', getResultDetail, { role: 'SUPERADMIN' }],

  // Superadmin — pengaturan, audit, backup
  ['GET', '/api/admin/settings', getSettingsAdmin, { role: 'SUPERADMIN' }],
  ['PUT', '/api/admin/settings', updateSettingsAdmin, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/audit-logs', listAuditLogs, { role: 'SUPERADMIN' }],
  ['GET', '/api/admin/backup', backupData, { role: 'SUPERADMIN' }],
];

const COMPILED = ROUTES.map(([method, pattern, handler, opts]) => {
  const names = [];
  const rx = new RegExp(
    '^' + pattern.replace(/:[a-zA-Z]+/g, (m) => { names.push(m.slice(1)); return '([^/]+)'; }) + '$'
  );
  return { method, rx, names, handler, opts };
});

function matchRoute(method, pathname) {
  for (const r of COMPILED) {
    if (r.method !== method) continue;
    const m = r.rx.exec(pathname);
    if (m) {
      const params = [];
      r.names.forEach((n, i) => {
        const v = decodeURIComponent(m[i + 1]);
        params[i] = v;       // akses berindeks: params[0]
        params[n] = v;       // akses bernama: params.id
      });
      return { handler: r.handler, opts: r.opts, params };
    }
  }
  return null;
}

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const cors = corsHeaders(env, request);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  try {
    // Migrasi/inisialisasi otomatis & idempotent (skema + seed superadmin).
    // Fast path: satu probe ringan; setelah sukses hanya memo isolate.
    await ensureMigrated(env, ctx);

    const mutative = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    if (mutative) {
      // Proteksi CSRF: seluruh request mutasi wajib membawa header kustom
      // (tidak dapat dikirim oleh form lintas situs tanpa preflight).
      if (!request.headers.get('X-CBT-Client')) {
        throw new HttpError(403, 'CSRF_REQUIRED', 'Permintaan tidak valid (header klien wajib).');
      }
      // Validasi Origin bila dikonfigurasi eksplisit (proteksi tambahan).
      const origin = request.headers.get('Origin') || '';
      const list = String(env.ALLOWED_ORIGIN || '*').split(',').map((s) => s.trim()).filter(Boolean);
      if (origin && list[0] !== '*' && !list.includes(origin)) {
        throw new HttpError(403, 'ORIGIN_FORBIDDEN', 'Origin tidak diizinkan.');
      }
    }

    const match = matchRoute(request.method, url.pathname);
    if (!match) {
      return json({ ok: false, error: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' }, 404, cors);
    }
    if (!match.opts.public) {
      // Batas per IP longgar untuk mengakomodasi banyak peserta di balik satu
      // NAT (autosave tiap klik); proteksi ketat tetap pada login & per aksi.
      rateLimit(`ip:${clientIp(request)}`, 1500, 60 * 1000);
    }

    const c = {
      env, ctx, url, ip: clientIp(request), ua: userAgent(request),
      params: match.params, auth: null,
    };

    if (!match.opts.public) {
      c.auth = await authenticate(request, env, ctx);
      requireAuthForRoute(c.auth, match.opts.role);
    }

    return await match.handler(request, env, ctx, c);
  } catch (err) {
    if (err instanceof HttpError) {
      return json({ ok: false, error: err.code, message: err.message, ...(err.extra || {}) }, err.status, cors);
    }
    console.error('UNEXPECTED', request.method, url.pathname, err);
    return json({ ok: false, error: 'INTERNAL_ERROR', message: 'Terjadi kesalahan pada server. Coba lagi.' }, 500, cors);
  }
}

function requireAuthForRoute(auth, role) {
  if (role === 'SUPERADMIN') requireRole(auth, 'SUPERADMIN');
  else if (role === 'PESERTA') requireRole(auth, 'PESERTA');
  else if (!auth) throw new HttpError(401, 'UNAUTHENTICATED', 'Silakan login terlebih dahulu.');
}

export default {
  async fetch(request, env, ctx) {
    return handle(request, env, ctx || { waitUntil: () => {} });
  },

  // Cron per menit: migrasi (jika ada versi baru) + finalisasi otomatis ujian habis
  async scheduled(event, env, ctx) {
    try { await ensureMigrated(env, ctx); } catch (e) { console.error('MIGRATE_CRON_FAIL', e.message); }
    const { autoFinalizeExpired } = await import('./exam-engine.js');
    const done = await autoFinalizeExpired(env, ctx, 50);
    if (done.length) console.log('AUTO_FINALIZE', JSON.stringify(done));
  },
};
