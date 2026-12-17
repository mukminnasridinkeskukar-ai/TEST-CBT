// =====================================================================
// TEST-CBT :: routes-participant.js — API sisi PESERTA
// ---------------------------------------------------------------------
// Prinsip keamanan: setiap endpoint memvalidasi sesi + kepemilikan data.
// Peserta tidak bisa menyentuh data peserta lain maupun kunci jawaban.
// =====================================================================
import { q, tx } from './db.js';
import { HttpError, json, readJson, rateLimit, clientIp, userAgent, labelABCDE, audit, nowISO } from './util.js';
import { requireRole } from './auth.js';
import {
  getSettings, getParticipantByUser, getScheduleForParticipant, getExamForParticipant,
  deriveExamStatus, effectiveFlags, startExam, examPayload, finalizeExam, autoFinalizeExpired, GRACE_MS,
} from './exam-engine.js';

const ctxOf = (c) => ({ userId: c.auth.userId, ip: c.ip, ua: c.ua });

// ---------------------------------------------------------------------
// GET /api/participant/me — dashboard peserta
// ---------------------------------------------------------------------
export async function participantMe(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  const settings = await getSettings(env);
  const participant = await getParticipantByUser(env, c.auth.userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan. Hubungi panitia.');

  const schedule = await getScheduleForParticipant(env, participant.id);
  let exam = null;
  if (schedule) exam = await getExamForParticipant(env, participant.id, schedule.id);

  let pkg = null;
  const pkgRows = await q(
    env,
    `SELECT status, general_count, specific_count, locked_at FROM question_packages
     WHERE participant_id = $1 AND deleted_at IS NULL`,
    [participant.id]
  );
  pkg = pkgRows[0] || null;

  const flags = schedule ? effectiveFlags(schedule, settings) : {
    is_random_questions: settings.default_is_random_questions,
    allow_back_navigation: settings.default_allow_back_navigation,
    allow_mark_review: settings.default_allow_mark_review,
    show_score_to_participant: settings.default_show_score_to_participant,
    show_passing_status: settings.default_show_passing_status,
  };

  const scheduleActive = !!schedule && schedule.status === 'AKTIF';
  const examStatus = deriveExamStatus(!!schedule, exam, pkg, scheduleActive);

  const now = Date.now();
  const inWindow = scheduleActive &&
    now >= new Date(schedule.start_at).getTime() && now < new Date(schedule.end_at).getTime();
  const canStart = scheduleActive && settings.exam_period_open && participant.status === 'AKTIF' &&
    (!exam || exam.status === 'TERJADWAL' || exam.status === 'BERLANGSUNG') &&
    pkg && pkg.status === 'TERKUNCI';

  return json({
    ok: true,
    data: {
      server_time: nowISO(),
      participant: {
        id: participant.id,
        participant_code: participant.participant_code,
        full_name: participant.full_name,
        nik: participant.nik,
        birth_place: participant.birth_place,
        birth_date: participant.birth_date,
        gender: participant.gender,
        profession: participant.profession,
        unit_name: participant.unit_name,
        phone: participant.phone,
        email: participant.email,
        photo_data: participant.photo_data,
        status: participant.status,
        formation: participant.formation_id ? {
          id: participant.formation_id,
          code: participant.formation_code,
          name: participant.formation_name,
          category: participant.formation_category,
        } : null,
      },
      schedule: schedule ? {
        id: schedule.id,
        title: schedule.title,
        description: schedule.description,
        exam_date: schedule.exam_date,
        start_at: schedule.start_at,
        end_at: schedule.end_at,
        duration_minutes: schedule.duration_minutes,
        status: schedule.status,
      } : null,
      exam: exam ? {
        id: exam.id,
        status: exam.status,
        started_at: exam.started_at,
        deadline_at: exam.deadline_at,
        finished_at: exam.finished_at,
      } : null,
      package: pkg ? { status: pkg.status, general_count: pkg.general_count, specific_count: pkg.specific_count } : null,
      flags,
      exam_status: examStatus,
      can_start: canStart && (inWindow || (exam && exam.status === 'BERLANGSUNG')),
      start_window: schedule ? { start_at: schedule.start_at, end_at: schedule.end_at } : null,
    },
  });
}

// ---------------------------------------------------------------------
// POST /api/participant/exam/start — mulai atau lanjutkan ujian
// ---------------------------------------------------------------------
export async function examStart(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  rateLimit(`start:${c.auth.userId}`, 12, 60 * 1000);
  const result = await startExam(env, ctx, { userId: c.auth.userId, ip: c.ip, ua: c.ua });
  result.server_time = nowISO();
  return json({ ok: true, data: result });
}

// ---------------------------------------------------------------------
// GET /api/participant/exam — lanjutkan ujian (mis. setelah refresh)
// ---------------------------------------------------------------------
export async function examGet(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  const participant = await getParticipantByUser(env, c.auth.userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan.');
  const rows = await q(
    env,
    `SELECT pe.* FROM participant_exams pe
     WHERE pe.participant_id = $1 AND pe.status = 'BERLANGSUNG'
     ORDER BY pe.created_at DESC LIMIT 1`,
    [participant.id]
  );
  let exam = rows[0];
  if (!exam) {
    // jika waktu habis namun belum difinalisasi, finalisasi dulu agar status akurat
    await autoFinalizeExpired(env, ctx, 5);
    const again = await q(
      env,
      `SELECT pe.* FROM participant_exams pe
       WHERE pe.participant_id = $1 AND pe.status IN ('SELESAI','WAKTU_HABIS')
       ORDER BY pe.created_at DESC LIMIT 1`,
      [participant.id]
    );
    if (again.length) {
      return json({ ok: true, data: { exam: { id: again[0].id, status: again[0].status, deadline_at: again[0].deadline_at }, finished: true } });
    }
    throw new HttpError(409, 'EXAM_NOT_ONGOING', 'Tidak ada ujian yang sedang berlangsung.');
  }
  if (new Date(exam.deadline_at).getTime() < Date.now() - GRACE_MS) {
    await finalizeExam(env, ctx, exam.id, 'WAKTU_HABIS', ctxOf(c));
    return json({ ok: true, data: { exam: { id: exam.id, status: 'WAKTU_HABIS', deadline_at: exam.deadline_at }, finished: true } });
  }

  const settings = await getSettings(env);
  const schedule = await getScheduleForParticipant(env, participant.id);
  const flags = schedule ? effectiveFlags(schedule, settings) : {};
  const payload = await examPayload(env, exam.id);
  return json({
    ok: true,
    data: {
      exam: { id: exam.id, status: exam.status, started_at: exam.started_at, deadline_at: exam.deadline_at },
      schedule: schedule ? {
        id: schedule.id, title: schedule.title, description: schedule.description,
        start_at: schedule.start_at, end_at: schedule.end_at, duration_minutes: schedule.duration_minutes,
      } : null,
      flags,
      server_time: nowISO(),
      ...payload,
    },
  });
}

// ---------------------------------------------------------------------
// PUT /api/participant/exam/answer — autosave jawaban / tanda / konfirmasi
// ---------------------------------------------------------------------
export async function examAnswer(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  const body = await readJson(request);
  const qid = String(body.exam_question_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(qid)) throw new HttpError(400, 'INVALID_QUESTION_ID', 'ID soal tidak valid.');
  let label = null;
  if (body.selected_label !== undefined && body.selected_label !== null && body.selected_label !== '') {
    label = labelABCDE(body.selected_label, 'Pilihan jawaban');
  }
  const isMarked = !!body.is_marked;
  const isConfirmed = !!body.is_confirmed;
  rateLimit(`answer:${c.auth.userId}`, 300, 60 * 1000);

  const own = await q(
    env,
    `SELECT pe.id, pe.status, pe.deadline_at, pe.participant_id
     FROM participant_exam_questions pq
     JOIN participant_exams pe ON pe.id = pq.participant_exam_id
     JOIN participants p ON p.id = pe.participant_id
     WHERE pq.id = $1 AND p.user_id = $2 AND p.deleted_at IS NULL`,
    [qid, c.auth.userId]
  );
  if (!own.length) throw new HttpError(403, 'FORBIDDEN', 'Anda tidak berwenang menyimpan jawaban pada soal ini.');
  const exam = own[0];

  if (exam.status !== 'BERLANGSUNG') {
    throw new HttpError(409, 'EXAM_ENDED', 'Ujian sudah selesai. Jawaban dikunci.');
  }
  if (new Date(exam.deadline_at).getTime() < Date.now() - GRACE_MS) {
    await finalizeExam(env, ctx, exam.id, 'WAKTU_HABIS', ctxOf(c));
    throw new HttpError(409, 'EXAM_ENDED', 'Waktu ujian telah habis. Jawaban terakhir yang terkirim tetap diproses.');
  }

  await q(
    env,
    `INSERT INTO participant_answers
       (participant_exam_id, exam_question_id, selected_label, is_marked, is_confirmed, answered_at)
     VALUES ($1,$2,$3,$4,$5, CASE WHEN $3::varchar IS NULL THEN NULL ELSE now() END)
     ON CONFLICT (participant_exam_id, exam_question_id) DO UPDATE SET
       selected_label = EXCLUDED.selected_label,
       is_marked = EXCLUDED.is_marked,
       is_confirmed = EXCLUDED.is_confirmed,
       answered_at = CASE WHEN EXCLUDED.selected_label IS NULL THEN participant_answers.answered_at ELSE now() END,
       updated_at = now()`,
    [exam.id, qid, label, isMarked, isConfirmed]
  );

  const stats = await q(
    env,
    `SELECT count(*) FILTER (WHERE selected_label IS NOT NULL) AS answered
     FROM participant_answers WHERE participant_exam_id = $1`,
    [exam.id]
  );

  audit(env, ctx, {
    userId: c.auth.userId, participantId: exam.participant_id,
    action: 'ANSWER_SAVE', entityType: 'participant_exam_question', entityId: qid,
    detail: { has_answer: !!label, marked: isMarked, confirmed: isConfirmed },
    ip: c.ip, userAgent: c.ua,
  });

  return json({
    ok: true,
    data: {
      server_time: nowISO(),
      deadline_at: exam.deadline_at,
      answered_count: Number(stats[0].answered),
    },
  });
}

// ---------------------------------------------------------------------
// POST /api/participant/exam/heartbeat — sinkronisasi waktu & koneksi
// ---------------------------------------------------------------------
export async function examHeartbeat(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  const participant = await getParticipantByUser(env, c.auth.userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan.');
  const rows = await q(
    env,
    `SELECT pe.* FROM participant_exams pe
     WHERE pe.participant_id = $1 AND pe.status = 'BERLANGSUNG'
     ORDER BY pe.created_at DESC LIMIT 1`,
    [participant.id]
  );
  let exam = rows[0];
  if (!exam || new Date(exam.deadline_at).getTime() < Date.now() - GRACE_MS) {
    // waktu habis → finalisasi otomatis (idempoten)
    if (exam) {
      await finalizeExam(env, ctx, exam.id, 'WAKTU_HABIS', ctxOf(c));
      return json({ ok: true, data: { server_time: nowISO(), status: 'WAKTU_HABIS', exam_id: exam.id } });
    }
    const fin = await q(
      env,
      `SELECT pe.status FROM participant_exams pe
       WHERE pe.participant_id = $1 AND pe.status IN ('SELESAI','WAKTU_HABIS')
       ORDER BY pe.created_at DESC LIMIT 1`,
      [participant.id]
    );
    return json({
      ok: true,
      data: { server_time: nowISO(), status: fin[0]?.status || 'TIDAK_ADA_UJIAN' },
    });
  }

  // catat aktivitas koneksi (deferred)
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(
      q(
        env,
        `UPDATE exam_sessions SET last_seen_at = now()
         WHERE participant_exam_id = $1 AND ended_at IS NULL`,
        [exam.id]
      ).catch(() => {})
    );
  }
  const stats = await q(
    env,
    `SELECT count(*) FILTER (WHERE selected_label IS NOT NULL) AS answered
     FROM participant_answers WHERE participant_exam_id = $1`,
    [exam.id]
  );
  return json({
    ok: true,
    data: {
      server_time: nowISO(),
      deadline_at: exam.deadline_at,
      status: 'BERLANGSUNG',
      answered_count: Number(stats[0].answered),
    },
  });
}

// ---------------------------------------------------------------------
// POST /api/participant/exam/finish — finalisasi oleh peserta
// ---------------------------------------------------------------------
export async function examFinish(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  rateLimit(`finish:${c.auth.userId}`, 10, 60 * 1000);
  const participant = await getParticipantByUser(env, c.auth.userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan.');
  const rows = await q(
    env,
    `SELECT pe.* FROM participant_exams pe
     WHERE pe.participant_id = $1 AND pe.status = 'BERLANGSUNG'
     ORDER BY pe.created_at DESC LIMIT 1`,
    [participant.id]
  );
  if (!rows.length) {
    // sudah selesai? kembalikan status agar UI konsisten
    const fin = await q(
      env,
      `SELECT pe.status FROM participant_exams pe
       WHERE pe.participant_id = $1 AND pe.status IN ('SELESAI','WAKTU_HABIS')
       ORDER BY pe.created_at DESC LIMIT 1`,
      [participant.id]
    );
    if (fin.length) return json({ ok: true, data: { status: fin[0].status, already: true } });
    throw new HttpError(409, 'EXAM_NOT_ONGOING', 'Tidak ada ujian yang sedang berlangsung.');
  }
  const exam = rows[0];
  const overdue = new Date(exam.deadline_at).getTime() < Date.now() - GRACE_MS;
  const reason = overdue ? 'WAKTU_HABIS' : 'PESERTA';
  const result = await finalizeExam(env, ctx, exam.id, reason, ctxOf(c));

  const settings = await getSettings(env);
  const schedule = await getScheduleForParticipant(env, participant.id);
  const flags = schedule ? effectiveFlags(schedule, settings) : {};

  const summary = {
    status: result.status,
    total_questions: result.summary?.total_questions ?? result.counts?.total ?? 0,
    answered: result.summary ? (result.summary.correct_count + result.summary.wrong_count) : (result.counts?.answered ?? 0),
    unanswered: result.summary?.unanswered_count ?? result.counts?.unanswered ?? 0,
    marked: result.summary?.marked_count ?? result.counts?.marked ?? 0,
    show_score: flags.show_score_to_participant,
  };
  return json({ ok: true, data: summary });
}

// ---------------------------------------------------------------------
// GET /api/participant/result — hasil (sesuai kebijakan Superadmin)
// ---------------------------------------------------------------------
export async function participantResult(request, env, ctx, c) {
  requireRole(c.auth, 'PESERTA');
  const settings = await getSettings(env);
  const participant = await getParticipantByUser(env, c.auth.userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan.');
  const rows = await q(
    env,
    `SELECT pe.id, pe.status, pe.started_at, pe.finished_at, s.id AS schedule_id, s.title AS schedule_title,
            s.show_score_to_participant, s.show_passing_status
     FROM participant_exams pe
     JOIN exam_schedules s ON s.id = pe.schedule_id
     WHERE pe.participant_id = $1 AND pe.status IN ('SELESAI','WAKTU_HABIS')
     ORDER BY pe.created_at DESC LIMIT 1`,
    [participant.id]
  );
  if (!rows.length) {
    throw new HttpError(404, 'RESULT_NOT_READY', 'Ujian belum selesai. Hasil akan tersedia setelah ujian berakhir.');
  }
  const r = rows[0];
  const settings2 = settings;
  const showScore = r.show_score_to_participant === null ? settings2.default_show_score_to_participant : r.show_score_to_participant;
  const showPassing = r.show_passing_status === null ? settings2.default_show_passing_status : r.show_passing_status;

  if (!showScore) {
    return json({
      ok: true,
      data: {
        status: r.status,
        schedule_title: r.schedule_title,
        finished_at: r.finished_at,
        score_visible: false,
        message: 'Ujian selesai. Hasil akan diumumkan oleh panitia sesuai ketentuan.',
      },
    });
  }

  const res = await q(env, `SELECT * FROM exam_results WHERE participant_exam_id = $1`, [r.id]);
  if (!res.length) throw new HttpError(404, 'RESULT_NOT_READY', 'Hasil belum diproses.');
  const e = res[0];
  let passing = null;
  if (showPassing && settings2.passing_score !== null) {
    passing = Number(e.final_score) >= settings2.passing_score ? 'LULUS' : 'TIDAK_LULUS';
  }
  return json({
    ok: true,
    data: {
      status: r.status,
      schedule_title: r.schedule_title,
      started_at: r.started_at,
      finished_at: r.finished_at,
      score_visible: true,
      total_questions: e.total_questions,
      correct_count: e.correct_count,
      wrong_count: e.wrong_count,
      unanswered_count: e.unanswered_count,
      score_general: e.score_general,
      score_specific: e.score_specific,
      final_score: e.final_score,
      passing,
    },
  });
}
