// =====================================================================
// TEST-CBT :: routes-admin-bank.js — Bank Soal (Umum/Khusus) & Paket Soal
// =====================================================================
import { q, tx } from './db.js';
import {
  HttpError, json, readJson, reqStr, optStr, reqInt, labelABCDE, audit, uuid,
} from './util.js';
import { generateSnapshotForExam, getSettings } from './exam-engine.js';

const DIFFS = ['MUDAH', 'SEDANG', 'SULIT'];
const LABELS = ['A', 'B', 'C', 'D', 'E'];

function pageParams(url, defPer = 20) {
  const page = Math.max(1, reqInt(url.searchParams.get('page') || 1, 'Halaman', 1, 100000));
  const per = Math.min(100, Math.max(1, reqInt(url.searchParams.get('per_page') || defPer, 'Per halaman', 1, 100)));
  return { page, per, offset: (page - 1) * per };
}

function validateQuestionImage(v) {
  const s = optStr(v, 'Gambar soal', 450000);
  if (!s) return null;
  if (s.startsWith('data:image/')) {
    if (s.length > 320000) throw new HttpError(400, 'IMAGE_TOO_LARGE', 'Gambar soal maksimal ~240 KB.');
    return s;
  }
  if (/^https?:\/\//i.test(s)) return s.slice(0, 1000);
  throw new HttpError(400, 'INVALID_IMAGE', 'Gambar soal harus URL http(s) atau data URL gambar.');
}

function validateOptions(body) {
  const opts = body.options || {};
  const out = {};
  for (const l of LABELS) {
    out[l] = reqStr(opts[l], `Pilihan ${l}`, 1, 1000);
  }
  return out;
}

async function resolveCategory(env, run, type, formationId) {
  if (type === 'UMUM') {
    const rows = await run(`SELECT id FROM question_categories WHERE type='UMUM' AND deleted_at IS NULL LIMIT 1`);
    if (!rows.length) throw new HttpError(500, 'CATEGORY_MISSING', 'Kategori soal umum belum tersedia.');
    return rows[0].id;
  }
  if (!formationId) throw new HttpError(400, 'FORMATION_REQUIRED', 'Soal khusus wajib memilih formasi.');
  const rows = await run(
    `SELECT id FROM question_categories WHERE type='KHUSUS' AND formation_id=$1 AND deleted_at IS NULL`,
    [formationId]
  );
  if (!rows.length) throw new HttpError(400, 'CATEGORY_MISSING', 'Kategori khusus formasi belum tersedia.');
  return rows[0].id;
}

// =====================================================================
// BANK SOAL
// =====================================================================

export async function listQuestions(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url);
  const type = url.searchParams.get('type') || '';
  const formationId = url.searchParams.get('formation_id') || '';
  const search = (url.searchParams.get('search') || '').trim();
  const difficulty = url.searchParams.get('difficulty') || '';
  const active = url.searchParams.get('active') || '';

  const conds = ['q.deleted_at IS NULL'];
  const params = [];
  if (type) { params.push(type); conds.push(`q.type = $${params.length}`); }
  if (formationId) { params.push(formationId); conds.push(`q.formation_id = $${params.length}`); }
  if (difficulty && DIFFS.includes(difficulty)) { params.push(difficulty); conds.push(`q.difficulty = $${params.length}`); }
  if (active === '1') conds.push('q.is_active = true');
  if (active === '0') conds.push('q.is_active = false');
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    const n = params.length;
    conds.push(`lower(q.question_text) LIKE $${n}`);
  }
  const where = conds.join(' AND ');

  const rows = await q(
    env,
    `WITH base AS (
       SELECT q.id, q.type, q.formation_id, q.question_text, q.question_image, q.difficulty,
              q.correct_label, q.explanation, q.is_active, q.created_at, q.updated_at,
              f.code AS formation_code, f.name AS formation_name,
              (SELECT jsonb_agg(jsonb_build_object('label', o.label, 'text', o.option_text) ORDER BY o.label)
               FROM question_options o WHERE o.question_id = q.id) AS options
       FROM questions q
       LEFT JOIN formations f ON f.id = q.formation_id
       WHERE ${where}
     )
     SELECT *, count(*) OVER () AS total FROM base
     ORDER BY created_at DESC LIMIT ${per} OFFSET ${offset}`,
    params
  );
  const items = rows.map((r) => ({ ...r, total: Number(r.total), has_image: !!r.question_image }));
  const total = items.length ? items[0].total : 0;
  return json({ ok: true, data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) } });
}

