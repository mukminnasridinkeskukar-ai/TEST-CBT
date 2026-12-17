// =====================================================================
// TEST-CBT :: routes-admin-people.js — CRUD Peserta, Formasi, Superadmin
// =====================================================================
import { q, tx } from './db.js';
import {
  HttpError, json, readJson, reqStr, optStr, reqInt, reqPassword, username, nik16,
  emailish, photoDataUrl, audit, csvResponse,
} from './util.js';
import { hashPasswordExpr, revokeAllUserSessions } from './auth.js';

const EXAM_DISP_CASE = `CASE
    WHEN pe.status = 'BERLANGSUNG' THEN 'SEDANG_BERLANGSUNG'
    WHEN pe.status = 'SELESAI' THEN 'SELESAI'
    WHEN pe.status = 'WAKTU_HABIS' THEN 'WAKTU_HABIS'
    WHEN pe.status = 'TERJADWAL' AND pkg.status = 'TERKUNCI' AND s.status = 'AKTIF' THEN 'SIAP_MENGIKUTI'
    WHEN pe.status = 'TERJADWAL' THEN 'TERJADWAL'
    WHEN s.id IS NOT NULL THEN 'TERJADWAL'
    ELSE 'BELUM_DIJADWALKAN' END`;

function uniqueViolation(err) {
  return err && err.code === '23505';
}

function friendlyUnique(err) {
  const c = String(err.constraint || err.detail || '');
  if (c.includes('users_username')) return 'Username sudah digunakan.';
  if (c.includes('participants_nik')) return 'NIK sudah terdaftar.';
  if (c.includes('participant_code')) return 'Nomor registrasi sudah digunakan.';
  if (c.includes('formations_code')) return 'Kode formasi sudah digunakan.';
  return 'Data sudah ada (duplikat).';
}

function pageParams(url) {
  const page = Math.max(1, reqInt(url.searchParams.get('page') || 1, 'Halaman', 1, 100000));
  const per = Math.min(100, Math.max(1, reqInt(url.searchParams.get('per_page') || 20, 'Per halaman', 1, 100)));
  return { page, per, offset: (page - 1) * per };
}

// =====================================================================
// PESERTA
// =====================================================================

export async function listParticipants(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url);
  const search = (url.searchParams.get('search') || '').trim();
  const formationId = url.searchParams.get('formation_id') || '';
  const status = url.searchParams.get('status') || '';          // AKTIF/NONAKTIF
  const examStatus = url.searchParams.get('exam_status') || '';

  const conds = [`p.deleted_at IS NULL`];
  const params = [];

  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    const n = params.length;
    conds.push(`(lower(p.full_name) LIKE $${n} OR lower(p.nik) LIKE $${n} OR lower(p.participant_code) LIKE $${n} OR lower(u.username) LIKE $${n})`);
  }
  if (formationId) { params.push(formationId); conds.push(`p.formation_id = $${params.length}`); }
  if (status) { params.push(status); conds.push(`p.status = $${params.length}`); }

  let havingExam = '';
  if (examStatus) {
    params.push(examStatus);
    const n = params.length;
    havingExam = `exam_disp = $${n}`;
  }

  const whereExtra = conds.join(' AND ');
  const sqlBase = `
    FROM participants p
    JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
    LEFT JOIN formations f ON f.id = p.formation_id
    LEFT JOIN LATERAL (
      SELECT pe2.status, pe2.schedule_id, pe2.created_at AS pe_created
      FROM participant_exams pe2
      JOIN exam_schedules sx ON sx.id = pe2.schedule_id AND sx.status = 'AKTIF'
      WHERE pe2.participant_id = p.id AND pe2.status <> 'DIBATALKAN'
      ORDER BY pe2.created_at DESC LIMIT 1
    ) pe ON true
    LEFT JOIN exam_schedules s ON s.id = pe.schedule_id
    LEFT JOIN question_packages pkg ON pkg.participant_id = p.id AND pkg.deleted_at IS NULL
    WHERE ${whereExtra}`;

  const rows = await q(
    env,
    `WITH base AS (
       SELECT p.id, p.participant_code, p.nik, p.full_name, p.birth_place, p.birth_date, p.gender,
              p.profession, p.formation_id, p.unit_name, p.phone, p.email, p.photo_data, p.status,
              p.created_at, u.username, u.is_active, u.last_login_at,
              f.code AS formation_code, f.name AS formation_name,
              pe.status AS exam_status_raw, pkg.status AS pkg_status, s.status AS schedule_status,
              s.title AS schedule_title, s.id AS schedule_id,
              ${EXAM_DISP_CASE} AS exam_disp
       ${sqlBase}
     )
     SELECT *, count(*) OVER () AS total FROM base
     ${havingExam ? `WHERE ${havingExam}` : ''}
     ORDER BY created_at DESC LIMIT ${per} OFFSET ${offset}`,
    params
  );

  const items = rows.map((r) => {
    const { photo_data, ...rest } = r;
    rest.has_photo = !!photo_data;
    rest.total = Number(r.total);
    return rest;
  });
  const total = items.length ? items[0].total : 0;
  return json({
    ok: true,
    data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) },
  });
}

