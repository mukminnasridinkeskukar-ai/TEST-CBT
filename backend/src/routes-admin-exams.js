// =====================================================================
// TEST-CBT :: routes-admin-exams.js — Jadwal, Monitoring, Hasil,
// Dashboard, Pengaturan, Audit, Backup/Export
// =====================================================================
import { q, tx } from './db.js';
import {
  HttpError, json, readJson, reqStr, optStr, reqInt, optBool, uuid, reqDateISO,
  localToUtcISO, audit, csvResponse,
} from './util.js';
import { autoFinalizeExpired } from './exam-engine.js';
import { getSettings as readSettings, snapshotScheduleQuestions } from './exam-engine.js';

function pageParams(url, defPer = 20) {
  const page = Math.max(1, reqInt(url.searchParams.get('page') || 1, 'Halaman', 1, 100000));
  const per = Math.min(100, Math.max(1, reqInt(url.searchParams.get('per_page') || defPer, 'Per halaman', 1, 100)));
  return { page, per, offset: (page - 1) * per };
}

// =====================================================================
// JADWAL CBT
// =====================================================================

export async function listSchedules(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url);
  const status = url.searchParams.get('status') || '';
  const search = (url.searchParams.get('search') || '').trim();
  const conds = ['s.deleted_at IS NULL'];
  const params = [];
  if (status) { params.push(status); conds.push(`s.status = $${params.length}`); }
  if (search) { params.push(`%${search.toLowerCase()}%`); const n = params.length; conds.push(`lower(s.title) LIKE $${n}`); }
  const where = conds.join(' AND ');
  const rows = await q(
    env,
    `WITH base AS (
       SELECT s.id, s.title, s.description, s.exam_date, s.start_at, s.end_at, s.duration_minutes,
              s.status, s.cancel_reason, s.formation_id, f.code AS formation_code, f.name AS formation_name,
              s.is_random_questions, s.allow_back_navigation, s.allow_mark_review,
              s.show_score_to_participant, s.show_passing_status, s.created_at,
              (SELECT count(*) FROM schedule_participants sp WHERE sp.schedule_id = s.id) AS scheduled_count,
              (SELECT count(*) FROM participant_exams pe WHERE pe.schedule_id = s.id AND pe.status = 'BERLANGSUNG') AS ongoing_count,
              (SELECT count(*) FROM participant_exams pe WHERE pe.schedule_id = s.id AND pe.status IN ('SELESAI','WAKTU_HABIS')) AS finished_count,
              (SELECT round(avg(er.final_score),2) FROM participant_exams pe JOIN exam_results er ON er.participant_exam_id = pe.id
               WHERE pe.schedule_id = s.id AND pe.status IN ('SELESAI','WAKTU_HABIS')) AS avg_score
       FROM exam_schedules s
       LEFT JOIN formations f ON f.id = s.formation_id
       WHERE ${where}
     )
     SELECT *, count(*) OVER () AS total FROM base
     ORDER BY start_at DESC LIMIT ${per} OFFSET ${offset}`,
    params
  );
  const items = rows.map((r) => ({ ...r, total: Number(r.total), scheduled_count: Number(r.scheduled_count), ongoing_count: Number(r.ongoing_count), finished_count: Number(r.finished_count) }));
  const total = items.length ? items[0].total : 0;
  return json({ ok: true, data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) } });
}

export async function getSchedule(request, env, ctx, c) {
  const id = c.params[0];
  const rows = await q(env, `SELECT s.*, f.code AS formation_code, f.name AS formation_name FROM exam_schedules s LEFT JOIN formations f ON f.id = s.formation_id WHERE s.id = $1 AND s.deleted_at IS NULL`, [id]);
  if (!rows.length) throw new HttpError(404, 'NOT_FOUND', 'Jadwal tidak ditemukan.');
  const participants = await q(
    env,
    `SELECT p.id, p.participant_code, p.full_name, f.code AS formation_code,
            pe.status AS exam_status, pe.started_at, pe.finished_at, er.final_score
     FROM schedule_participants sp
     JOIN participants p ON p.id = sp.participant_id AND p.deleted_at IS NULL
     LEFT JOIN formations f ON f.id = p.formation_id
     LEFT JOIN participant_exams pe ON pe.participant_id = p.id AND pe.schedule_id = sp.schedule_id AND pe.status <> 'DIBATALKAN'
     LEFT JOIN exam_results er ON er.participant_exam_id = pe.id
     WHERE sp.schedule_id = $1
     ORDER BY p.participant_code LIMIT 500`,
    [id]
  );
  return json({ ok: true, data: { schedule: rows[0], participants } });
}