export async function createQuestion(request, env, ctx, c) {
  const body = await readJson(request, 4 * 1024 * 1024);
  const type = ['UMUM', 'KHUSUS'].includes(body.type) ? body.type : null;
  if (!type) throw new HttpError(400, 'INVALID_TYPE', 'Kategori soal harus UMUM atau KHUSUS.');
  const formationId = body.formation_id || null;
  if (type === 'UMUM' && formationId) throw new HttpError(400, 'INVALID_FORMATION', 'Soal umum tidak terikat formasi.');
  if (type === 'KHUSUS' && !formationId) throw new HttpError(400, 'FORMATION_REQUIRED', 'Pilih formasi untuk soal khusus.');
  if (formationId) {
    const f = await q(env, `SELECT id, name FROM formations WHERE id=$1 AND deleted_at IS NULL AND is_active=true`, [formationId]);
    if (!f.length) throw new HttpError(400, 'INVALID_FORMATION', 'Formasi tidak ditemukan / tidak aktif.');
  }
  const text = reqStr(body.question_text, 'Pertanyaan', 5, 5000);
  const image = validateQuestionImage(body.question_image);
  const options = validateOptions(body);
  const correct = labelABCDE(body.correct_label, 'Kunci jawaban');
  const difficulty = DIFFS.includes(body.difficulty) ? body.difficulty : 'SEDANG';
  const explanation = optStr(body.explanation, 'Pembahasan', 3000);
  const isActive = body.is_active !== false;

  const created = await tx(env, async (run) => {
    const catId = await resolveCategory(env, run, type, formationId);
    const row = await run(
      `INSERT INTO questions (category_id, type, formation_id, question_text, question_image, difficulty, correct_label, explanation, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [catId, type, formationId, text, image, difficulty, correct, explanation, isActive, c.auth.userId]
    );
    for (const l of LABELS) {
      await run(
        `INSERT INTO question_options (question_id, label, option_text, sort_order) VALUES ($1,$2,$3,$4)`,
        [row[0].id, l, options[l], LABELS.indexOf(l)]
      );
    }
    return row[0];
  });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'QUESTION_CREATE', entityType: 'question', entityId: created.id,
    detail: { type, formation_id: formationId }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { id: created.id } }, 201);
}

export async function updateQuestion(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request, 4 * 1024 * 1024);
  const cur = await q(env, `SELECT * FROM questions WHERE id=$1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Soal tidak ditemukan.');
  const q0 = cur[0];

  const type = body.type ? (['UMUM', 'KHUSUS'].includes(body.type) ? body.type : null) : q0.type;
  if (!type) throw new HttpError(400, 'INVALID_TYPE', 'Kategori soal tidak valid.');
  const formationId = body.formation_id !== undefined ? (body.formation_id || null) : q0.formation_id;
  if (type === 'KHUSUS' && !formationId) throw new HttpError(400, 'FORMATION_REQUIRED', 'Soal khusus wajib formasi.');
  if (formationId && formationId !== q0.formation_id) {
    const f = await q(env, `SELECT id FROM formations WHERE id=$1 AND deleted_at IS NULL`, [formationId]);
    if (!f.length) throw new HttpError(400, 'INVALID_FORMATION', 'Formasi tidak ditemukan.');
  }
  const text = body.question_text !== undefined ? reqStr(body.question_text, 'Pertanyaan', 5, 5000) : q0.question_text;
  const image = body.question_image !== undefined ? validateQuestionImage(body.question_image) : q0.question_image;
  const options = body.options ? validateOptions(body) : null;
  const correct = body.correct_label !== undefined ? labelABCDE(body.correct_label, 'Kunci jawaban') : q0.correct_label;
  const difficulty = body.difficulty ? (DIFFS.includes(body.difficulty) ? body.difficulty : null) : q0.difficulty;
  if (body.difficulty && !difficulty) throw new HttpError(400, 'INVALID_DIFFICULTY', 'Tingkat kesulitan tidak valid.');
  const explanation = body.explanation !== undefined ? optStr(body.explanation, 'Pembahasan', 3000) : q0.explanation;
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : q0.is_active;

  // Lindungi paket terkunci / snapshot ujian dari soal yang tidak lagi sah
  if ((!isActive || type !== q0.type || formationId !== q0.formation_id) && q0.is_active) {
    const used = await q(
      env,
      `SELECT count(*) AS n FROM package_questions pkq
       JOIN question_packages pkg ON pkg.id = pkq.package_id AND pkg.status = 'TERKUNCI' AND pkg.deleted_at IS NULL
       WHERE pkq.question_id = $1`,
      [id]
    );
    if (Number(used[0].n) > 0) {
      throw new HttpError(409, 'QUESTION_IN_LOCKED_PACKAGE',
        'Soal sudah dipakai dalam paket terkunci. Nonaktif/hapus tidak dapat dilakukan agar paket tetap sah.');
    }
    const used2 = await q(env, `SELECT count(*) AS n FROM participant_exam_questions WHERE question_id = $1`, [id]);
    if (Number(used2[0].n) > 0) {
      throw new HttpError(409, 'QUESTION_IN_SNAPSHOT', 'Soal sudah menjadi snapshot ujian peserta dan tidak dapat diubah status formasi/aktifnya.');
    }
  }

  await tx(env, async (run) => {
    const catId = await resolveCategory(env, run, type, formationId);
    await run(
      `UPDATE questions SET category_id=$2, type=$3, formation_id=$4, question_text=$5, question_image=$6,
         difficulty=$7, correct_label=$8, explanation=$9, is_active=$10 WHERE id=$1`,
      [id, catId, type, formationId, text, image, difficulty || 'SEDANG', correct, explanation, isActive]
    );
    if (options) {
      for (const l of LABELS) {
        await run(
          `INSERT INTO question_options (question_id, label, option_text, sort_order) VALUES ($1,$2,$3,$4)
           ON CONFLICT (question_id, label) DO UPDATE SET option_text = EXCLUDED.option_text, updated_at = now()`,
          [id, l, options[l], LABELS.indexOf(l)]
        );
      }
    }
  });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'QUESTION_UPDATE', entityType: 'question', entityId: id,
    detail: { type, is_active: isActive }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function deleteQuestion(request, env, ctx, c) {
  const id = c.params[0];
  const cur = await q(env, `SELECT id FROM questions WHERE id=$1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Soal tidak ditemukan.');
  const used = await q(
    env,
    `SELECT count(*) AS n FROM package_questions pkq
     JOIN question_packages pkg ON pkg.id = pkq.package_id AND pkg.status = 'TERKUNCI' AND pkg.deleted_at IS NULL
     WHERE pkq.question_id = $1`,
    [id]
  );
  if (Number(used[0].n) > 0) {
    throw new HttpError(409, 'QUESTION_IN_LOCKED_PACKAGE', 'Soal dipakai dalam paket terkunci dan tidak dapat dihapus.');
  }
  const used2 = await q(env, `SELECT count(*) AS n FROM participant_exam_questions WHERE question_id = $1`, [id]);
  if (Number(used2[0].n) > 0) {
    throw new HttpError(409, 'QUESTION_IN_SNAPSHOT', 'Soal sudah menjadi snapshot ujian peserta dan tidak dapat dihapus.');
  }
  await q(env, `UPDATE questions SET deleted_at = now(), is_active = false WHERE id = $1`, [id]);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'QUESTION_DELETE', entityType: 'question', entityId: id, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

// ---------------------------------------------------------------------
// POST /api/admin/questions/import — impor massal soal (all-or-nothing)
// ---------------------------------------------------------------------
export async function importQuestions(request, env, ctx, c) {
  const body = await readJson(request, 10 * 1024 * 1024);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) throw new HttpError(400, 'EMPTY_IMPORT', 'Tidak ada baris soal untuk diimpor.');
  if (rows.length > 500) throw new HttpError(400, 'TOO_MANY_ROWS', 'Maksimal 500 soal per impor.');

  const formations = await q(env, `SELECT id, code, lower(name) AS lname FROM formations WHERE deleted_at IS NULL`);
  const umumCat = await q(env, `SELECT id FROM question_categories WHERE type='UMUM' AND deleted_at IS NULL LIMIT 1`);
  if (!umumCat.length) throw new HttpError(500, 'CATEGORY_MISSING', 'Kategori umum belum tersedia.');

  const errors = [];
  const valid = [];
  rows.forEach((row, i) => {
    const line = i + 2;
    try {
      const type = String(row.kategori || '').trim().toUpperCase();
      if (!['UMUM', 'KHUSUS'].includes(type)) throw new HttpError(400, 'KATEGORI', 'Kategori harus UMUM atau KHUSUS.');
      let formationId = null;
      if (type === 'KHUSUS') {
        const ref = String(row.formasi || '').trim().toLowerCase();
        const f = formations.find((x) => x.code.toLowerCase() === ref || x.lname === ref);
        if (!f) throw new HttpError(400, 'FORMASI', `Formasi tidak ditemukan: ${row.formasi}`);
        formationId = f.id;
      }
      const text = String(row.pertanyaan || '').trim();
      if (text.length < 5) throw new HttpError(400, 'PERTANYAAN', 'Pertanyaan minimal 5 karakter.');
      const options = {};
      for (const l of LABELS) {
        const v = String(row[`pilihan_${l.toLowerCase()}`] ?? '').trim();
        if (!v) throw new HttpError(400, 'PILIHAN', `Pilihan ${l} kosong.`);
        if (v.length > 1000) throw new HttpError(400, 'PILIHAN', `Pilihan ${l} terlalu panjang.`);
        options[l] = v;
      }
      const correct = String(row.kunci || '').trim().toUpperCase();
      if (!LABELS.includes(correct)) throw new HttpError(400, 'KUNCI', `Kunci jawaban harus A-E.`);
      const diff = String(row.tingkat_kesulitan || 'SEDANG').trim().toUpperCase();
      if (!DIFFS.includes(diff)) throw new HttpError(400, 'TINGKAT', 'Tingkat kesulitan: MUDAH/SEDANG/SULIT.');
      const isActive = !['TIDAK', 'N', '0', 'FALSE'].includes(String(row.status_aktif || 'YA').trim().toUpperCase());
      let image = String(row.gambar_url || '').trim() || null;
      if (image && !/^https?:\/\//i.test(image) && !image.startsWith('data:image/')) {
        throw new HttpError(400, 'GAMBAR', 'gambar_url harus URL atau data URL gambar.');
      }
      valid.push({ type, formationId, text, image, options, correct, diff, explanation: row.pembahasan || null, isActive });
    } catch (e) {
      errors.push({ line, message: e.message || 'Baris tidak valid.' });
    }
  });

  if (errors.length) {
    return json({ ok: false, error: 'IMPORT_INVALID', message: `${errors.length} baris tidak valid. Tidak ada soal yang diimpor.`, data: { errors } }, 422);
  }

  await tx(env, async (run) => {
    for (const v of valid) {
      const catId = await resolveCategory(env, run, v.type, v.formationId);
      const row = await run(
        `INSERT INTO questions (category_id, type, formation_id, question_text, question_image, difficulty, correct_label, explanation, is_active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [catId, v.type, v.formationId, v.text, v.image, v.diff, v.correct, v.explanation, v.isActive, c.auth.userId]
      );
      for (const l of LABELS) {
        await run(
          `INSERT INTO question_options (question_id, label, option_text, sort_order) VALUES ($1,$2,$3,$4)`,
          [row[0].id, l, v.options[l], LABELS.indexOf(l)]
        );
      }
    }
  });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'QUESTION_IMPORT', entityType: 'question',
    detail: { count: valid.length }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { imported: valid.length } }, 201);
}

