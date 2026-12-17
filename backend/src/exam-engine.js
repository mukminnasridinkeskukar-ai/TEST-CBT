// =====================================================================
// TEST-CBT :: exam-engine.js — Mesin pelaksanaan CBT
// ---------------------------------------------------------------------
// Semua keputusan waktu berbasis waktu server (now()) — peserta tidak
// dapat memengaruhi timer. Kunci jawaban hanya ada di snapshot server
// dan TIDAK PERNAH dikirim ke frontend peserta.
// =====================================================================
import { q, tx } from './db.js';
import { HttpError, audit } from './util.js';

const GRACE_MS = 30 * 1000; // toleransi 30 detik untuk simpan jawaban terakhir

export async function getSettings(env) {
  const rows = await q(env, `SELECT setting_key, setting_value FROM exam_settings`);
  const s = {};
  for (const r of rows) {
    let v = r.setting_value;
    if (typeof v === 'string') {
      try { v = JSON.parse(v); } catch { /* biarkan string */ }
    }
    s[r.setting_key] = v;
  }
  return {
    scoring_mode: s.scoring_mode === 'WEIGHTED' ? 'WEIGHTED' : 'SIMPLE',
    weight_general: Number(s.weight_general ?? 1) || 1,
    weight_specific: Number(s.weight_specific ?? 1) || 1,
    default_is_random_questions: s.default_is_random_questions !== false,
    default_allow_back_navigation: s.default_allow_back_navigation !== false,
    default_allow_mark_review: s.default_allow_mark_review !== false,
    default_show_score_to_participant: s.default_show_score_to_participant === true,
    default_show_passing_status: s.default_show_passing_status === true,
    passing_score: s.passing_score === undefined || s.passing_score === null ? null : Number(s.passing_score),
    exam_period_open: s.exam_period_open !== false,
  };
}

/** Gabungkan override jadwal dengan pengaturan global. */
export function effectiveFlags(schedule, settings) {
  return {
    is_random_questions: schedule.is_random_questions === null ? settings.default_is_random_questions : schedule.is_random_questions,
    allow_back_navigation: schedule.allow_back_navigation === null ? settings.default_allow_back_navigation : schedule.allow_back_navigation,
    allow_mark_review: schedule.allow_mark_review === null ? settings.default_allow_mark_review : schedule.allow_mark_review,
    show_score_to_participant: schedule.show_score_to_participant === null ? settings.default_show_score_to_participant : schedule.show_score_to_participant,
    show_passing_status: schedule.show_passing_status === null ? settings.default_show_passing_status : schedule.show_passing_status,
  };
}

export async function getParticipantByUser(env, userId) {
  const rows = await q(
    env,
    `SELECT p.*, f.code AS formation_code, f.name AS formation_name, f.category AS formation_category
     FROM participants p
     JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL
     LEFT JOIN formations f ON f.id = p.formation_id
     WHERE p.user_id = $1 AND p.deleted_at IS NULL`,
    [userId]
  );
  return rows[0] || null;
}

/** Jadwal aktif peserta (status AKTIF); fallback jadwal non-dibatalkan terbaru. */
export async function getScheduleForParticipant(env, participantId) {
  let rows = await q(
    env,
    `SELECT s.* FROM schedule_participants sp
     JOIN exam_schedules s ON s.id = sp.schedule_id AND s.deleted_at IS NULL
     WHERE sp.participant_id = $1 AND s.status = 'AKTIF'
     ORDER BY s.start_at DESC LIMIT 1`,
    [participantId]
  );
  if (!rows.length) {
    rows = await q(
      env,
      `SELECT s.* FROM schedule_participants sp
       JOIN exam_schedules s ON s.id = sp.schedule_id AND s.deleted_at IS NULL
       WHERE sp.participant_id = $1 AND s.status <> 'DIBATALKAN'
       ORDER BY s.start_at DESC LIMIT 1`,
      [participantId]
    );
  }
  return rows[0] || null;
}