function validateScheduleBody(body, offsetMinutes) {
  const title = reqStr(body.title, 'Judul jadwal', 3, 200);
  const description = optStr(body.description, 'Keterangan', 2000);
  const examDate = reqDateISO(body.exam_date, 'Tanggal ujian');
  const startAt = localToUtcISO(body.start_at, offsetMinutes, 'Jam mulai');
  const endAt = localToUtcISO(body.end_at, offsetMinutes, 'Batas akhir');
  const duration = reqInt(body.duration_minutes, 'Durasi', 1, 600);
  if (new Date(endAt) <= new Date(startAt)) {
    throw new HttpError(400, 'INVALID_WINDOW', 'Batas akhir harus setelah jam mulai.');
  }
  if (new Date(endAt) - new Date(startAt) < duration * 60000) {
    throw new HttpError(400, 'INVALID_WINDOW', 'Jendela pelaksanaan lebih pendek dari durasi ujian.');
  }
  const targetMode = body.target_mode === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'FORMATION';
  const formationId = body.formation_id || null;
  const participantIds = Array.isArray(body.participant_ids) ? body.participant_ids : [];
  if (targetMode === 'FORMATION' && !formationId) {
    throw new HttpError(400, 'FORMATION_REQUIRED', 'Jadwal kolektif wajib memilih formasi.');
  }
  if (targetMode === 'INDIVIDUAL' && participantIds.length === 0) {
    throw new HttpError(400, 'PARTICIPANT_REQUIRED', 'Jadwal individual wajib memilih minimal satu peserta.');
  }
  if (participantIds.length > 500) throw new HttpError(400, 'TOO_MANY', 'Maksimal 500 peserta per jadwal individual.');
  const status = ['DRAFT', 'AKTIF'].includes(body.status) ? body.status : 'AKTIF';
  const overrides = {
    is_random_questions: optBool(body.is_random_questions),
    allow_back_navigation: optBool(body.allow_back_navigation),
    allow_mark_review: optBool(body.allow_mark_review),
    show_score_to_participant: optBool(body.show_score_to_participant),
    show_passing_status: optBool(body.show_passing_status),
  };
  return { title, description, examDate, startAt, endAt, duration, targetMode, formationId, participantIds, status, overrides };
}

async function resolveTargets(env, targetMode, formationId, participantIds) {
  let ids;
  if (targetMode === 'FORMATION') {
    const rows = await q(
      env,
      `SELECT id FROM participants WHERE formation_id = $1 AND deleted_at IS NULL AND status = 'AKTIF'`,
      [formationId]
    );
    ids = rows.map((r) => r.id);
  } else {
    ids = participantIds.map((x) => uuid(x, 'Peserta'));
    const found = await q(
      env,
      `SELECT id FROM participants WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND status = 'AKTIF'`,
      [ids]
    );
    ids = found.map((r) => r.id);
  }
  if (!ids.length) throw new HttpError(409, 'NO_PARTICIPANTS', 'Tidak ada peserta aktif yang cocok dengan target jadwal.');
  return ids;
}

async function findConflicts(env, ids, startAt, endAt, excludeId) {
  const rows = await q(
    env,
    `SELECT DISTINCT p.participant_code, s.title
     FROM schedule_participants sp
     JOIN participants p ON p.id = sp.participant_id
     JOIN exam_schedules s ON s.id = sp.schedule_id
     WHERE s.status = 'AKTIF' AND s.deleted_at IS NULL AND s.id <> COALESCE($4::uuid, '00000000-0000-0000-0000-000000000000')
       AND s.start_at < $2 AND s.end_at > $3
       AND sp.participant_id = ANY($1::uuid[])
     LIMIT 10`,
    [ids, startAt, endAt, excludeId || null]
  );
  return rows;
}