// =====================================================================
// PAKET SOAL PER PESERTA (20 umum + 100 khusus = 120)
// =====================================================================

async function participantStartedExam(env, participantId) {
  const rows = await q(
    env,
    `SELECT count(*) AS n FROM participant_exams pe
     JOIN exam_schedules s ON s.id = pe.schedule_id AND s.deleted_at IS NULL
     WHERE pe.participant_id = $1 AND pe.status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS')`,
    [participantId]
  );
  return Number(rows[0].n) > 0;
}

export async function listPackages(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url);
  const search = (url.searchParams.get('search') || '').trim();
  const formationId = url.searchParams.get('formation_id') || '';

  const conds = ['p.deleted_at IS NULL', 'p.status = \'AKTIF\''];
  const params = [];
  if (formationId) { params.push(formationId); conds.push(`p.formation_id = $${params.length}`); }
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    const n = params.length;
    conds.push(`(lower(p.full_name) LIKE $${n} OR lower(p.participant_code) LIKE $${n} OR lower(p.nik) LIKE $${n})`);
  }
  const where = conds.join(' AND ');
  const rows = await q(
    env,
    `WITH base AS (
       SELECT p.id AS participant_id, p.participant_code, p.nik, p.full_name, f.code AS formation_code,
              f.name AS formation_name, f.id AS formation_id,
              pkg.id AS package_id, pkg.status AS package_status, pkg.general_count, pkg.specific_count,
              pkg.locked_at,
              (SELECT count(*) FROM participant_exams pe WHERE pe.participant_id = p.id
                 AND pe.status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS')) AS exam_started
       FROM participants p
       LEFT JOIN formations f ON f.id = p.formation_id
       LEFT JOIN question_packages pkg ON pkg.participant_id = p.id AND pkg.deleted_at IS NULL
       WHERE ${where}
     )
     SELECT *, count(*) OVER () AS total FROM base
     ORDER BY full_name LIMIT ${per} OFFSET ${offset}`,
    params
  );
  const items = rows.map((r) => ({
    ...r,
    total: Number(r.total),
    exam_started: Number(r.exam_started) > 0,
    is_complete: Number(r.general_count) === 20 && Number(r.specific_count) === 100,
  }));
  const total = items.length ? items[0].total : 0;
  return json({ ok: true, data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) } });
}