export async function getExamForParticipant(env, participantId, scheduleId) {
  const rows = await q(
    env,
    `SELECT pe.* FROM participant_exams pe
     WHERE pe.participant_id = $1 AND pe.schedule_id = $2 AND pe.status <> 'DIBATALKAN'`,
    [participantId, scheduleId]
  );
  return rows[0] || null;
}

/** Status tampilan peserta sesuai spesifikasi. */
export function deriveExamStatus(hasSchedule, exam, pkg, scheduleActive) {
  if (!hasSchedule) return 'BELUM_DIJADWALKAN';
  if (exam) {
    if (exam.status === 'BERLANGSUNG') return 'SEDANG_BERLANGSUNG';
    if (exam.status === 'SELESAI') return 'SELESAI';
    if (exam.status === 'WAKTU_HABIS') return 'WAKTU_HABIS';
  }
  if (scheduleActive && pkg && pkg.status === 'TERKUNCI') return 'SIAP_MENGIKUTI';
  return 'TERJADWAL';
}

/** Payload soal ujian untuk peserta — TANPA kunci jawaban. */
export async function examPayload(env, examId) {
  const rows = await q(
    env,
    `SELECT pq.id, pq.no, pq.question_type, pq.question_text, pq.question_image, pq.options, pq.difficulty,
            a.selected_label, a.is_marked, a.is_confirmed
     FROM participant_exam_questions pq
     LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
     WHERE pq.participant_exam_id = $1
     ORDER BY pq.no`,
    [examId]
  );
  const stats = await q(
    env,
    `SELECT
       count(*) FILTER (WHERE a.selected_label IS NOT NULL) AS answered,
       count(*) FILTER (WHERE a.is_marked) AS marked,
       count(*) AS total
     FROM participant_exam_questions pq
     LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
     WHERE pq.participant_exam_id = $1`,
    [examId]
  );
  return {
    questions: rows.map((r) => ({
      id: r.id,
      no: r.no,
      type: r.question_type,
      text: r.question_text,
      image: r.question_image,
      options: typeof r.options === 'string' ? JSON.parse(r.options) : r.options || [],
      difficulty: r.difficulty,
      selected_label: r.selected_label || null,
      is_marked: !!r.is_marked,
      is_confirmed: !!r.is_confirmed,
    })),
    answered_count: Number(stats[0]?.answered || 0),
    marked_count: Number(stats[0]?.marked || 0),
    total_questions: Number(stats[0]?.total || 0),
  };
}

/** Buat snapshot untuk SEMUA peserta terjadwal berpaket terkunci pada satu jadwal. */
export async function snapshotScheduleQuestions(run, scheduleId, flags) {
  const orderExpr = flags.is_random_questions ? 'ORDER BY random()' : 'ORDER BY pkq.sort_order';
  const optOrderExpr = flags.is_random_questions ? 'random()' : 'o.sort_order';
  await run(
    `INSERT INTO participant_exam_questions
       (participant_exam_id, question_id, no, question_type, question_text, question_image, options, correct_label, difficulty)
     SELECT pe.id, q.id,
            row_number() OVER (PARTITION BY pe.id ${orderExpr})::int,
            q.type, q.question_text, q.question_image,
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', o.label, 'text', o.option_text, 'image', o.option_image)
                      ORDER BY ${optOrderExpr}), '[]'::jsonb)
             FROM question_options o WHERE o.question_id = q.id),
            q.correct_label, q.difficulty
     FROM participant_exams pe
     JOIN question_packages pkg ON pkg.participant_id = pe.participant_id
          AND pkg.status = 'TERKUNCI' AND pkg.deleted_at IS NULL
     JOIN package_questions pkq ON pkq.package_id = pkg.id
     JOIN questions q ON q.id = pkq.question_id AND q.deleted_at IS NULL AND q.is_active = true
     WHERE pe.schedule_id = $1 AND pe.status = 'TERJADWAL'`,
    [scheduleId]
  );
}