export async function createSchedule(request, env, ctx, c) {
  const body = await readJson(request);
  const d = validateScheduleBody(body, Number(env.TZ_OFFSET_MINUTES || 480));
  const ids = await resolveTargets(env, d.targetMode, d.formationId, d.participantIds);
  const conflicts = await findConflicts(env, ids, d.startAt, d.endAt, null);
  if (conflicts.length) {
    throw new HttpError(409, 'SCHEDULE_CONFLICT',
      `Benturan jadwal: ${conflicts.length} peserta sudah terjadwal pada sesi lain yang beriraman (contoh: ${conflicts[0].participant_code} - ${conflicts[0].title}).`);
  }
  const settings = await readSettings(env);
  const snapFlags = { is_random_questions: d.overrides.is_random_questions === null ? settings.default_is_random_questions : d.overrides.is_random_questions };
  const created = await tx(env, async (run) => {
    const s = await run(
      `INSERT INTO exam_schedules
         (title, description, exam_date, start_at, end_at, duration_minutes, formation_id, status,
          is_random_questions, allow_back_navigation, allow_mark_review, show_score_to_participant,
          show_passing_status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [d.title, d.description, d.examDate, d.startAt, d.endAt, d.duration,
       d.targetMode === 'FORMATION' ? d.formationId : null, d.status,
       d.overrides.is_random_questions, d.overrides.allow_back_navigation, d.overrides.allow_mark_review,
       d.overrides.show_score_to_participant, d.overrides.show_passing_status, c.auth.userId]
    );
    await run(
      `INSERT INTO schedule_participants (schedule_id, participant_id)
       SELECT $1, x FROM unnest($2::uuid[]) AS t(x)
       ON CONFLICT (schedule_id, participant_id) DO NOTHING`,
      [s[0].id, ids]
    );
    await run(
      `INSERT INTO participant_exams (participant_id, schedule_id, status)
       SELECT x, $1, 'TERJADWAL' FROM unnest($2::uuid[]) AS t(x)
       ON CONFLICT (participant_id, schedule_id) DO NOTHING`,
      [s[0].id, ids]
    );
    // Snapshot permanen untuk peserta yang paketnya sudah TERKUNCI
    await snapshotScheduleQuestions(run, s[0].id, snapFlags);
    return s[0];
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SCHEDULE_CREATE', entityType: 'exam_schedule', entityId: created.id,
    detail: { title: d.title, targets: ids.length, start: d.startAt, end: d.endAt }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { schedule: created, participants: ids.length } }, 201);
}

export async function updateSchedule(request, env, ctx, c) {
  const id = c.params[0];
  const cur = await q(env, `SELECT * FROM exam_schedules WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Jadwal tidak ditemukan.');
  const started = await q(
    env,
    `SELECT count(*) AS n FROM participant_exams WHERE schedule_id = $1 AND status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS')`,
    [id]
  );
  if (Number(started[0].n) > 0) {
    throw new HttpError(409, 'SCHEDULE_LOCKED', 'Ujian sudah dimulai pada jadwal ini. Perubahan tidak diizinkan.');
  }
  const body = await readJson(request);
  const d = validateScheduleBody(body, Number(env.TZ_OFFSET_MINUTES || 480));
  const ids = await resolveTargets(env, d.targetMode, d.formationId, d.participantIds);
  const conflicts = await findConflicts(env, ids, d.startAt, d.endAt, id);
  if (conflicts.length) {
    throw new HttpError(409, 'SCHEDULE_CONFLICT', 'Benturan jadwal dengan sesi lain yang beriraman.');
  }
  const settings = await readSettings(env);
  const snapFlags = { is_random_questions: d.overrides.is_random_questions === null ? settings.default_is_random_questions : d.overrides.is_random_questions };
  await tx(env, async (run) => {
    await run(
      `UPDATE exam_schedules SET title=$2, description=$3, exam_date=$4, start_at=$5, end_at=$6,
         duration_minutes=$7, formation_id=$8, status=$9, is_random_questions=$10,
         allow_back_navigation=$11, allow_mark_review=$12, show_score_to_participant=$13,
         show_passing_status=$14 WHERE id=$1`,
      [id, d.title, d.description, d.examDate, d.startAt, d.endAt, d.duration,
       d.targetMode === 'FORMATION' ? d.formationId : null, d.status,
       d.overrides.is_random_questions, d.overrides.allow_back_navigation, d.overrides.allow_mark_review,
       d.overrides.show_score_to_participant, d.overrides.show_passing_status]
    );
    await run(`DELETE FROM schedule_participants WHERE schedule_id = $1`, [id]);
    await run(
      `INSERT INTO schedule_participants (schedule_id, participant_id)
       SELECT $1, x FROM unnest($2::uuid[]) AS t(x) ON CONFLICT (schedule_id, participant_id) DO NOTHING`,
      [id, ids]
    );
    await run(`DELETE FROM participant_exams WHERE schedule_id = $1 AND status = 'TERJADWAL'`, [id]);
    await run(
      `INSERT INTO participant_exams (participant_id, schedule_id, status)
       SELECT x, $1, 'TERJADWAL' FROM unnest($2::uuid[]) AS t(x)
       ON CONFLICT (participant_id, schedule_id) DO NOTHING`,
      [id, ids]
    );
    await snapshotScheduleQuestions(run, id, snapFlags);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SCHEDULE_UPDATE', entityType: 'exam_schedule', entityId: id,
    detail: { title: d.title, targets: ids.length }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function cancelSchedule(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const reason = reqStr(body.reason, 'Alasan pembatalan', 5, 500);
  const cur = await q(env, `SELECT * FROM exam_schedules WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Jadwal tidak ditemukan.');
  if (cur[0].status === 'DIBATALKAN') return json({ ok: true });
  const started = await q(
    env,
    `SELECT count(*) AS n FROM participant_exams WHERE schedule_id = $1 AND status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS')`,
    [id]
  );
  if (Number(started[0].n) > 0) {
    throw new HttpError(409, 'SCHEDULE_LOCKED', 'Ada peserta yang sudah/sedang ujian. Jadwal tidak dapat dibatalkan.');
  }
  await tx(env, async (run) => {
    await run(`UPDATE exam_schedules SET status='DIBATALKAN', cancel_reason=$2 WHERE id=$1`, [id, reason]);
    await run(`UPDATE participant_exams SET status='DIBATALKAN' WHERE schedule_id=$1 AND status='TERJADWAL'`, [id]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SCHEDULE_CANCEL', entityType: 'exam_schedule', entityId: id,
    detail: { reason }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { message: 'Jadwal dibatalkan.' } });
}

export async function updateScheduleStatus(request, env, ctx, c) {
  const id = c.params[0];
  const body = await readJson(request);
  const status = ['DRAFT', 'AKTIF', 'SELESAI'].includes(body.status) ? body.status : null;
  if (!status) throw new HttpError(400, 'INVALID_STATUS', 'Status tidak valid.');
  const cur = await q(env, `SELECT status FROM exam_schedules WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (!cur.length) throw new HttpError(404, 'NOT_FOUND', 'Jadwal tidak ditemukan.');
  if (cur[0].status === 'DIBATALKAN') throw new HttpError(409, 'SCHEDULE_CANCELLED', 'Jadwal sudah dibatalkan.');
  await q(env, `UPDATE exam_schedules SET status=$2 WHERE id=$1`, [id, status]);
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SCHEDULE_STATUS', entityType: 'exam_schedule', entityId: id,
    detail: { status }, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

export async function deleteSchedule(request, env, ctx, c) {
  const id = c.params[0];
  const started = await q(
    env,
    `SELECT count(*) AS n FROM participant_exams WHERE schedule_id = $1 AND status IN ('BERLANGSUNG','SELESAI','WAKTU_HABIS')`,
    [id]
  );
  if (Number(started[0].n) > 0) throw new HttpError(409, 'SCHEDULE_LOCKED', 'Jadwal sudah dipakai ujian. Gunakan pembatalan.');
  await tx(env, async (run) => {
    await run(`UPDATE participant_exams SET status='DIBATALKAN' WHERE schedule_id=$1 AND status='TERJADWAL'`, [id]);
    await run(`UPDATE exam_schedules SET deleted_at=now() WHERE id=$1`, [id]);
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SCHEDULE_DELETE', entityType: 'exam_schedule', entityId: id, ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true });
}

// =====================================================================
// MONITORING REAL-TIME
// =====================================================================

export async function monitoring(request, env, ctx, c) {
  await autoFinalizeExpired(env, ctx, 25);
  const ongoing = await q(
    env,
    `SELECT pe.id, pe.started_at, pe.deadline_at,
            p.id AS participant_id, p.participant_code, p.full_name,
            (p.photo_data IS NOT NULL) AS has_photo,
            f.name AS formation_name, s.title AS schedule_title,
            (SELECT count(*) FROM participant_answers a WHERE a.participant_exam_id = pe.id AND a.selected_label IS NOT NULL) AS answered,
            (SELECT count(*) FROM participant_exam_questions pq WHERE pq.participant_exam_id = pe.id) AS total_questions,
            (SELECT max(a.updated_at) FROM participant_answers a WHERE a.participant_exam_id = pe.id) AS last_activity,
            (SELECT max(es.last_seen_at) FROM exam_sessions es WHERE es.participant_exam_id = pe.id) AS last_seen
     FROM participant_exams pe
     JOIN participants p ON p.id = pe.participant_id
     LEFT JOIN formations f ON f.id = p.formation_id
     JOIN exam_schedules s ON s.id = pe.schedule_id
     WHERE pe.status = 'BERLANGSUNG'
     ORDER BY pe.started_at LIMIT 300`
  );
  const recentFinished = await q(
    env,
    `SELECT pe.id, pe.status, pe.started_at, pe.finished_at, pe.finalize_reason,
            p.participant_code, p.full_name, f.name AS formation_name, s.title AS schedule_title,
            er.final_score
     FROM participant_exams pe
     JOIN participants p ON p.id = pe.participant_id
     LEFT JOIN formations f ON f.id = p.formation_id
     JOIN exam_schedules s ON s.id = pe.schedule_id
     LEFT JOIN exam_results er ON er.participant_exam_id = pe.id
     WHERE pe.status IN ('SELESAI','WAKTU_HABIS')
     ORDER BY pe.finished_at DESC NULLS LAST LIMIT 30`
  );
  const summary = await q(
    env,
    `SELECT
       (SELECT count(*) FROM participant_exams WHERE status='BERLANGSUNG') AS ongoing,
       (SELECT count(*) FROM participant_exams WHERE status='TERJADWAL') AS pending,
       (SELECT count(*) FROM participant_exams WHERE status='SELESAI') AS selesai,
       (SELECT count(*) FROM participant_exams WHERE status='WAKTU_HABIS') AS waktu_habis`
  );
  return json({
    ok: true,
    data: {
      server_time: new Date().toISOString(),
      ongoing: ongoing.map((r) => ({ ...r, answered: Number(r.answered), total_questions: Number(r.total_questions), has_photo: !!r.has_photo })),
      recent_finished: recentFinished,
      summary: {
        ongoing: Number(summary[0].ongoing),
        pending: Number(summary[0].pending),
        selesai: Number(summary[0].selesai),
        waktu_habis: Number(summary[0].waktu_habis),
      },
    },
  });
}

// =====================================================================
// HASIL & PENILAIAN
// =====================================================================

export async function listResults(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url);
  const search = (url.searchParams.get('search') || '').trim();
  const formationId = url.searchParams.get('formation_id') || '';
  const scheduleId = url.searchParams.get('schedule_id') || '';
  const status = url.searchParams.get('status') || '';
  const conds = ['p.deleted_at IS NULL'];
  const params = [];
  if (search) { params.push(`%${search.toLowerCase()}%`); const n = params.length; conds.push(`(lower(p.full_name) LIKE $${n} OR lower(p.participant_code) LIKE $${n} OR lower(p.nik) LIKE $${n})`); }
  if (formationId) { params.push(formationId); conds.push(`p.formation_id = $${params.length}`); }
  if (scheduleId) { params.push(scheduleId); conds.push(`pe.schedule_id = $${params.length}`); }
  if (status) { params.push(status); conds.push(`pe.status = $${params.length}`); }
  const where = conds.join(' AND ');
  const rows = await q(
    env,
    `WITH base AS (
       SELECT er.id AS result_id, pe.id AS exam_id, pe.status, pe.started_at, pe.finished_at, pe.finalize_reason,
              p.id AS participant_id, p.participant_code, p.nik, p.full_name, p.photo_data,
              f.name AS formation_name, f.code AS formation_code, s.title AS schedule_title, s.exam_date,
              er.total_questions, er.correct_count, er.wrong_count, er.unanswered_count,
              er.correct_general, er.correct_specific, er.score_general, er.score_specific,
              er.final_score, er.scoring_mode, er.created_at
       FROM exam_results er
       JOIN participant_exams pe ON pe.id = er.participant_exam_id
       JOIN participants p ON p.id = pe.participant_id
       LEFT JOIN formations f ON f.id = p.formation_id
       JOIN exam_schedules s ON s.id = pe.schedule_id
       WHERE ${where}
     )
     SELECT *, count(*) OVER () AS total FROM base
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
  return json({ ok: true, data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) } });
}

export async function getResultDetail(request, env, ctx, c) {
  const examId = c.params[0];
  const head = await q(
    env,
    `SELECT pe.id, pe.status, pe.started_at, pe.deadline_at, pe.finished_at, pe.finalize_reason,
            p.id AS participant_id, p.participant_code, p.nik, p.full_name, p.photo_data,
            p.birth_place, p.birth_date, p.gender, p.profession, p.unit_name,
            f.name AS formation_name, f.code AS formation_code,
            s.title AS schedule_title, s.exam_date, s.duration_minutes,
            er.*
     FROM participant_exams pe
     JOIN participants p ON p.id = pe.participant_id
     LEFT JOIN formations f ON f.id = p.formation_id
     JOIN exam_schedules s ON s.id = pe.schedule_id
     LEFT JOIN exam_results er ON er.participant_exam_id = pe.id
     WHERE pe.id = $1`,
    [examId]
  );
  if (!head.length) throw new HttpError(404, 'NOT_FOUND', 'Data ujian tidak ditemukan.');
  const questions = await q(
    env,
    `SELECT pq.no, pq.question_type, pq.question_text, pq.options, pq.correct_label, pq.difficulty,
            a.selected_label, a.is_marked
     FROM participant_exam_questions pq
     LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
     WHERE pq.participant_exam_id = $1
     ORDER BY pq.no`,
    [examId]
  );
  const h = head[0];
  const { photo_data, ...rest } = h;
  return json({
    ok: true,
    data: {
      exam: { ...rest, has_photo: !!photo_data },
      questions: questions.map((r) => ({
        ...r,
        options: typeof r.options === 'string' ? JSON.parse(r.options) : r.options,
        is_correct: r.selected_label !== null && r.selected_label === r.correct_label,
      })),
    },
  });
}

export async function exportResultsCsv(request, env, ctx, c) {
  const rows = await q(
    env,
    `SELECT p.participant_code, p.nik, p.full_name, f.name AS formasi, s.title AS jadwal, s.exam_date,
            er.total_questions, er.correct_count, er.wrong_count, er.unanswered_count,
            er.correct_general, er.correct_specific, er.score_general, er.score_specific,
            er.final_score, pe.status, pe.finalize_reason, pe.started_at, pe.finished_at,
            EXTRACT(EPOCH FROM (pe.finished_at - pe.started_at))/60 AS durasi_menit
     FROM exam_results er
     JOIN participant_exams pe ON pe.id = er.participant_exam_id
     JOIN participants p ON p.id = pe.participant_id
     LEFT JOIN formations f ON f.id = p.formation_id
     JOIN exam_schedules s ON s.id = pe.schedule_id
     WHERE p.deleted_at IS NULL
     ORDER BY er.final_score DESC, p.participant_code`
  );
  const out = [
    ['Nomor Registrasi', 'NIK', 'Nama', 'Formasi', 'Jadwal', 'Tanggal', 'Total Soal', 'Benar', 'Salah', 'Tidak Dijawab', 'Benar Umum', 'Benar Khusus', 'Nilai Umum', 'Nilai Khusus', 'Nilai Akhir', 'Status', 'Alasan Finalisasi', 'Mulai', 'Selesai', 'Durasi (menit)'],
    ...rows.map((r) => [
      r.participant_code, r.nik, r.full_name, r.formasi, r.jadwal, r.exam_date, r.total_questions,
      r.correct_count, r.wrong_count, r.unanswered_count, r.correct_general, r.correct_specific,
      r.score_general, r.score_specific, r.final_score, r.status, r.finalize_reason,
      r.started_at, r.finished_at, r.durasi_menit ? Math.round(Number(r.durasi_menit) * 100) / 100 : null,
    ]),
  ];
  audit(env, ctx, { userId: c.auth.userId, action: 'EXPORT_RESULTS', ip: c.ip, userAgent: c.ua });
  return csvResponse('rekap-hasil-testcbt.csv', out);
}

// =====================================================================
// DASHBOARD
// =====================================================================

export async function dashboard(request, env, ctx, c) {
  const stats = await q(
    env,
    `SELECT
       (SELECT count(*) FROM participants WHERE deleted_at IS NULL) AS total_participants,
       (SELECT count(*) FROM participants p JOIN users u ON u.id = p.user_id
         WHERE p.deleted_at IS NULL AND u.is_active = true AND p.status = 'AKTIF') AS active_accounts,
       (SELECT count(DISTINCT sp.participant_id) FROM schedule_participants sp
         JOIN exam_schedules s ON s.id = sp.schedule_id AND s.status = 'AKTIF' AND s.deleted_at IS NULL) AS scheduled,
       (SELECT count(*) FROM participant_exams pe JOIN exam_schedules s ON s.id = pe.schedule_id
         WHERE s.status = 'AKTIF' AND s.deleted_at IS NULL AND pe.status IN ('TERJADWAL','SIAP')) AS not_yet,
       (SELECT count(*) FROM participant_exams WHERE status = 'BERLANGSUNG') AS ongoing,
       (SELECT count(*) FROM participant_exams WHERE status IN ('SELESAI','WAKTU_HABIS')) AS finished,
       (SELECT count(*) FROM questions WHERE type = 'UMUM' AND is_active = true AND deleted_at IS NULL) AS q_umum,
       (SELECT count(*) FROM questions WHERE type = 'KHUSUS' AND is_active = true AND deleted_at IS NULL) AS q_khusus,
       (SELECT count(*) FROM formations WHERE is_active = true AND deleted_at IS NULL) AS formations,
       (SELECT round(avg(final_score), 2) FROM exam_results) AS avg_score`
  );

  const byFormation = await q(
    env,
    `SELECT f.name, f.code, count(p.id) AS total
     FROM formations f
     LEFT JOIN participants p ON p.formation_id = f.id AND p.deleted_at IS NULL
     WHERE f.deleted_at IS NULL AND f.is_active = true
     GROUP BY f.id, f.name, f.code ORDER BY f.code`
  );

  const byStatus = await q(
    env,
    `WITH agg AS (
       SELECT p.id, pkg.status AS pkg_status, s.status AS sched_status,
              (SELECT pe.status FROM participant_exams pe
                JOIN exam_schedules sx ON sx.id = pe.schedule_id AND sx.status = 'AKTIF'
                WHERE pe.participant_id = p.id AND pe.status <> 'DIBATALKAN'
                ORDER BY pe.created_at DESC LIMIT 1) AS exam_status
       FROM participants p
       JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
       LEFT JOIN question_packages pkg ON pkg.participant_id = p.id AND pkg.deleted_at IS NULL
       LEFT JOIN LATERAL (
         SELECT sp.schedule_id FROM schedule_participants sp
         JOIN exam_schedules s2 ON s2.id = sp.schedule_id AND s2.status = 'AKTIF'
         WHERE sp.participant_id = p.id LIMIT 1
       ) sch ON true
       LEFT JOIN exam_schedules s ON s.id = sch.schedule_id
       WHERE p.deleted_at IS NULL
     )
     SELECT CASE
       WHEN exam_status = 'BERLANGSUNG' THEN 'SEDANG_BERLANGSUNG'
       WHEN exam_status = 'SELESAI' THEN 'SELESAI'
       WHEN exam_status = 'WAKTU_HABIS' THEN 'WAKTU_HABIS'
       WHEN exam_status = 'TERJADWAL' AND pkg_status = 'TERKUNCI' THEN 'SIAP_MENGIKUTI'
       WHEN exam_status = 'TERJADWAL' THEN 'TERJADWAL'
       WHEN sched_status = 'AKTIF' THEN 'TERJADWAL'
       ELSE 'BELUM_DIJADWALKAN' END AS status, count(*) AS total
     FROM agg GROUP BY 1 ORDER BY 1`
  );

  const scoreDist = await q(
    env,
    `SELECT width_bucket(final_score, 0, 100, 10) AS bucket, count(*) AS total
     FROM exam_results GROUP BY 1 ORDER BY 1`
  );

  const byFormationScores = await q(
    env,
    `SELECT f.name, round(avg(er.final_score), 2) AS avg_score, count(*) AS total
     FROM exam_results er
     JOIN participant_exams pe ON pe.id = er.participant_exam_id
     JOIN participants p ON p.id = pe.participant_id
     LEFT JOIN formations f ON f.id = p.formation_id
     GROUP BY f.name ORDER BY f.name NULLS LAST`
  );

  const bySchedule = await q(
    env,
    `SELECT s.id, s.title, s.exam_date, s.status, s.start_at,
            (SELECT count(*) FROM schedule_participants sp WHERE sp.schedule_id = s.id) AS scheduled,
            (SELECT count(*) FROM participant_exams pe WHERE pe.schedule_id = s.id AND pe.status = 'BERLANGSUNG') AS ongoing,
            (SELECT count(*) FROM participant_exams pe WHERE pe.schedule_id = s.id AND pe.status IN ('SELESAI','WAKTU_HABIS')) AS finished,
            (SELECT round(avg(er.final_score), 2) FROM participant_exams pe JOIN exam_results er ON er.participant_exam_id = pe.id
              WHERE pe.schedule_id = s.id AND pe.status IN ('SELESAI','WAKTU_HABIS')) AS avg_score
     FROM exam_schedules s WHERE s.deleted_at IS NULL ORDER BY s.start_at DESC LIMIT 12`
  );

  const s = stats[0];
  return json({
    ok: true,
    data: {
      stats: {
        total_participants: Number(s.total_participants),
        active_accounts: Number(s.active_accounts),
        scheduled: Number(s.scheduled),
        not_yet: Number(s.not_yet),
        ongoing: Number(s.ongoing),
        finished: Number(s.finished),
        q_umum: Number(s.q_umum),
        q_khusus: Number(s.q_khusus),
        formations: Number(s.formations),
        avg_score: s.avg_score === null ? null : Number(s.avg_score),
      },
      charts: {
        by_formation: byFormation.map((r) => ({ name: r.name || r.code, total: Number(r.total) })),
        by_status: byStatus.map((r) => ({ status: r.status, total: Number(r.total) })),
        score_distribution: scoreDist.map((r) => ({ bucket: Number(r.bucket), total: Number(r.total) })),
        results_by_formation: byFormationScores.map((r) => ({ name: r.name || '—', avg_score: r.avg_score === null ? null : Number(r.avg_score), total: Number(r.total) })),
        by_schedule: bySchedule.map((r) => ({
          id: r.id, title: r.title, exam_date: r.exam_date, status: r.status,
          scheduled: Number(r.scheduled), ongoing: Number(r.ongoing), finished: Number(r.finished),
          avg_score: r.avg_score === null ? null : Number(r.avg_score),
        })),
      },
    },
  });
}

// =====================================================================
// PENGATURAN SISTEM
// =====================================================================

const SETTING_KEYS = [
  'scoring_mode', 'weight_general', 'weight_specific',
  'default_is_random_questions', 'default_allow_back_navigation', 'default_allow_mark_review',
  'default_show_score_to_participant', 'default_show_passing_status', 'passing_score', 'exam_period_open',
];

export async function getSettingsAdmin(request, env, ctx, c) {
  const rows = await q(env, `SELECT setting_key, setting_value, description, updated_at FROM exam_settings ORDER BY setting_key`);
  const out = {};
  for (const r of rows) {
    let v = r.setting_value;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { /* string */ } }
    out[r.setting_key] = v;
  }
  return json({ ok: true, data: { settings: out, descriptions: rows.map((r) => ({ key: r.setting_key, description: r.description })) } });
}

export async function updateSettingsAdmin(request, env, ctx, c) {
  const body = await readJson(request);
  const updates = [];
  for (const [k, v] of Object.entries(body || {})) {
    if (!SETTING_KEYS.includes(k)) throw new HttpError(400, 'INVALID_SETTING', `Pengaturan tidak dikenal: ${k}`);
    let jsonVal;
    if (k === 'scoring_mode') {
      jsonVal = JSON.stringify(v === 'WEIGHTED' ? 'WEIGHTED' : 'SIMPLE');
    } else if (k === 'weight_general' || k === 'weight_specific') {
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0 || n > 1000) throw new HttpError(400, 'INVALID_SETTING', 'Bobot harus angka 0.1-1000.');
      jsonVal = JSON.stringify(n);
    } else if (k === 'passing_score') {
      if (v === null || v === '') jsonVal = 'null';
      else {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, 'INVALID_SETTING', 'Nilai ambang 0-100.');
        jsonVal = JSON.stringify(n);
      }
    } else {
      if (typeof v !== 'boolean') throw new HttpError(400, 'INVALID_SETTING', `${k} harus boolean.`);
      jsonVal = JSON.stringify(v);
    }
    updates.push([k, jsonVal]);
  }
  if (!updates.length) throw new HttpError(400, 'EMPTY_UPDATE', 'Tidak ada pengaturan yang diubah.');
  await tx(env, async (run) => {
    for (const [k, jv] of updates) {
      await run(
        `INSERT INTO exam_settings (setting_key, setting_value, updated_by) VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [k, jv, c.auth.userId]
      );
    }
  });
  audit(env, ctx, {
    userId: c.auth.userId, action: 'SETTINGS_UPDATE', entityType: 'exam_settings',
    detail: Object.fromEntries(updates), ip: c.ip, userAgent: c.ua,
  });
  return json({ ok: true, data: { updated: updates.length } });
}

// =====================================================================
// AUDIT LOG
// =====================================================================

export async function listAuditLogs(request, env, ctx, c) {
  const url = c.url;
  const { page, per, offset } = pageParams(url, 30);
  const action = (url.searchParams.get('action') || '').trim();
  const search = (url.searchParams.get('search') || '').trim();
  const conds = ['1=1'];
  const params = [];
  if (action) { params.push(action + '%'); conds.push(`a.action LIKE $${params.length}`); }
  if (search) {
    params.push(`%${search.toLowerCase()}%`);
    const n = params.length;
    conds.push(`(lower(a.action) LIKE $${n} OR lower(COALESCE(u.username,'')) LIKE $${n} OR lower(a.detail::text) LIKE $${n})`);
  }
  const where = conds.join(' AND ');
  const rows = await q(
    env,
    `WITH base AS (
       SELECT a.id, a.action, a.entity_type, a.entity_id, a.detail, a.ip_address, a.created_at,
              u.username, u.full_name, p.participant_code
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN participants p ON p.id = a.participant_id
       WHERE ${where}
     )
     SELECT *, count(*) OVER () AS total FROM base ORDER BY created_at DESC LIMIT ${per} OFFSET ${offset}`,
    params
  );
  const items = rows.map((r) => ({ ...r, total: Number(r.total) }));
  const total = items.length ? items[0].total : 0;
  return json({ ok: true, data: { items, total, page, per_page: per, pages: Math.max(1, Math.ceil(total / per)) } });
}

// =====================================================================
// BACKUP DATA (JSON)
// =====================================================================

export async function backupData(request, env, ctx, c) {
  const tables = [
    'roles', 'formations', 'question_categories', 'questions', 'question_options',
    'exam_settings', 'exam_schedules', 'schedule_participants', 'question_packages',
    'package_questions', 'participant_exams', 'participant_exam_questions', 'participant_answers',
    'exam_results', 'participants', 'users', 'audit_logs',
  ];
  const dump = {};
  for (const t of tables) {
    const rows = await q(env, `SELECT * FROM ${t} LIMIT 100000`);
    dump[t] = rows;
  }
  audit(env, ctx, { userId: c.auth.userId, action: 'BACKUP_EXPORT', ip: c.ip, userAgent: c.ua });
  return new Response(JSON.stringify({ generated_at: new Date().toISOString(), tables: dump }, null, 1), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="backup-testcbt.json"',
    },
  });
}