export async function getPackage(request, env, ctx, c) {
  const participantId = c.params[0];
  const p = await q(
    env,
    `SELECT p.id, p.participant_code, p.full_name, p.nik, p.formation_id, f.code AS formation_code, f.name AS formation_name
     FROM participants p LEFT JOIN formations f ON f.id = p.formation_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [participantId]
  );
  if (!p.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  const pkgRows = await q(
    env,
    `SELECT * FROM question_packages WHERE participant_id = $1 AND deleted_at IS NULL`,
    [participantId]
  );
  const pkg = pkgRows[0] || null;
  let questions = [];
  if (pkg) {
    questions = await q(
      env,
      `SELECT pkq.question_id, pkq.sort_order, q.type, q.difficulty, left(q.question_text, 120) AS preview,
              q.correct_label, q.is_active
       FROM package_questions pkq JOIN questions q ON q.id = pkq.question_id
       WHERE pkq.package_id = $1 ORDER BY pkq.sort_order`,
      [pkg.id]
    );
  }
  const bank = await q(
    env,
    `SELECT
       (SELECT count(*) FROM questions WHERE type='UMUM' AND is_active=true AND deleted_at IS NULL) AS umum,
       (SELECT count(*) FROM questions WHERE type='KHUSUS' AND formation_id=$1 AND is_active=true AND deleted_at IS NULL) AS khusus`,
    [p[0].formation_id]
  );
  return json({
    ok: true,
    data: {
      participant: p[0],
      package: pkg,
      questions,
      bank: { umum: Number(bank[0].umum), khusus: Number(bank[0].khusus) },
      exam_started: await participantStartedExam(env, participantId),
    },
  });
}

/**
 * POST /api/admin/packages/save
 * body: { participant_id, mode: 'RANDOM'|'MANUAL', general_ids?, specific_ids? }
 */
export async function savePackage(request, env, ctx, c) {
  const body = await readJson(request, 6 * 1024 * 1024);
  const participantId = uuid(body.participant_id, 'Peserta');
  const mode = body.mode === 'MANUAL' ? 'MANUAL' : 'RANDOM';

  const part = await q(
    env,
    `SELECT p.*, f.code AS formation_code FROM participants p LEFT JOIN formations f ON f.id=p.formation_id
     WHERE p.id = $1 AND p.deleted_at IS NULL AND p.status = 'AKTIF'`,
    [participantId]
  );
  if (!part.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan / tidak aktif.');
  const participant = part[0];
  if (!participant.formation_id) {
    throw new HttpError(409, 'NO_FORMATION', 'Peserta belum memiliki formasi. Atur formasi peserta dahulu.');
  }
  if (await participantStartedExam(env, participantId)) {
    throw new HttpError(409, 'PACKAGE_LOCKED', 'Peserta sudah memulai/menyelesaikan ujian. Paket tidak dapat diubah.');
  }
  const existing = await q(
    env,
    `SELECT id, status FROM question_packages WHERE participant_id = $1 AND deleted_at IS NULL`,
    [participantId]
  );
  if (existing.length && existing[0].status === 'TERKUNCI') {
    throw new HttpError(409, 'PACKAGE_LOCKED', 'Paket sudah dikunci. Buka kunci terlebih dahulu jika diizinkan panitia.');
  }

  let generalIds, specificIds;
  if (mode === 'RANDOM') {
    const counts = await q(
      env,
      `SELECT
         (SELECT count(*) FROM questions WHERE type='UMUM' AND is_active=true AND deleted_at IS NULL) AS umum,
         (SELECT count(*) FROM questions WHERE type='KHUSUS' AND formation_id=$1 AND is_active=true AND deleted_at IS NULL) AS khusus`,
      [participant.formation_id]
    );
    const nU = Number(counts[0].umum);
    const nK = Number(counts[0].khusus);
    if (nU < 20 || nK < 100) {
      throw new HttpError(409, 'BANK_INSUFFICIENT',
        `Bank soal belum cukup: umum ${nU}/20, khusus formasi ini ${nK}/100. Lengkapi bank soal dahulu.`);
    }
    generalIds = (await q(
      env,
      `SELECT id FROM questions WHERE type='UMUM' AND is_active=true AND deleted_at IS NULL ORDER BY random() LIMIT 20`
    )).map((r) => r.id);
    specificIds = (await q(
      env,
      `SELECT id FROM questions WHERE type='KHUSUS' AND formation_id=$1 AND is_active=true AND deleted_at IS NULL ORDER BY random() LIMIT 100`,
      [participant.formation_id]
    )).map((r) => r.id);
  } else {
    generalIds = Array.isArray(body.general_ids) ? body.general_ids : [];
    specificIds = Array.isArray(body.specific_ids) ? body.specific_ids : [];
  }

  const saved = await buildPackage(env, {
    participantId,
    formationId: participant.formation_id,
    generalIds,
    specificIds,
    createdBy: c.auth.userId,
    existingId: existing[0]?.id || null,
    mode,
  });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PACKAGE_SAVE', entityType: 'question_package',
    entityId: saved.packageId, detail: { participant_id: participantId, mode }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { package_id: saved.packageId, general: 20, specific: 100, total: 120 } });
}

/** Validasi ketat & simpan paket (dipakai save + generate massal). */
async function buildPackage(env, { participantId, formationId, generalIds, specificIds, createdBy, existingId, mode }) {
  if (generalIds.length !== 20) {
    throw new HttpError(409, 'GENERAL_COUNT', `Soal umum harus tepat 20 (diberikan ${generalIds.length}).`);
  }
  if (specificIds.length !== 100) {
    throw new HttpError(409, 'SPECIFIC_COUNT', `Soal khusus harus tepat 100 (diberikan ${specificIds.length}).`);
  }
  const all = [...generalIds, ...specificIds];
  const idSet = new Set(all.map(String));
  if (idSet.size !== all.length) {
    throw new HttpError(409, 'DUPLICATE_QUESTION', 'Terdapat soal duplikat dalam paket.');
  }
  for (const id of all) uuid(id, 'Soal');

  const check = await q(
    env,
    `SELECT q.id, q.type, q.formation_id, q.is_active, q.deleted_at
     FROM questions q WHERE q.id = ANY($1::uuid[])`,
    [all]
  );
  if (check.length !== all.length) throw new HttpError(409, 'QUESTION_MISSING', 'Sebagian soal tidak ditemukan.');
  for (const qRow of check) {
    if (qRow.deleted_at || !qRow.is_active) {
      throw new HttpError(409, 'QUESTION_INACTIVE', 'Semua soal dalam paket harus aktif. Ada soal nonaktif/terhapus.');
    }
    if (qRow.type === 'UMUM' && !generalIds.map(String).includes(String(qRow.id))) {
      throw new HttpError(409, 'TYPE_MISMATCH', 'Soal umum salah posisi dalam paket.');
    }
    if (qRow.type === 'KHUSUS') {
      if (!specificIds.map(String).includes(String(qRow.id))) {
        throw new HttpError(409, 'TYPE_MISMATCH', 'Soal khusus salah posisi dalam paket.');
      }
      if (String(qRow.formation_id) !== String(formationId)) {
        throw new HttpError(409, 'FORMATION_MISMATCH', 'Soal khusus tidak sesuai formasi peserta.');
      }
    }
  }

  const result = await tx(env, async (run) => {
    let pkgId = existingId;
    if (pkgId) {
      await run(
        `UPDATE question_packages SET formation_id=$2, status='DRAFT', general_count=20, specific_count=100,
           name='Paket 120 Soal', updated_at=now() WHERE id=$1`,
        [pkgId, formationId]
      );
      await run(`DELETE FROM package_questions WHERE package_id = $1`, [pkgId]);
    } else {
      const ins = await run(
        `INSERT INTO question_packages (participant_id, formation_id, name, status, general_count, specific_count, created_by)
         VALUES ($1,$2,'Paket 120 Soal','DRAFT',20,100,$3) RETURNING id`,
        [participantId, formationId, createdBy]
      );
      pkgId = ins[0].id;
    }
    let i = 1;
    for (const id of generalIds) {
      await run(`INSERT INTO package_questions (package_id, question_id, sort_order) VALUES ($1,$2,$3)`, [pkgId, id, i++]);
    }
    for (const id of specificIds) {
      await run(`INSERT INTO package_questions (package_id, question_id, sort_order) VALUES ($1,$2,$3)`, [pkgId, id, i++]);
    }
    return pkgId;
  });
  return { packageId: result };
}

export async function lockPackage(request, env, ctx, c) {
  const participantId = c.params[0];
  const part = await q(
    env,
    `SELECT id, formation_id FROM participants WHERE id = $1 AND deleted_at IS NULL`,
    [participantId]
  );
  if (!part.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  if (await participantStartedExam(env, participantId)) {
    throw new HttpError(409, 'PACKAGE_LOCKED', 'Peserta sudah memulai ujian.');
  }
  const pkgRows = await q(
    env,
    `SELECT * FROM question_packages WHERE participant_id = $1 AND deleted_at IS NULL`,
    [participantId]
  );
  if (!pkgRows.length) throw new HttpError(404, 'NOT_FOUND', 'Paket belum dibuat. Tetapkan soal dahulu.');
  const pkg = pkgRows[0];

  // Validasi otomatis sebelum penguncian
  const v = await q(
    env,
    `SELECT
       count(*) FILTER (WHERE q.type='UMUM') AS umum,
       count(*) FILTER (WHERE q.type='KHUSUS') AS khusus,
       count(*) AS total,
       count(*) FILTER (WHERE q.is_active = false OR q.deleted_at IS NOT NULL) AS inactive,
       count(*) FILTER (WHERE q.type='KHUSUS' AND q.formation_id IS DISTINCT FROM $2) AS wrong_formation
     FROM package_questions pkq JOIN questions q ON q.id = pkq.question_id
     WHERE pkq.package_id = $1`,
    [pkg.id, part[0].formation_id]
  );
  const r = v[0];
  if (Number(r.total) !== 120 || Number(r.umum) !== 20 || Number(r.khusus) !== 100) {
    throw new HttpError(409, 'PACKAGE_INVALID',
      `Paket belum valid: umum ${r.umum}/20, khusus ${r.khusus}/100, total ${r.total}/120.`);
  }
  if (Number(r.inactive) > 0) throw new HttpError(409, 'PACKAGE_INVALID', 'Paket memuat soal nonaktif/terhapus.');
  if (Number(r.wrong_formation) > 0) throw new HttpError(409, 'PACKAGE_INVALID', 'Paket memuat soal khusus yang tidak sesuai formasi.');

  await q(
    env,
    `UPDATE question_packages SET status='TERKUNCI', locked_at=now(), updated_at=now() WHERE id=$1`,
    [pkg.id]
  );

  // Snapshot permanen SEBELUM ujian dimulai (jika peserta sudah terjadwal)
  const settings = await getSettings(env);
  const schedExams = await q(
    env,
    `SELECT pe.*, s.is_random_questions
     FROM participant_exams pe JOIN exam_schedules s ON s.id = pe.schedule_id
     WHERE pe.participant_id = $1 AND pe.status = 'TERJADWAL'`,
    [participantId]
  );
  for (const exam of schedExams) {
    await q(env, `DELETE FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
    await generateSnapshotForExam(env, exam, pkg.id, {
      is_random_questions: exam.is_random_questions === null ? settings.default_is_random_questions : exam.is_random_questions,
    });
  }

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PACKAGE_LOCK', entityType: 'question_package', entityId: pkg.id,
    detail: { participant_id: participantId, snapshot_generated: schedExams.length }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Paket dikunci. Snapshot soal permanen telah dibuat.' } });
}