/**
 * Buat snapshot soal permanen untuk satu peserta ujian (120 soal).
 * Urutan soal & opsi dikunci sekali; perubahan bank soal setelahnya
 * tidak berpengaruh. Idempoten per ujian (idempotenasi: pemanggil
 * wajib memastikan snapshot lama dihapus bila akan regenerasi).
 */
export async function generateSnapshotForExam(env, exam, pkgId, flags) {
  const orderExpr = flags.is_random_questions ? 'ORDER BY random()' : 'ORDER BY pkq.sort_order';
  const optOrderExpr = flags.is_random_questions ? 'random()' : 'o.sort_order';
  return tx(env, async (run) => {
    await run(
      `INSERT INTO participant_exam_questions
         (participant_exam_id, question_id, no, question_type, question_text, question_image, options, correct_label, difficulty)
       SELECT $1, q.id,
              row_number() OVER (${orderExpr})::int,
              q.type, q.question_text, q.question_image,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', o.label, 'text', o.option_text, 'image', o.option_image)
                        ORDER BY ${optOrderExpr}), '[]'::jsonb)
               FROM question_options o WHERE o.question_id = q.id),
              q.correct_label, q.difficulty
       FROM question_packages pkg
       JOIN package_questions pkq ON pkq.package_id = pkg.id
       JOIN questions q ON q.id = pkq.question_id AND q.deleted_at IS NULL AND q.is_active = true
       WHERE pkg.participant_id = $2 AND pkg.id = $3 AND pkg.status = 'TERKUNCI' AND pkg.deleted_at IS NULL`,
      [exam.id, exam.participant_id, pkgId]
    );
    const snapCount = await run(`SELECT count(*) AS n FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
    if (Number(snapCount[0].n) !== 120) {
      throw new HttpError(409, 'PACKAGE_INVALID',
        `Paket soal tidak valid (jumlah ${snapCount[0].n}/120). Hubungi panitia untuk memperbaiki paket soal.`);
    }
    return true;
  });
}

/**
 * Mulai / lanjutkan ujian. Snapshot dibuat saat paket dikunci (sebelum
 * ujian); jika peserta belum terjadwal saat itu, dibuat saat start.
 */
export async function startExam(env, ctx, { userId, ip, ua }) {
  const settings = await getSettings(env);
  if (!settings.exam_period_open) {
    throw new HttpError(409, 'PERIOD_CLOSED', 'Periode ujian sedang ditutup oleh panitia.');
  }
  const participant = await getParticipantByUser(env, userId);
  if (!participant) throw new HttpError(403, 'PROFILE_MISSING', 'Profil peserta tidak ditemukan.');
  if (participant.status !== 'AKTIF') throw new HttpError(403, 'ACCOUNT_INACTIVE', 'Akun peserta tidak aktif.');

  const schedule = await getScheduleForParticipant(env, participant.id);
  if (!schedule || schedule.status !== 'AKTIF') {
    throw new HttpError(409, 'SCHEDULE_NOT_FOUND', 'Anda belum dijadwalkan pada sesi ujian yang aktif.');
  }

  const now = Date.now();
  const startAt = new Date(schedule.start_at).getTime();
  const endAt = new Date(schedule.end_at).getTime();
  if (now < startAt) {
    throw new HttpError(409, 'NOT_STARTED_YET', 'Ujian belum dimulai. Tunggu hingga jadwal pelaksanaan.', { start_at: schedule.start_at });
  }
  if (now >= endAt) {
    throw new HttpError(409, 'WINDOW_ENDED', 'Periode pelaksanaan ujian telah berakhir.');
  }

  const pkgRows = await q(
    env,
    `SELECT * FROM question_packages WHERE participant_id = $1 AND status = 'TERKUNCI' AND deleted_at IS NULL`,
    [participant.id]
  );
  if (!pkgRows.length) {
    throw new HttpError(409, 'PACKAGE_NOT_LOCKED', 'Paket soal Anda belum ditetapkan/dikunci oleh panitia. Hubungi operator CBT.');
  }
  const pkg = pkgRows[0];

  const flags = effectiveFlags(schedule, settings);
  const outcome = await tx(env, async (run) => {
    const examRows = await run(
      `SELECT * FROM participant_exams WHERE participant_id = $1 AND schedule_id = $2 FOR UPDATE`,
      [participant.id, schedule.id]
    );
    let exam = examRows[0];
    if (!exam) {
      const created = await run(
        `INSERT INTO participant_exams (participant_id, schedule_id, status) VALUES ($1,$2,'TERJADWAL') RETURNING *`,
        [participant.id, schedule.id]
      );
      exam = created[0];
    }
    if (exam.status === 'SELESAI' || exam.status === 'WAKTU_HABIS') {
      throw new HttpError(409, 'ALREADY_FINISHED', 'Ujian Anda sudah selesai dan tidak dapat diulang.');
    }

    let resumed = exam.status === 'BERLANGSUNG';
    if (!resumed) {
      const deadline = Math.min(now + schedule.duration_minutes * 60000, endAt);
      // Snapshot permanen — dibuat saat paket dikunci; jika belum ada
      // (peserta terjadwal setelah lock), buat sekarang.
      const snapCount = await run(`SELECT count(*) AS n FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
      if (Number(snapCount[0].n) === 0) {
        await run(`DELETE FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
        const orderExpr = flags.is_random_questions ? 'ORDER BY random()' : 'ORDER BY pkq.sort_order';
        const optOrderExpr = flags.is_random_questions ? 'random()' : 'o.sort_order';
        await run(
          `INSERT INTO participant_exam_questions
             (participant_exam_id, question_id, no, question_type, question_text, question_image, options, correct_label, difficulty)
           SELECT $1, q.id,
                  row_number() OVER (${orderExpr})::int,
                  q.type, q.question_text, q.question_image,
                  (SELECT COALESCE(jsonb_agg(jsonb_build_object('label', o.label, 'text', o.option_text, 'image', o.option_image)
                            ORDER BY ${optOrderExpr}), '[]'::jsonb)
                   FROM question_options o WHERE o.question_id = q.id),
                  q.correct_label, q.difficulty
           FROM question_packages pkg
           JOIN package_questions pkq ON pkq.package_id = pkg.id
           JOIN questions q ON q.id = pkq.question_id AND q.deleted_at IS NULL AND q.is_active = true
           WHERE pkg.participant_id = $2 AND pkg.id = $3 AND pkg.status = 'TERKUNCI' AND pkg.deleted_at IS NULL`,
          [exam.id, participant.id, pkg.id]
        );
        const cnt = await run(`SELECT count(*) AS n FROM participant_exam_questions WHERE participant_exam_id = $1`, [exam.id]);
        if (Number(cnt[0].n) !== 120) {
          throw new HttpError(409, 'PACKAGE_INVALID',
            `Paket soal tidak valid (jumlah ${cnt[0].n}/120). Hubungi panitia untuk memperbaiki paket soal.`);
        }
      }
      const upd = await run(
        `UPDATE participant_exams SET status='BERLANGSUNG', started_at=now(), deadline_at=$2, package_id=$3, updated_at=now()
         WHERE id=$1 AND status='TERJADWAL' RETURNING *`,
        [exam.id, new Date(deadline).toISOString(), pkg.id]
      );
      exam = upd[0] || exam;
      await run(
        `INSERT INTO exam_sessions (participant_exam_id, ip_address, user_agent) VALUES ($1,$2,$3)`,
        [exam.id, ip, ua]
      );
      resumed = false;
    }

    const payload = await examPayloadTx(run, exam.id);
    return { exam, payload, resumed };
  });

  audit(env, ctx, {
    userId,
    participantId: participant.id,
    action: outcome.resumed ? 'EXAM_RESUME' : 'EXAM_START',
    entityType: 'participant_exam',
    entityId: outcome.exam.id,
    detail: { schedule_id: schedule.id, deadline_at: outcome.exam.deadline_at },
    ip, userAgent: ua,
  });

  return {
    exam: {
      id: outcome.exam.id,
      status: outcome.exam.status,
      started_at: outcome.exam.started_at,
      deadline_at: outcome.exam.deadline_at,
    },
    schedule: {
      id: schedule.id, title: schedule.title, description: schedule.description,
      start_at: schedule.start_at, end_at: schedule.end_at, duration_minutes: schedule.duration_minutes,
    },
    flags,
    ...outcome.payload,
  };
}

/** Sama seperti examPayload tetapi memakai koneksi transaksi. */
async function examPayloadTx(run, examId) {
  const rows = await run(
    `SELECT pq.id, pq.no, pq.question_type, pq.question_text, pq.question_image, pq.options, pq.difficulty,
            a.selected_label, a.is_marked, a.is_confirmed
     FROM participant_exam_questions pq
     LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
     WHERE pq.participant_exam_id = $1
     ORDER BY pq.no`,
    [examId]
  );
  const stats = await run(
    `SELECT count(*) FILTER (WHERE a.selected_label IS NOT NULL) AS answered,
            count(*) FILTER (WHERE a.is_marked) AS marked, count(*) AS total
     FROM participant_exam_questions pq
     LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
     WHERE pq.participant_exam_id = $1`,
    [examId]
  );
  return {
    questions: rows.map((r) => ({
      id: r.id, no: r.no, type: r.question_type, text: r.question_text, image: r.question_image,
      options: typeof r.options === 'string' ? JSON.parse(r.options) : r.options || [],
      difficulty: r.difficulty, selected_label: r.selected_label || null,
      is_marked: !!r.is_marked, is_confirmed: !!r.is_confirmed,
    })),
    answered_count: Number(stats[0]?.answered || 0),
    marked_count: Number(stats[0]?.marked || 0),
    total_questions: Number(stats[0]?.total || 0),
  };
}

/**
 * Finalisasi + penilaian otomatis (atomik). Idempoten: jika sudah selesai,
 * mengembalikan ringkasan yang ada. Skor:
 *   Nilai akhir = (benar_umum*wU + benar_khusus*wK) / (20*wU + 100*wK) × 100
 * Dengan bobot sama (wU=wK) = (jumlah benar / 120) × 100.
 */
export async function finalizeExam(env, ctx, examId, reason, actor = {}) {
  const settings = await getSettings(env);
  const wU = Math.max(0.0001, settings.weight_general);
  const wK = Math.max(0.0001, settings.weight_specific);

  const result = await tx(env, async (run) => {
    const exams = await run(
      `SELECT pe.*, s.title AS schedule_title
       FROM participant_exams pe JOIN exam_schedules s ON s.id = pe.schedule_id
       WHERE pe.id = $1 FOR UPDATE`,
      [examId]
    );
    const exam = exams[0];
    if (!exam) throw new HttpError(404, 'EXAM_NOT_FOUND', 'Data ujian tidak ditemukan.');
    if (exam.status === 'SELESAI' || exam.status === 'WAKTU_HABIS') {
      const existing = await run(`SELECT * FROM exam_results WHERE participant_exam_id = $1`, [examId]);
      return {
        already: true,
        status: exam.status,
        summary: existing[0] || null,
      };
    }
    if (exam.status !== 'BERLANGSUNG') {
      throw new HttpError(409, 'EXAM_NOT_ONGOING', 'Ujian tidak sedang berlangsung.');
    }

    const rows = await run(
      `SELECT pq.question_type, pq.correct_label, a.selected_label, a.is_marked
       FROM participant_exam_questions pq
       LEFT JOIN participant_answers a ON a.exam_question_id = pq.id
       WHERE pq.participant_exam_id = $1`,
      [examId]
    );
    const total = rows.length;
    let g = 0, s = 0, correct = 0, wrong = 0, unanswered = 0, marked = 0;
    for (const r of rows) {
      if (r.is_marked) marked++;
      if (!r.selected_label) { unanswered++; continue; }
      if (r.selected_label === r.correct_label) {
        correct++;
        if (r.question_type === 'UMUM') g++; else s++;
      } else {
        wrong++;
      }
    }
    const finalScore = total === 0 ? 0 : ((g * wU + s * wK) / (total === 120 ? 20 * wU + 100 * wK : total)) * 100;
    const r2 = (x) => Math.round(x * 100) / 100;
    const finalScoreRounded = r2(finalScore);

    const resRow = await run(
      `INSERT INTO exam_results
         (participant_exam_id, total_questions, correct_count, wrong_count, unanswered_count, marked_count,
          correct_general, correct_specific, score_general, score_specific, final_score, scoring_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (participant_exam_id) DO UPDATE SET
         total_questions=EXCLUDED.total_questions, correct_count=EXCLUDED.correct_count,
         wrong_count=EXCLUDED.wrong_count, unanswered_count=EXCLUDED.unanswered_count,
         marked_count=EXCLUDED.marked_count, correct_general=EXCLUDED.correct_general,
         correct_specific=EXCLUDED.correct_specific, score_general=EXCLUDED.score_general,
         score_specific=EXCLUDED.score_specific, final_score=EXCLUDED.final_score,
         scoring_mode=EXCLUDED.scoring_mode, updated_at=now()
       RETURNING *`,
      [examId, total, correct, wrong, unanswered, marked, g, s,
       r2((g / 20) * 100), r2((s / 100) * 100), finalScoreRounded, settings.scoring_mode]
    );

    const newStatus = reason === 'WAKTU_HABIS' ? 'WAKTU_HABIS' : 'SELESAI';
    await run(
      `UPDATE participant_exams SET status=$2, finished_at=now(), finalize_reason=$3, updated_at=now() WHERE id=$1`,
      [examId, newStatus, reason]
    );
    await run(
      `UPDATE exam_sessions SET ended_at=now(), ended_reason=$2 WHERE participant_exam_id=$1 AND ended_at IS NULL`,
      [examId, reason]
    );

    return {
      already: false,
      status: newStatus,
      summary: resRow[0],
      counts: { total, answered: correct + wrong, unanswered, marked, correct, wrong, general_correct: g, specific_correct: s },
    };
  });

  audit(env, ctx, {
    userId: actor.userId || null,
    participantId: actor.participantId || null,
    action: reason === 'WAKTU_HABIS' ? 'EXAM_AUTO_FINALIZE' : 'EXAM_FINISH',
    entityType: 'participant_exam',
    entityId: examId,
    detail: { reason, final_score: result.summary?.final_score ?? null },
    ip: actor.ip, userAgent: actor.ua,
  });

  return result;
}

/** Finalisasi otomatis seluruh ujian yang waktunya habis (cron & lazy). */
export async function autoFinalizeExpired(env, ctx, limit = 25) {
  const rows = await q(
    env,
    `SELECT id FROM participant_exams
     WHERE status = 'BERLANGSUNG' AND deadline_at < now() - interval '30 seconds'
     ORDER BY deadline_at LIMIT $1`,
    [limit]
  );
  const done = [];
  for (const r of rows) {
    try {
      const res = await finalizeExam(env, ctx, r.id, 'WAKTU_HABIS');
      done.push({ id: r.id, final_score: res.summary?.final_score ?? null });
    } catch { /* coba di siklus berikutnya */ }
  }
  return done;
}

export { GRACE_MS };