function validateParticipantBody(body, { requirePassword } = { requirePassword: true }) {
  const data = {
    username: username(body.username),
    password: requirePassword ? reqPassword(body.password) : null,
    full_name: reqStr(body.full_name, 'Nama lengkap', 3, 150),
    nik: nik16(body.nik),
    participant_code: reqStr(body.participant_code, 'Nomor registrasi', 3, 40),
    birth_place: optStr(body.birth_place, 'Tempat lahir', 100),
    birth_date: optStr(body.birth_date, 'Tanggal lahir', 10),
    gender: body.gender ? (['L', 'P'].includes(body.gender) ? body.gender : null) : null,
    profession: optStr(body.profession, 'Profesi', 100),
    formation_id: body.formation_id || null,
    unit_name: optStr(body.unit_name, 'Unit formasi', 150),
    phone: optStr(body.phone, 'Nomor HP', 25),
    email: emailish(body.email),
    photo_data: null,
    status: ['AKTIF', 'NONAKTIF'].includes(body.status) ? body.status : 'AKTIF',
  };
  if (data.birth_date && !/^\d{4}-\d{2}-\d{2}$/.test(data.birth_date)) {
    throw new HttpError(400, 'INVALID_BIRTH_DATE', 'Tanggal lahir format YYYY-MM-DD.');
  }
  if (data.phone && !/^[0-9+\-\s()]{6,25}$/.test(data.phone)) {
    throw new HttpError(400, 'INVALID_PHONE', 'Nomor HP tidak valid.');
  }
  if (body.photo_data) data.photo_data = photoDataUrl(body.photo_data);
  if (data.formation_id) {
    if (!/^[0-9a-f-]{36}$/i.test(data.formation_id)) throw new HttpError(400, 'INVALID_FORMATION', 'Formasi tidak valid.');
  }
  return data;
}

export async function createParticipant(request, env, ctx, c) {
  const body = await readJson(request, 3 * 1024 * 1024);
  const d = validateParticipantBody(body);
  if (d.formation_id) {
    const f = await q(env, `SELECT id FROM formations WHERE id = $1 AND deleted_at IS NULL`, [d.formation_id]);
    if (!f.length) throw new HttpError(400, 'INVALID_FORMATION', 'Formasi tidak ditemukan.');
  }
  const created = await tx(env, async (run) => {
    const user = await run(
      `INSERT INTO users (username, password_hash, role_id, full_name, email)
       VALUES ($1, ${hashPasswordExpr(env, 2)}, (SELECT id FROM roles WHERE name='PESERTA'), $3, $4)
       RETURNING id, username`,
      [d.username, d.password, d.full_name, d.email]
    );
    const part = await run(
      `INSERT INTO participants
         (user_id, participant_code, nik, full_name, birth_place, birth_date, gender, profession,
          formation_id, unit_name, phone, email, photo_data, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id, participant_code`,
      [user[0].id, d.participant_code, d.nik, d.full_name, d.birth_place, d.birth_date, d.gender,
       d.profession, d.formation_id, d.unit_name, d.phone, d.email, d.photo_data, d.status]
    );
    return { user: user[0], participant: part[0] };
  }).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', friendlyUnique(e)); throw e; });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PARTICIPANT_CREATE', entityType: 'participant',
    entityId: created.participant.id, detail: { code: d.participant_code, username: d.username },
    ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: created }, 201);
}