export async function unlockPackage(request, env, ctx, c) {
  const participantId = c.params[0];
  if (await participantStartedExam(env, participantId)) {
    throw new HttpError(409, 'PACKAGE_LOCKED', 'Peserta sudah memulai ujian. Paket tidak dapat dibuka.');
  }
  const pkgRows = await q(
    env,
    `SELECT id FROM question_packages WHERE participant_id = $1 AND deleted_at IS NULL AND status='TERKUNCI'`,
    [participantId]
  );
  if (!pkgRows.length) throw new HttpError(404, 'NOT_FOUND', 'Paket terkunci tidak ditemukan.');
  await q(env, `UPDATE question_packages SET status='AKTIF', updated_at=now() WHERE id=$1`, [pkgRows[0].id]);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'PACKAGE_UNLOCK', entityType: 'question_package', entityId: pkgRows[0].id,
    detail: { participant_id: participantId }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Paket dibuka kunci (status AKTIF). Ingat untuk mengunci kembali sebelum ujian.' } });
}

/** POST /api/admin/packages/generate-formation — terapkan & kunci untuk satu formasi */
export async function generateFormationPackages(request, env, ctx, c) {
  const body = await readJson(request);
  const formationId = uuid(body.formation_id, 'Formasi');
  const formation = await q(env, `SELECT id, name FROM formations WHERE id=$1 AND deleted_at IS NULL AND is_active=true`, [formationId]);
  if (!formation.length) throw new HttpError(404, 'NOT_FOUND', 'Formasi tidak ditemukan/tidak aktif.');

  const counts = await q(
    env,
    `SELECT
       (SELECT count(*) FROM questions WHERE type='UMUM' AND is_active=true AND deleted_at IS NULL) AS umum,
       (SELECT count(*) FROM questions WHERE type='KHUSUS' AND formation_id=$1 AND is_active=true AND deleted_at IS NULL) AS khusus`,
    [formationId]
  );
  if (Number(counts[0].umum) < 20 || Number(counts[0].khusus) < 100) {
    throw new HttpError(409, 'BANK_INSUFFICIENT',
      `Bank soal belum cukup: umum ${counts[0].umum}/20, khusus formasi ini ${counts[0].khusus}/100.`);
  }

  const participants = await q(
    env,
    `SELECT p.id, p.participant_code FROM participants p
     WHERE p.formation_id = $1 AND p.deleted_at IS NULL AND p.status = 'AKTIF'
       AND NOT EXISTS (
         SELECT 1 FROM participant_exams pe WHERE pe.participant_id = p.id
           AND pe.status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS'))
     ORDER BY p.participant_code LIMIT 300`,
    [formationId]
  );

  const results = { success: [], failed: [] };
  for (const p of participants) {
    try {
      const generalIds = (await q(
        env, `SELECT id FROM questions WHERE type='UMUM' AND is_active=true AND deleted_at IS NULL ORDER BY random() LIMIT 20`
      )).map((r) => r.id);
      const specificIds = (await q(
        env, `SELECT id FROM questions WHERE type='KHUSUS' AND formation_id=$1 AND is_active=true AND deleted_at IS NULL ORDER BY random() LIMIT 100`,
        [formationId]
      )).map((r) => r.id);
      const existing = await q(
        env, `SELECT id, status FROM question_packages WHERE participant_id=$1 AND deleted_at IS NULL`, [p.id]
      );
      if (existing.length && existing[0].status === 'TERKUNCI') {
        results.failed.push({ participant_code: p.participant_code, reason: 'Paket sudah terkunci' });
        continue;
      }
      const saved = await buildPackage(env, {
        participantId: p.id, formationId, generalIds, specificIds,
        createdBy: c.auth.userId, existingId: existing[0]?.id || null, mode: 'RANDOM',
      });
      await q(env, `UPDATE question_packages SET status='TERKUNCI', locked_at=now(), updated_at=now() WHERE id=$1`, [saved.packageId]);
      const settings = await getSettings(env);
      const schedExams = await q(
        env,
        `SELECT pe.*, s.is_random_questions
         FROM participant_exams pe JOIN exam_schedules s ON s.id = pe.schedule_id
         WHERE pe.participant_id = $1 AND pe.status = 'TERJADWAL'`,
        [p.id]
      );
      for (const exam of schedExams) {
        await q(env, `DELETE FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
        await generateSnapshotForExam(env, exam, saved.packageId, {
          is_random_questions: exam.is_random_questions === null ? settings.default_is_random_questions : exam.is_random_questions,
        });
      }
      results.success.push({ participant_code: p.participant_code });
    } catch (e) {
      results.failed.push({ participant_code: p.participant_code, reason: e.message });
    }
  }

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PACKAGE_GENERATE_FORMATION', entityType: 'formation', entityId: formationId,
    detail: { success: results.success.length, failed: results.failed.length }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: results });
}