export async function getParticipant(request, env, ctx, c) {
  const id = c.params[0];
  const rows = await q(
    env,
    `SELECT p.*, u.username, u.is_active, u.last_login_at, u.email AS user_email,
            f.code AS formation_code, f.name AS formation_name
     FROM participants p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN formations f ON f.id = p.formation_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  const exams = await q(
    env,
    `SELECT pe.id, pe.status, pe.started_at, pe.deadline_at, pe.finished_at, pe.finalize_reason,
            s.title AS schedule_title, er.final_score, er.correct_count, er.total_questions
     FROM participant_exams pe
     JOIN exam_schedules s ON s.id = pe.schedule_id
     LEFT JOIN exam_results er ON er.participant_exam_id = pe.id
     WHERE pe.participant_id = $1 ORDER BY pe.created_at DESC`,
    [id]
  );
  const pkg = await q(
    env,
    `SELECT status, general_count, specific_count, locked_at FROM question_packages
     WHERE participant_id = $1 AND deleted_at IS NULL`,
    [id]
  );
  const sched = await q(
    env,
    `SELECT s.id, s.title, s.start_at, s.end_at, s.duration_minutes, s.status
     FROM schedule_participants sp JOIN exam_schedules s ON s.id = sp.schedule_id
     WHERE sp.participant_id = $1 AND s.deleted_at IS NULL
     ORDER BY s.start_at DESC LIMIT 3`,
    [id]
  );
  const { photo_data, ...p } = rows[0];
  return json({
    ok: true,
    data: {
      participant: { ...p, photo_data, has_photo: !!photo_data },
      exams,
      package: pkg[0] || null,
      schedules: sched,
    },
  });
}

export async function updateParticipant(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request, 3 * 1024 * 1024);
  const existing = await q(
    env,
    `SELECT p.*, u.id AS user_id FROM participants p JOIN users u ON u.id = p.user_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  if (!existing.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  const cur = existing[0];
  const d = validateParticipantBody(
    { ...body, username: body.username ?? cur.username ?? undefined, password: 'x'.repeat(12) },
    { requirePassword: false }
  );
  d.password = null;
  if (body.photo_data === null) d.photo_data = null; // hapus foto
  else if (!body.photo_data) d.photo_data = undefined; // pertahankan

  if (d.formation_id) {
    const f = await q(env, `SELECT id FROM formations WHERE id = $1 AND deleted_at IS NULL`, [d.formation_id]);
    if (!f.length) throw new HttpError(400, 'INVALID_FORMATION', 'Formasi tidak ditemukan.');
  }

  await tx(env, async (run) => {
    await run(
      `UPDATE users SET username=$2, full_name=$3, email=$4, is_active=$5 WHERE id=$1`,
      [cur.user_id, d.username, d.full_name, d.email, d.status === 'AKTIF']
    );
    await run(
      `UPDATE participants SET participant_code=$2, nik=$3, full_name=$4, birth_place=$5, birth_date=$6,
         gender=$7, profession=$8, formation_id=$9, unit_name=$10, phone=$11, email=$12,
         photo_data=COALESCE($13, photo_data), status=$14
       WHERE id=$1`,
      [id, d.participant_code, d.nik, d.full_name, d.birth_place, d.birth_date, d.gender, d.profession,
       d.formation_id, d.unit_name, d.phone, d.email, d.photo_data === undefined ? null : d.photo_data, d.status]
    );
  }).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', friendlyUnique(e)); throw e; });

  if (d.status === 'NONAKTIF') await revokeAllUserSessions(env, cur.user_id);

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PARTICIPANT_UPDATE', entityType: 'participant', entityId: id,
    detail: { status: d.status, formation_id: d.formation_id }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function resetParticipantPassword(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const pw = reqPassword(body.password);
  const rows = await q(
    env,
    `SELECT u.id AS user_id FROM participants p JOIN users u ON u.id = p.user_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  const userId = rows[0].user_id;
  await tx(env, async (run) => {
    await run(`UPDATE users SET password_hash = ${hashPasswordExpr(env, 2)} WHERE id = $1`, [userId, pw]);
    await run(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'PARTICIPANT_RESET_PASSWORD', entityType: 'participant', entityId: id,
    ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Password direset. Semua sesi login peserta dicabut.' } });
}

export async function toggleParticipantActive(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const active = body.active === true;
  const rows = await q(
    env,
    `SELECT u.id AS user_id, p.status FROM participants p JOIN users u ON u.id = p.user_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  const userId = rows[0].user_id;
  await tx(env, async (run) => {
    await run(`UPDATE users SET is_active = $2 WHERE id = $1`, [userId, active]);
    await run(`UPDATE participants SET status = $2 WHERE id = $1`, [id, active ? 'AKTIF' : 'NONAKTIF']);
    if (!active) await run(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [userId]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: active ? 'PARTICIPANT_ACTIVATE' : 'PARTICIPANT_DEACTIVATE',
    entityType: 'participant', entityId: id, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function deleteParticipant(request, env, ctx, c) {
  const id = c.params[0];
  const rows = await q(
    env,
    `SELECT p.id, u.id AS user_id,
       (SELECT count(*) FROM participant_exams pe WHERE pe.participant_id = p.id AND pe.status = 'BERLANGSUNG') AS ongoing
     FROM participants p JOIN users u ON u.id = p.user_id
     WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id]
  );
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', 'Peserta tidak ditemukan.');
  if (Number(rows[0].ongoing) > 0) {
    throw new HttpError(409, 'EXAM_ONGOING', 'Peserta sedang ujian. Tidak dapat dihapus saat ini.');
  }
  await tx(env, async (run) => {
    await run(`UPDATE participants SET deleted_at = now() WHERE id = $1`, [id]);
    await run(`UPDATE users SET deleted_at = now(), is_active = false WHERE id = $1`, [rows[0].user_id]);
    await run(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [rows[0].user_id]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'PARTICIPANT_DELETE', entityType: 'participant', entityId: id,
    ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Peserta dihapus (soft delete).' } });
}

// ---------------------------------------------------------------------
// POST /api/admin/participants/import — impor massal (all-or-nothing)
// ---------------------------------------------------------------------
export async function importParticipants(request, env, ctx, c) {
  const body = await readJson(request, 8 * 1024 * 1024);
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!rows.length) throw new HttpError(400, 'EMPTY_IMPORT', 'Tidak ada baris data untuk diimpor.');
  if (rows.length > 500) throw new HttpError(400, 'TOO_MANY_ROWS', 'Maksimal 500 baris per impor.');

  const errors = [];
  const seen = new Set();
  const formations = await q(env, `SELECT id, code, lower(name) AS lname FROM formations WHERE deleted_at IS NULL`);
  const findFormation = (ref) => {
    if (!ref) return null;
    const r = String(ref).trim().toLowerCase();
    return formations.find((f) => f.code.toLowerCase() === r || f.lname === r) || null;
  };
  const valid = [];
  rows.forEach((row, i) => {
    const line = i + 2; // +2: header CSV & indeks mulai 1
    try {
      const uname = username(row.username);
      const key = uname.toLowerCase();
      if (seen.has(key)) throw new HttpError(400, 'DUP', `Username duplikat di file: ${uname}`);
      seen.add(key);
      const n = nik16(row.nik);
      if (seen.has('n' + n)) throw new HttpError(400, 'DUP', `NIK duplikat di file: ${n}`);
      seen.add('n' + n);
      const code = reqStr(row.nomor_registrasi, 'Nomor registrasi', 3, 40);
      if (seen.has('c' + code)) throw new HttpError(400, 'DUP', `Nomor registrasi duplikat: ${code}`);
      seen.add('c' + code);
      const f = findFormation(row.formasi);
      if (!f) throw new HttpError(400, 'FORMASI', `Formasi tidak ditemukan: ${row.formasi}`);
      if (!row.password || String(row.password).length < 8) throw new HttpError(400, 'PASSWORD', 'Password minimal 8 karakter.');
      if (!row.nama_lengkap || String(row.nama_lengkap).trim().length < 3) throw new HttpError(400, 'NAMA', 'Nama lengkap minimal 3 karakter.');
      const gender = ['L', 'P'].includes(String(row.jenis_kelamin || '').trim().toUpperCase()) ? String(row.jenis_kelamin).trim().toUpperCase() : null;
      const bd = row.tanggal_lahir ? String(row.tanggal_lahir).trim() : null;
      if (bd && !/^\d{4}-\d{2}-\d{2}$/.test(bd)) throw new HttpError(400, 'TGL', 'Tanggal lahir format YYYY-MM-DD.');
      valid.push({
        username: uname,
        password: String(row.password),
        full_name: String(row.nama_lengkap).trim(),
        nik: n,
        participant_code: code,
        birth_place: row.tempat_lahir || null,
        birth_date: bd,
        gender,
        profession: row.profesi || null,
        formation_id: f.id,
        unit_name: row.unit_formasi || null,
        phone: row.nomor_hp || null,
        email: row.email || null,
      });
    } catch (e) {
      errors.push({ line, message: e.message || 'Baris tidak valid.' });
    }
  });

  // cek duplikat terhadap database
  if (valid.length) {
    const unames = valid.map((v) => v.username.toLowerCase());
    const niks = valid.map((v) => v.nik);
    const codes = valid.map((v) => v.participant_code);
    const dup = await q(
      env,
      `SELECT lower(username) AS uname FROM users WHERE lower(username) = ANY($1::text[]) AND deleted_at IS NULL
       UNION ALL
       SELECT nik FROM participants WHERE nik = ANY($2::text[]) AND deleted_at IS NULL
       UNION ALL
       SELECT participant_code FROM participants WHERE participant_code = ANY($3::text[]) AND deleted_at IS NULL`,
      [unames, niks, codes]
    );
    const dset = new Set(dup.map((d) => String(d.uname)));
    valid.forEach((v, i) => {
      const line = i + 2;
      if (dset.has(v.username.toLowerCase())) errors.push({ line, message: `Username sudah terdaftar: ${v.username}` });
      if (dset.has(v.nik)) errors.push({ line, message: `NIK sudah terdaftar: ${v.nik}` });
      if (dset.has(v.participant_code)) errors.push({ line, message: `Nomor registrasi sudah terdaftar: ${v.participant_code}` });
    });
  }

  if (errors.length) {
    return json({ ok: false, error: 'IMPORT_INVALID', message: `${errors.length} baris tidak valid. Tidak ada data yang diimpor.`, data: { errors } }, 422);
  }

  await tx(env, async (run) => {
    for (const v of valid) {
      const u = await run(
        `INSERT INTO users (username, password_hash, role_id, full_name, email)
         VALUES ($1, ${hashPasswordExpr(env, 2)}, (SELECT id FROM roles WHERE name='PESERTA'), $3, $4)
         RETURNING id`,
        [v.username, v.password, v.full_name, v.email]
      );
      await run(
        `INSERT INTO participants (user_id, participant_code, nik, full_name, birth_place, birth_date, gender,
           profession, formation_id, unit_name, phone, email, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'AKTIF')`,
        [u[0].id, v.participant_code, v.nik, v.full_name, v.birth_place, v.birth_date, v.gender,
         v.profession, v.formation_id, v.unit_name, v.phone, v.email]
      );
    }
  }).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', friendlyUnique(e)); throw e; });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'PARTICIPANT_IMPORT', entityType: 'participant',
    detail: { count: valid.length }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { imported: valid.length } }, 201);
}

// ---------------------------------------------------------------------
// Export CSV peserta
// ---------------------------------------------------------------------
export async function exportParticipants(request, env, ctx, c) {
  const rows = await q(
    env,
    `SELECT p.participant_code, p.nik, p.full_name, p.birth_place, p.birth_date, p.gender, p.profession,
            f.code AS formasi, p.unit_name, p.phone, p.email, u.username, u.is_active, p.status,
            ${EXAM_DISP_CASE} AS status_cbt
     FROM participants p
     JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
     LEFT JOIN formations f ON f.id = p.formation_id
     LEFT JOIN LATERAL (
       SELECT pe2.status, pe2.schedule_id FROM participant_exams pe2
       JOIN exam_schedules sx ON sx.id = pe2.schedule_id AND sx.status = 'AKTIF'
       WHERE pe2.participant_id = p.id AND pe2.status <> 'DIBATALKAN'
       ORDER BY pe2.created_at DESC LIMIT 1
     ) pe ON true
     LEFT JOIN exam_schedules s ON s.id = pe.schedule_id
     LEFT JOIN question_packages pkg ON pkg.participant_id = p.id AND pkg.deleted_at IS NULL
     WHERE p.deleted_at IS NULL
     ORDER BY p.participant_code`
  );
  const out = [
    ['Nomor Registrasi', 'NIK', 'Nama Lengkap', 'Tempat Lahir', 'Tanggal Lahir', 'JK', 'Profesi', 'Formasi', 'Unit Formasi', 'No HP', 'Email', 'Username', 'Akun Aktif', 'Status Akun', 'Status CBT'],
    ...rows.map((r) => [
      r.participant_code, r.nik, r.full_name, r.birth_place, r.birth_date, r.gender, r.profession,
      r.formasi, r.unit_name, r.phone, r.email, r.username, r.is_active ? 'YA' : 'TIDAK', r.status, r.status_cbt,
    ]),
  ];
  audit(env, ctx, { userId: c.auth.userId, action: 'EXPORT_PARTICIPANTS', ip: c.ip, userAgent: c.ua });
  return csvResponse('data-peserta-testcbt.csv', out);
}

// =====================================================================
// FORMASI
// =====================================================================

export async function listFormations(request, env, ctx, c) {
  const url = c.url;
  const onlyActive = url.searchParams.get('active') === '1';
  const rows = await q(
    env,
    `SELECT f.id, f.code, f.name, f.category, f.description, f.is_active, f.created_at,
            (SELECT count(*) FROM participants p WHERE p.formation_id = f.id AND p.deleted_at IS NULL) AS participant_count,
            (SELECT count(*) FROM questions q WHERE q.formation_id = f.id AND q.deleted_at IS NULL AND q.is_active = true) AS question_count
     FROM formations f
     WHERE f.deleted_at IS NULL ${onlyActive ? 'AND f.is_active = true' : ''}
     ORDER BY f.code`
  );
  return json({ ok: true, data: { items: rows.map((r) => ({ ...r, participant_count: Number(r.participant_count), question_count: Number(r.question_count) })) } });
}

export async function createFormation(request, env, ctx, c) {
  const body = await readJson(request);
  const code = reqStr(body.code, 'Kode formasi', 2, 30).toUpperCase().replace(/\s+/g, '_');
  const name = reqStr(body.name, 'Nama formasi', 3, 150);
  const category = ['MEDIS', 'KESEHATAN'].includes(body.category) ? body.category : 'KESEHATAN';
  const description = optStr(body.description, 'Deskripsi', 300);

  const created = await tx(env, async (run) => {
    const f = await run(
      `INSERT INTO formations (code, name, category, description) VALUES ($1,$2,$3,$4) RETURNING *`,
      [code, name, category, description]
    );
    await run(
      `INSERT INTO question_categories (name, type, formation_id) VALUES ($1,'KHUSUS',$2)`,
      [name, f[0].id]
    );
    return f[0];
  }).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', friendlyUnique(e)); throw e; });

  audit(env, ctx, {
    userId: c.auth.userId, action: 'FORMATION_CREATE', entityType: 'formation', entityId: created.id,
    detail: { code, name }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: created }, 201);
}

export async function updateFormation(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const cur = await q(env, `SELECT * FROM formations WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Formasi tidak ditemukan.');
  const name = body.name ? reqStr(body.name, 'Nama formasi', 3, 150) : cur[0].name;
  const category = ['MEDIS', 'KESEHATAN'].includes(body.category) ? body.category : cur[0].category;
  const description = body.description !== undefined ? optStr(body.description, 'Deskripsi', 300) : cur[0].description;
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : cur[0].is_active;
  await tx(env, async (run) => {
    await run(`UPDATE formations SET name=$2, category=$3, description=$4, is_active=$5 WHERE id=$1`, [id, name, category, description, isActive]);
    await run(`UPDATE question_categories SET name=$2, is_active=$3 WHERE formation_id=$1 AND type='KHUSUS'`, [id, name, isActive]);
  }).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', friendlyUnique(e)); throw e; });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'FORMATION_UPDATE', entityType: 'formation', entityId: id,
    detail: { name, is_active: isActive }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function deleteFormation(request, env, ctx, c) {
  const id = c.params[0];
  const cur = await q(env, `SELECT * FROM formations WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Formasi tidak ditemukan.');
  const usedP = await q(env, `SELECT count(*) AS n FROM participants WHERE formation_id = $1 AND deleted_at IS NULL`, [id]);
  const usedQ = await q(env, `SELECT count(*) AS n FROM questions WHERE formation_id = $1 AND deleted_at IS NULL`, [id]);
  if (Number(usedP[0].n) > 0 || Number(usedQ[0].n) > 0) {
    throw new HttpError(409, 'FORMATION_IN_USE', 'Formasi sudah digunakan peserta/soal. Gunakan nonaktifkan, bukan hapus.');
  }
  await tx(env, async (run) => {
    await run(`DELETE FROM question_categories WHERE formation_id = $1`, [id]);
    await run(`DELETE FROM formations WHERE id = $1`, [id]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'FORMATION_DELETE', entityType: 'formation', entityId: id,
    detail: { code: cur[0].code }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Formasi dihapus.' } });
}

// =====================================================================
// AKUN SUPERADMIN
// =====================================================================

export async function listAdmins(request, env, ctx, c) {
  const rows = await q(
    env,
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.last_login_at, u.created_at
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE r.name = 'SUPERADMIN' AND u.deleted_at IS NULL
     ORDER BY u.username`
  );
  return json({ ok: true, data: { items: rows } });
}

async function superadminCount(run) {
  const r = await run(
    `SELECT count(*) AS n FROM users u JOIN roles rr ON rr.id = u.role_id
     WHERE rr.name = 'SUPERADMIN' AND u.deleted_at IS NULL AND u.is_active = true`
  );
  return Number(r[0].n);
}

export async function createAdmin(request, env, ctx, c) {
  const body = await readJson(request);
  const uname = username(body.username);
  const pw = reqPassword(body.password);
  const fullName = reqStr(body.full_name, 'Nama lengkap', 3, 150);
  const email = emailish(body.email);
  const created = await q(
    env,
    `INSERT INTO users (username, password_hash, role_id, full_name, email)
     VALUES ($1, ${hashPasswordExpr(env, 2)}, (SELECT id FROM roles WHERE name='SUPERADMIN'), $3, $4)
     RETURNING id, username, full_name, email, is_active`,
    [uname, pw, fullName, email]
  ).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', 'Username sudah digunakan.'); throw e; });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'ADMIN_CREATE', entityType: 'user', entityId: created[0].id,
    detail: { username: uname }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: created[0] }, 201);
}

export async function updateAdmin(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const cur = await q(
    env,
    `SELECT u.* FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1 AND r.name = 'SUPERADMIN' AND u.deleted_at IS NULL`,
    [id]
  );
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Akun superadmin tidak ditemukan.');
  const uname = body.username ? username(body.username) : cur[0].username;
  const fullName = body.full_name ? reqStr(body.full_name, 'Nama lengkap', 3, 150) : cur[0].full_name;
  const email = body.email !== undefined ? emailish(body.email) : cur[0].email;
  const isActive = typeof body.is_active === 'boolean' ? body.is_active : cur[0].is_active;
  if (!isActive && id === c.auth.userId) {
    throw new HttpError(409, 'SELF_DEACTIVATE', 'Anda tidak dapat menonaktifkan akun sendiri.');
  }
  if (!isActive) {
    const n = await q(
      env,
      `SELECT count(*) AS n FROM users u JOIN roles rr ON rr.id = u.role_id
       WHERE rr.name = 'SUPERADMIN' AND u.deleted_at IS NULL AND u.is_active = true AND u.id <> $1`,
      [id]
    );
    if (Number(n[0].n) === 0) {
      throw new HttpError(409, 'LAST_ADMIN', 'Minimal harus ada satu superadmin aktif.');
    }
  }
  await q(
    env,
    `UPDATE users SET username=$2, full_name=$3, email=$4, is_active=$5 WHERE id=$1`,
    [id, uname, fullName, email, isActive]
  ).catch((e) => { if (uniqueViolation(e)) throw new HttpError(409, 'DUPLICATE', 'Username sudah digunakan.'); throw e; });
  if (!isActive) await revokeAllUserSessions(env, id);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'ADMIN_UPDATE', entityType: 'user', entityId: id,
    detail: { is_active: isActive }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function resetAdminPassword(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const pw = reqPassword(body.password);
  const cur = await q(
    env,
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1 AND r.name = 'SUPERADMIN' AND u.deleted_at IS NULL`,
    [id]
  );
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Akun superadmin tidak ditemukan.');
  await q(env, `UPDATE users SET password_hash = ${hashPasswordExpr(env, 2)} WHERE id = $1`, [id, pw]);
  await revokeAllUserSessions(env, id);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'ADMIN_RESET_PASSWORD', entityType: 'user', entityId: id,
    ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Password direset. Semua sesi akun tersebut dicabut.' } });
}

export async function deleteAdmin(request, env, ctx, c) {
  const id = c.params[0];
  if (id === c.auth.userId) throw new HttpError(409, 'SELF_DELETE', 'Anda tidak dapat menghapus akun sendiri.');
  const cur = await q(
    env,
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.id = $1 AND r.name = 'SUPERADMIN' AND u.deleted_at IS NULL`,
    [id]
  );
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Akun superadmin tidak ditemukan.');
  const n = await superadminCount(async (t, p) => q(env, t, p));
  const actives = await q(
    env,
    `SELECT count(*) AS n FROM users u JOIN roles rr ON rr.id = u.role_id
     WHERE rr.name = 'SUPERADMIN' AND u.deleted_at IS NULL AND u.is_active = true AND u.id <> $1`,
    [id]
  );
  if (Number(actives[0].n) === 0 && cur[0].id) {
    throw new HttpError(409, 'LAST_ADMIN', 'Minimal harus ada satu superadmin aktif.');
  }
  await q(env, `UPDATE users SET deleted_at = now(), is_active = false WHERE id = $1`, [id]);
  await revokeAllUserSessions(env, id);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'ADMIN_DELETE', entityType: 'user', entityId: id, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}
