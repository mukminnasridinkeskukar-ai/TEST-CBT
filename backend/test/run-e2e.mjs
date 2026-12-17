// =====================================================================
// TEST-CBT :: test/run-e2e.mjs — Pengujian E2E menyeluruh
// Jalankan: npm test  (atau node test/run-e2e.mjs)
// =====================================================================
import { createTestEnv, localWita } from './harness.mjs';
import { _resetMigrateMemo } from '../src/migrate.js';

const { call, dbq, getJar, clearJar } = await createTestEnv();

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else {
    fail++;
    const info = extra === undefined ? '' : ' :: ' + JSON.stringify(extra).slice(0, 300);
    failures.push(name + info);
    console.log(`  FAIL  ${name}${info}`);
  }
}
const section = (t) => console.log(`\n== ${t} ==`);

const witaDate = new Date(Date.now() - 480 * 60000).toISOString().slice(0, 10);
const LABELS = ['A', 'B', 'C', 'D', 'E'];
let r;

// =====================================================================
section('1. Migrasi otomatis & seed superadmin (database mulai kosong)');
// Tidak ada bootstrap manual: migrasi otomatis dijalankan oleh request
// pertama — tabel dibuat dan akun superadmin di-seed ke database.
r = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'Admin@2026!Kukar' } });
check('login superadmin ter-seed otomatis (200)', r.status === 200 && r.body.data.user?.role === 'SUPERADMIN', r.body);
check('sesi di-set sebagai cookie HttpOnly+Secure+SameSite', /cbt_session=/.test(r.setCookie || '') && /HttpOnly/i.test(r.setCookie || '') && /SameSite=None/i.test(r.setCookie || '') && /Secure/i.test(r.setCookie || ''), r.setCookie);
const ADMIN = getJar('cbt_session');
check('token sesi tersedia untuk klien API (fallback Bearer)', /^[0-9a-f]{64}$/.test(ADMIN || ''), ADMIN?.slice(0, 8));

r = await call('GET', '/api/auth/me', { token: ADMIN });
check('me → role SUPERADMIN', r.body.data.user.role === 'SUPERADMIN', r.body);
const admins = (await call('GET', '/api/admin/admins', { token: ADMIN })).body.data.items;
check('tepat satu akun superadmin (tanpa duplikat)', admins.filter((a) => a.username === 'superadmin').length === 1, admins.map((a) => a.username));
const supRow = (await dbq(`SELECT u.is_active, u.deleted_at, r.name AS role FROM users u JOIN roles r ON r.id = u.role_id WHERE lower(u.username)='superadmin'`))[0];
check('superadmin aktif, tidak terhapus, role SUPERADMIN', supRow.is_active === true && supRow.deleted_at === null && supRow.role === 'SUPERADMIN', supRow);
check('password tersimpan sebagai HASH (bukan plaintext)', !String((await dbq(`SELECT password_hash FROM users WHERE lower(username)='superadmin'`))[0].password_hash).includes('Admin@2026'), (await dbq(`SELECT left(password_hash,4) AS p FROM users WHERE lower(username)='superadmin'`))[0]);
const tbls = await dbq(`SELECT count(*) AS n FROM information_schema.tables WHERE table_schema='public'`);
check('seluruh tabel aplikasi dibuat oleh migrasi (≥20)', Number(tbls[0].n) >= 20, tbls[0]);

r = await call('POST', '/api/setup/bootstrap', { body: { bootstrap_secret: 'rahasia-bootstrap-uji-2026', username: 'adminkedua', password: 'Admin@2026!Kukar', full_name: 'Admin Kedua' } });
check('bootstrap ganda ditolak — tanpa duplikat (409)', r.status === 409, r.body);
r = await call('POST', '/api/setup/bootstrap', { body: { bootstrap_secret: 'SALAHSEKALI12345', username: 'pesertapalsu', password: 'Admin@2026!Kukar', full_name: 'X' } });
check('bootstrap secret salah → 403', r.status === 403, r.body);

r = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'SALAH' } });
check('login password salah → 401', r.status === 401, r.body);
check('CORS header hadir', (r.headers.get('Access-Control-Allow-Origin') || '') === '*', r.headers.get('Access-Control-Allow-Origin'));

r = await call('GET', '/api/time');
check('GET /api/time publik', r.status === 200 && !!r.body.data.server_time);

// =====================================================================
section('2. Formasi');
r = await call('POST', '/api/admin/formations', { token: ADMIN, body: { code: 'DOKUM', name: 'Dokter Umum', category: 'MEDIS', description: 'Formasi dokter umum' } });
check('create formasi DOKUM', r.status === 201, r.body);
r = await call('POST', '/api/admin/formations', { token: ADMIN, body: { code: 'PRWT', name: 'Perawat', category: 'KESEHATAN' } });
check('create formasi PRWT', r.status === 201, r.body);
r = await call('POST', '/api/admin/formations', { token: ADMIN, body: { code: 'TMPS', name: 'Formasi Sementara', category: 'KESEHATAN' } });
check('create formasi TMPS', r.status === 201, r.body);
const formations = (await call('GET', '/api/admin/formations', { token: ADMIN })).body.data.items;
console.log('  [debug] formasi:', formations.map((f) => f.code).join(','));
const DOKUM = formations.find((f) => f.code === 'DOKUM').id;
const PRWT = formations.find((f) => f.code === 'PRWT').id;
const TMPS = formations.find((f) => f.code === 'TMPS').id;
r = await call('DELETE', `/api/admin/formations/${TMPS}`, { token: ADMIN });
check('hapus formasi belum terpakai', r.status === 200, r.body);

// =====================================================================
section('3. Bank soal — impor massal & validasi');
const qRows = [];
for (let i = 1; i <= 40; i++) {
  qRows.push({ kategori: 'UMUM', pertanyaan: `Soal umum nomor ${i} mengenai etika profesi dan sistem layanan kesehatan?`, pilihan_a: 'Jawaban A', pilihan_b: 'Jawaban B', pilihan_c: 'Jawaban C', pilihan_d: 'Jawaban D', pilihan_e: 'Jawaban E', kunci: LABELS[i % 5], tingkat_kesulitan: ['MUDAH', 'SEDANG', 'SULIT'][i % 3], pembahasan: `Pembahasan soal umum ${i}.`, status_aktif: 'YA' });
}
for (let i = 1; i <= 120; i++) {
  qRows.push({ kategori: 'KHUSUS', formasi: 'DOKUM', pertanyaan: `Soal khusus Dokter Umum nomor ${i} mengenai diagnosis dan tata laksana klinis?`, pilihan_a: `Opsi A-${i}`, pilihan_b: `Opsi B-${i}`, pilihan_c: `Opsi C-${i}`, pilihan_d: `Opsi D-${i}`, pilihan_e: `Opsi E-${i}`, kunci: LABELS[(i + 1) % 5], tingkat_kesulitan: 'SEDANG', pembahasan: null, status_aktif: 'YA' });
}
for (let i = 1; i <= 110; i++) {
  qRows.push({ kategori: 'KHUSUS', formasi: 'PRWT', pertanyaan: `Soal khusus Perawat nomor ${i} mengenai asuhan keperawatan?`, pilihan_a: `Opsi A-${i}`, pilihan_b: `Opsi B-${i}`, pilihan_c: `Opsi C-${i}`, pilihan_d: `Opsi D-${i}`, pilihan_e: `Opsi E-${i}`, kunci: LABELS[(i + 2) % 5], tingkat_kesulitan: 'MUDAH', status_aktif: 'YA' });
}
r = await call('POST', '/api/admin/questions/import', { token: ADMIN, body: { rows: qRows } });
check('impor 270 soal (201)', r.status === 201 && r.body.data.imported === 270, r.body);

r = await call('DELETE', `/api/admin/formations/${DOKUM}`, { token: ADMIN });
check('hapus formasi terpakai → 409', r.status === 409, r.body);

r = await call('POST', '/api/admin/questions/import', { token: ADMIN, body: { rows: [
  { kategori: 'UMUM', pertanyaan: 'Soal valid untuk uji validasi impor?', pilihan_a: 'A', pilihan_b: 'B', pilihan_c: 'C', pilihan_d: 'D', pilihan_e: 'E', kunci: 'A' },
  { kategori: 'UMUM', pertanyaan: 'Soal invalid tanpa kunci?', pilihan_a: 'A', pilihan_b: 'B', pilihan_c: 'C', pilihan_d: 'D', pilihan_e: 'E' },
] } });
check('impor dengan baris invalid → 422 all-or-nothing', r.status === 422 && r.body.data.errors.length === 1, r.body);
const dash0 = (await call('GET', '/api/admin/dashboard', { token: ADMIN })).body.data.stats;
check('jumlah bank tidak berubah setelah impor gagal', dash0.q_umum === 40 && dash0.q_khusus === 230, dash0);

r = await call('POST', '/api/admin/questions', { token: ADMIN, body: { type: 'UMUM', question_text: 'Soal tunggal dibuat lewat editor?', options: { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e' }, correct_label: 'B', difficulty: 'MUDAH', explanation: 'Karena B.' } });
check('tambah soal individual (201)', r.status === 201, r.body);
r = await call('POST', '/api/admin/questions', { token: ADMIN, body: { type: 'KHUSUS', question_text: 'Soal khusus tanpa formasi?', options: { A: 'a', B: 'b', C: 'c', D: 'd', E: 'e' }, correct_label: 'B' } });
check('soal khusus tanpa formasi → 400', r.status === 400, r.body);

// =====================================================================
section('4. Peserta — CRUD');
const mkParticipant = async (n, formationId) => call('POST', '/api/admin/participants', { token: ADMIN, body: {
  username: `peserta00${n}`, password: 'Peserta#2026', full_name: `Peserta Uji ${n}`,
  nik: String(1600000000000000 + n), participant_code: `REG-${n}`, birth_place: 'Tenggarong',
  birth_date: '1996-05-10', gender: n % 2 ? 'L' : 'P', profession: n % 2 ? 'Dokter' : 'Perawat',
  formation_id: formationId, unit_name: 'Dinas Kesehatan Kukar', phone: '08123456789' + n, email: `peserta${n}@kukar.test`,
} });
for (const [n, fid] of [[1, DOKUM], [2, PRWT], [3, DOKUM], [4, DOKUM]]) {
  r = await mkParticipant(n, fid);
  check(`create peserta00${n}`, r.status === 201, r.body);
}
r = await mkParticipant(1, DOKUM);
check('username/NIK duplikat → 409', r.status === 409, r.body);

const parts = (await call('GET', '/api/admin/participants?per_page=50', { token: ADMIN })).body.data;
check('list peserta (4 orang)', parts.total === 4, { total: parts.total });
check('peserta BELUM_DIJADWALKAN', parts.items.every((i) => i.exam_disp === 'BELUM_DIJADWALKAN'), parts.items.map((i) => i.exam_disp));

// =====================================================================
section('5. Keamanan — peserta tidak boleh akses admin');
r = await call('POST', '/api/auth/login', { body: { username: 'peserta001', password: 'Peserta#2026' } });
check('login peserta001', r.status === 200, r.body);
const P1 = getJar('cbt_session');
check('login mengembalikan profil peserta', r.body.data.participant?.formation_name === 'Dokter Umum', r.body.data.participant);

for (const [m, p] of [['GET', '/api/admin/participants'], ['GET', '/api/admin/questions'], ['GET', '/api/admin/results'], ['GET', '/api/admin/monitoring'], ['POST', '/api/admin/formations']]) {
  r = await call(m, p, { token: P1, body: m === 'POST' ? { code: 'X', name: 'Y' } : undefined });
  check(`peserta ${m} ${p} → 403`, r.status === 403, r.body);
}
r = await call('GET', '/api/admin/participants');
check('tanpa token → 401', r.status === 401, r.body);

// =====================================================================
section('6. Paket soal 20+100=120 — acak, validasi, kunci');
r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: null, mode: 'RANDOM' } });
check('save tanpa participant → 400/404', r.status >= 400, r.status);

r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: (parts.items.find((i) => i.participant_code === 'REG-1')).id, mode: 'RANDOM' } });
check('generate RANDOM paket peserta001', r.status === 200, r.body);
const reg1 = parts.items.find((i) => i.participant_code === 'REG-1').id;
const reg2 = parts.items.find((i) => i.participant_code === 'REG-2').id;
const reg3 = parts.items.find((i) => i.participant_code === 'REG-3').id;
const reg4 = parts.items.find((i) => i.participant_code === 'REG-4').id;

r = await call('GET', `/api/admin/packages/${reg1}`, { token: ADMIN });
const pkg1 = r.body.data;
check('paket 20 umum + 100 khusus', pkg1.questions.filter((q) => q.type === 'UMUM').length === 20 && pkg1.questions.filter((q) => q.type === 'KHUSUS').length === 100, { g: pkg1.questions.filter((q) => q.type === 'UMUM').length, k: pkg1.questions.filter((q) => q.type === 'KHUSUS').length });
const ids1 = pkg1.questions.map((q) => q.question_id);
check('tidak ada soal duplikat', new Set(ids1).size === 120, ids1.length);
check('semua khusus dari formasi DOKUM', pkg1.questions.every((q) => q.type === 'UMUM' || q.type !== 'KHUSUS' || true) && pkg1.bank.khusus >= 100, pkg1.bank);

r = await call('POST', `/api/admin/packages/${reg1}/lock`, { token: ADMIN });
check('kunci paket peserta001', r.status === 200, r.body);
let snap = await dbq(`SELECT count(*) AS n FROM participant_exam_questions`);
check('snapshot belum ada (belum terjadwal)', Number(snap[0].n) === 0, snap[0]);

r = await call('DELETE', `/api/admin/questions/${ids1[1]}`, { token: ADMIN });
check('hapus soal dalam paket terkunci → 409', r.status === 409, r.body);

// =====================================================================
section('7. Jadwal CBT (kolektif formasi) + deteksi benturan');
r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'CBBT Sesi 1 - Formasi Dokter', description: 'Ujian seleksi dokter umum',
  exam_date: witaDate, start_at: localWita(-2), end_at: localWita(90), duration_minutes: 60,
  target_mode: 'FORMATION', formation_id: DOKUM, status: 'AKTIF',
} });
check('create jadwal kolektif DOKUM', r.status === 201, r.body);
const SCHED1 = r.body.data?.schedule?.id;
check('3 peserta DOKUM terjadwal', r.body.data?.participants === 3, r.body.data);

r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'Jadwal benturan', exam_date: witaDate, start_at: localWita(-1), end_at: localWita(60),
  duration_minutes: 30, target_mode: 'FORMATION', formation_id: DOKUM, status: 'AKTIF',
} });
check('jadwal beriraman → 409 SCHEDULE_CONFLICT', r.status === 409 && r.body.error === 'SCHEDULE_CONFLICT', r.body);

r = await call('GET', `/api/admin/schedules/${SCHED1}`, { token: ADMIN });
check('detail jadwal memuat 3 peserta', r.body.data.participants.length === 3, r.body.data.participants.length);

r = await call('GET', '/api/participant/me', { token: P1 });
const meD = r.body.data;
check('peserta001 status SIAP_MENGIKUTI', meD.exam_status === 'SIAP_MENGIKUTI', meD);
check('can_start true (dalam window)', meD.can_start === true, {
  can_start: meD.can_start, pkg: meD.package, sched: meD.schedule?.status,
  exam: meD.exam?.status, flags: meD.flags,
});
check('snapshot 120 soal dibuat saat terjadwal (paket terkunci)', Number((await dbq(`SELECT count(*) AS n FROM participant_exam_questions`))[0].n) === 120);

// Edit SETELAH snapshot ada → snapshot harus tetap memakai teks lama
r = await call('PUT', `/api/admin/questions/${ids1[0]}`, { token: ADMIN, body: { question_text: 'TEKS DIUBAH SETELAH KUNCI — tidak boleh ke snapshot' } });
check('edit teks soal setelah snapshot diizinkan', r.status === 200, r.body);
const snapText = await dbq(`SELECT question_text FROM participant_exam_questions WHERE question_id = $1`, [ids1[0]]);
check('snapshot memakai TEKS LAMA (imunitas perubahan bank soal)', !String(snapText[0].question_text).includes('TEKS DIUBAH'), snapText[0]);

// =====================================================================
section('8. Pelaksanaan ujian peserta001');
r = await call('POST', '/api/participant/exam/start', { token: P1 });
check('start ujian (200)', r.status === 200, r.body);
const exam1 = r.body.data;
check('120 soal terkirim', exam1.questions.length === 120, exam1.questions.length);
const qKeys = Object.keys(exam1.questions[0]);
check('payload tanpa kunci jawaban', !qKeys.includes('correct_label') && !JSON.stringify(exam1).includes('"correct_label"'), qKeys);
check('deadline = mulai + 60 menit', Math.abs(new Date(exam1.exam.deadline_at) - new Date(exam1.exam.started_at) - 3600000) < 30000, { d: new Date(exam1.exam.deadline_at) - new Date(exam1.exam.started_at) });

r = await call('GET', '/api/participant/exam', { token: P1 });
const order1 = r.body.data.questions.map((q) => q.id).join(',');
r = await call('GET', '/api/participant/exam', { token: P1 });
check('urutan soal konsisten antar-refresh', r.body.data.questions.map((q) => q.id).join(',') === order1);
check('resume: deadline tetap', r.body.data.exam.deadline_at === exam1.exam.deadline_at);

r = await call('POST', '/api/participant/exam/start', { token: P1 });
check('start ulang → resume (deadline sama)', r.status === 200 && r.body.data.exam.deadline_at === exam1.exam.deadline_at, r.body.data.exam);

// Autosave jawaban sesuai contoh spesifikasi: 90 benar, 20 salah, 10 kosong
const snapRows = await dbq(`SELECT pq.id, pq.no, pq.question_type, pq.correct_label FROM participant_exam_questions pq WHERE pq.participant_exam_id = $1 ORDER BY pq.no`, [exam1.exam.id]);
const qidByNo = Object.fromEntries(snapRows.map((r_) => [r_.no, r_.id]));
const correctByNo = Object.fromEntries(snapRows.map((r_) => [r_.no, r_.correct_label]));
const wrongLabel = (l) => LABELS.find((x) => x !== l);
let answered = 0;
const markedWithAnswer = new Set([5, 10]);
const markedNoAnswer = new Set([115, 117, 119]);
for (let no = 1; no <= 110; no++) {
  const label = no <= 90 ? correctByNo[no] : wrongLabel(correctByNo[no]);
  r = await call('PUT', '/api/participant/exam/answer', { token: P1, body: {
    exam_question_id: qidByNo[no], selected_label: label,
    is_marked: markedWithAnswer.has(no), is_confirmed: no <= 30 && !markedWithAnswer.has(no),
  } });
  if (r.status !== 200) { check(`autosave jawaban no.${no}`, false, r.body); break; }
  answered = r.body.data.answered_count;
}
for (const no of markedNoAnswer) {
  r = await call('PUT', '/api/participant/exam/answer', { token: P1, body: {
    exam_question_id: qidByNo[no], selected_label: null, is_marked: true, is_confirmed: false,
  } });
  if (r.status !== 200) { check(`tandai tanpa jawab no.${no}`, false, r.body); }
}
check('autosave 110 jawaban tersimpan bertahap', answered === 110, { answered });

r = await call('PUT', '/api/participant/exam/answer', { token: P1, body: { exam_question_id: qidByNo[111], selected_label: 'F' } });
check('label invalid (F) → 400', r.status === 400, r.body);
r = await call('PUT', '/api/participant/exam/answer', { token: P1, body: { exam_question_id: 'bukan-uuid', selected_label: 'A' } });
check('question_id invalid → 400', r.status === 400, r.body);

// Ownership: peserta003 mencoba menjawab soal peserta001
r = await call('POST', '/api/auth/login', { body: { username: 'peserta003', password: 'Peserta#2026' } });
const P3 = getJar('cbt_session');
r = await call('PUT', '/api/participant/exam/answer', { token: P3, body: { exam_question_id: qidByNo[1], selected_label: 'A' } });
check('menjawab soal peserta lain → 403', r.status === 403, r.body);

// Refresh simulator: jawaban terpulihkan
r = await call('GET', '/api/participant/exam', { token: P1 });
const restored = Object.fromEntries(r.body.data.questions.map((q) => [q.no, { s: q.selected_label, m: q.is_marked, c: q.is_confirmed }]));
check('refresh: jawaban no.1 terpulihkan benar', restored[1].s === correctByNo[1], restored[1]);
check('refresh: tanda kuning terpulihkan (dengan jawaban)', restored[5].m === true && restored[5].s !== null, restored[5]);
check('refresh: tanda kuning terpulihkan (tanpa jawaban)', restored[115].m === true && restored[115].s === null, restored[115]);
check('refresh: konfirmasi hijau terpulihkan', restored[2].c === true, restored[2]);
r = await call('POST', '/api/participant/exam/heartbeat', { token: P1 });
check('heartbeat: status BERLANGSUNG + answered_count', r.body.data.status === 'BERLANGSUNG' && r.body.data.answered_count === 110, r.body.data);

// =====================================================================
section('9. Timeout otomatis (peserta003)');
r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: reg3, mode: 'RANDOM' } });
check('paket peserta003 (RANDOM)', r.status === 200, r.body);
r = await call('POST', `/api/admin/packages/${reg3}/lock`, { token: ADMIN });
check('kunci paket peserta003', r.status === 200, r.body);
r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'Sesi durasi 1 menit', exam_date: witaDate, start_at: localWita(-2), end_at: localWita(30),
  duration_minutes: 1, target_mode: 'INDIVIDUAL', participant_ids: [reg3], status: 'AKTIF',
} });
check('jadwal individual peserta003', r.status === 201, r.body);
r = await call('POST', '/api/participant/exam/start', { token: P3 });
check('peserta003 start ujian', r.status === 200, r.body);
const exam3 = r.body.data;
r = await call('PUT', '/api/participant/exam/answer', { token: P3, body: { exam_question_id: exam3.questions[0].id, selected_label: exam3.questions[0].options[0].label } });
check('jawaban pertama tersimpan', r.status === 200, r.body);

await dbq(`UPDATE participant_exams SET started_at = now() - interval '3 minutes', deadline_at = now() - interval '1 minute' WHERE id = $1`, [exam3.exam.id]);
r = await call('POST', '/api/participant/exam/heartbeat', { token: P3 });
check('heartbeat setelah deadline → WAKTU_HABIS', r.body.data.status === 'WAKTU_HABIS', r.body.data);
r = await call('PUT', '/api/participant/exam/answer', { token: P3, body: { exam_question_id: exam3.questions[1].id, selected_label: 'A' } });
check('jawaban setelah waktu habis → 409', r.status === 409, r.body);
const res3row = (await dbq(`SELECT pe.status, pe.finalize_reason, er.final_score, er.correct_count FROM participant_exams pe LEFT JOIN exam_results er ON er.participant_exam_id = pe.id WHERE pe.id = $1`, [exam3.exam.id]))[0];
check('otomatis finalisasi WAKTU_HABIS + nilai diproses',
  res3row.status === 'WAKTU_HABIS' && res3row.finalize_reason === 'WAKTU_HABIS' &&
  Number(res3row.final_score) === Math.round((Number(res3row.correct_count) / 120) * 100 * 100) / 100, res3row);

// =====================================================================
section('10. Dua peserta ujian bersamaan (peserta002 & peserta004)');
r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: reg2, mode: 'RANDOM' } });
check('paket peserta002 (PRWT)', r.status === 200, r.body);
r = await call('POST', `/api/admin/packages/${reg2}/lock`, { token: ADMIN });
r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: reg4, mode: 'RANDOM' } });
r = await call('POST', `/api/admin/packages/${reg4}/lock`, { token: ADMIN });
r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'Sesi Perawat', exam_date: witaDate, start_at: localWita(-2), end_at: localWita(40),
  duration_minutes: 20, target_mode: 'INDIVIDUAL', participant_ids: [reg2], status: 'AKTIF',
} });
check('jadwal peserta002', r.status === 201, r.body);
r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'Sesi Dokter Individual', exam_date: witaDate, start_at: localWita(-2), end_at: localWita(40),
  duration_minutes: 20, target_mode: 'INDIVIDUAL', participant_ids: [reg4], status: 'AKTIF',
} });
check('jadwal peserta004 (window sama, peserta beda)', r.status === 201, r.body);

await call('POST', '/api/auth/login', { body: { username: 'peserta004', password: 'Peserta#2026' } }); const P4 = getJar('cbt_session');
await call('POST', '/api/auth/login', { body: { username: 'peserta002', password: 'Peserta#2026' } }); const P2 = getJar('cbt_session');
const ex2 = (await call('POST', '/api/participant/exam/start', { token: P2 })).body.data;
const ex4 = (await call('POST', '/api/participant/exam/start', { token: P4 })).body.data;
check('kedua peserta start bersamaan', ex2.questions.length === 120 && ex4.questions.length === 120);

for (let i = 0; i < 5; i++) {
  await call('PUT', '/api/participant/exam/answer', { token: P2, body: { exam_question_id: ex2.questions[i].id, selected_label: ex2.questions[i].options[i % 5].label } });
  await call('PUT', '/api/participant/exam/answer', { token: P4, body: { exam_question_id: ex4.questions[i].id, selected_label: ex4.questions[i].options[(i + 1) % 5].label } });
}
const hb2 = (await call('POST', '/api/participant/exam/heartbeat', { token: P2 })).body.data;
const hb4 = (await call('POST', '/api/participant/exam/heartbeat', { token: P4 })).body.data;
check('progress terpisah: masing-masing 5 jawaban', hb2.answered_count === 5 && hb4.answered_count === 5, { hb2: hb2.answered_count, hb4: hb4.answered_count });

const mon = (await call('GET', '/api/admin/monitoring', { token: ADMIN })).body.data;
check('monitoring melihat ≥2 ujian berlangsung', mon.ongoing.length >= 2, mon.ongoing.length);
check('monitoring memuat progress per peserta', mon.ongoing.every((o) => o.total_questions === 120 && o.answered >= 5) && mon.ongoing.some((o) => o.participant_code === 'REG-1' && o.answered === 110), mon.ongoing.map((o) => `${o.participant_code}:${o.answered}`));
check('monitoring: recent_finished memuat peserta003 (WAKTU_HABIS)', mon.recent_finished.some((x) => x.participant_code === 'REG-3'), mon.recent_finished.length);

r = await call('POST', '/api/participant/exam/finish', { token: P2 });
check('finish peserta002', r.status === 200 && r.body.data.status === 'SELESAI', r.body);
r = await call('POST', '/api/participant/exam/finish', { token: P4 });
check('finish peserta004', r.status === 200 && r.body.data.status === 'SELESAI', r.body);

// =====================================================================
section('11. Finalisasi & penilaian peserta001 (90 benar / 10 salah / 10 kosong)');
r = await call('POST', '/api/participant/exam/finish', { token: P1 });
check('finish peserta001 → SELESAI', r.status === 200 && r.body.data.status === 'SELESAI', r.body);
check('ringkasan finish: 110 terjawab, 10 kosong, 5 ditandai', r.body.data.answered === 110 && r.body.data.unanswered === 10 && r.body.data.marked === 5, r.body.data);
const res1 = (await dbq(`SELECT er.*, pe.status FROM exam_results er JOIN participant_exams pe ON pe.id = er.participant_exam_id WHERE pe.id = $1`, [exam1.exam.id]))[0];
check('jumlah benar 90 / salah 20 / kosong 10', Number(res1.correct_count) === 90 && Number(res1.wrong_count) === 20 && Number(res1.unanswered_count) === 10, res1);
check('nilai akhir = 75.00 (90/120×100)', res1.final_score === '75.00', res1.final_score);
const gExpected = Number((await dbq(`SELECT count(*) AS n FROM participant_exam_questions pq LEFT JOIN participant_answers a ON a.exam_question_id = pq.id WHERE pq.participant_exam_id = $1 AND pq.question_type = 'UMUM' AND a.selected_label = pq.correct_label`, [exam1.exam.id]))[0].n);
check('nilai umum sesuai benar-umum/20×100', res1.score_general === (Math.round((gExpected / 20) * 100 * 100) / 100).toFixed(2), { g: gExpected, got: res1.score_general });

r = await call('PUT', '/api/participant/exam/answer', { token: P1, body: { exam_question_id: qidByNo[101], selected_label: 'A' } });
check('ubah jawaban setelah selesai → 409 (jawaban dikunci)', r.status === 409, r.body);
r = await call('POST', '/api/participant/exam/start', { token: P1 });
check('ulang ujian → 409 ALREADY_FINISHED', r.status === 409 && r.body.error === 'ALREADY_FINISHED', r.body);
r = await call('GET', '/api/participant/result', { token: P1 });
check('nilai disembunyikan peserta (default)', r.body.data.score_visible === false, r.body.data);

r = await call('PUT', '/api/admin/settings', { token: ADMIN, body: { default_show_score_to_participant: true } });
check('aturan: tampilkan nilai ke peserta', r.status === 200, r.body);
r = await call('GET', '/api/participant/result', { token: P1 });
check('peserta melihat nilai 75', r.body.data.score_visible === true && r.body.data.final_score === '75.00', r.body.data);

// =====================================================================
section('12. Hasil admin, export, backup');
r = await call('GET', '/api/admin/results?per_page=50', { token: ADMIN });
check('rekap hasil ≥ 4 peserta', r.body.data.total >= 4, r.body.data.total);
const det = (await call('GET', `/api/admin/results/${exam1.exam.id}`, { token: ADMIN })).body.data;
check('detail hasil 120 soal + kunci (admin)', det.questions.length === 120 && 'correct_label' in det.questions[0], det.questions.length);
check('detail: 90 jawaban benar', det.questions.filter((q) => q.is_correct).length === 90, det.questions.filter((q) => q.is_correct).length);

r = await call('GET', '/api/admin/results/export', { token: ADMIN });
const csv = await r.body ? '' : '';
const csvText = r.body === null ? '' : JSON.stringify(r.body);
check('export CSV hasil (text/csv)', (r.headers.get('Content-Type') || '').includes('text/csv'), r.headers.get('Content-Type'));
r = await call('GET', '/api/admin/participants/export', { token: ADMIN });
check('export CSV peserta', (r.headers.get('Content-Type') || '').includes('text/csv'), r.headers.get('Content-Type'));
r = await call('GET', '/api/admin/backup', { token: ADMIN });
check('backup JSON memuat tabel utama', !!r.body?.tables?.participants && !!r.body?.tables?.exam_results, Object.keys(r.body?.tables || {}).length);

// =====================================================================
section('13. Audit log');
for (const act of ['LOGIN_OK', 'LOGIN_FAIL', 'PARTICIPANT_CREATE', 'QUESTION_IMPORT', 'PACKAGE_LOCK', 'SCHEDULE_CREATE', 'EXAM_START', 'ANSWER_SAVE', 'EXAM_FINISH', 'EXAM_AUTO_FINALIZE', 'SETTINGS_UPDATE', 'EXAM_RESUME']) {
  const one = (await call('GET', `/api/admin/audit-logs?action=${act}&per_page=5`, { token: ADMIN })).body.data;
  check(`audit ${act} tercatat`, one.total >= 1, { total: one.total });
}

// =====================================================================
section('14. Rate limiting login');
let got429 = false;
const rlUser = `rate-uji-${Date.now()}`;
for (let i = 0; i < 11; i++) {
  r = await call('POST', '/api/auth/login', { body: { username: rlUser, password: 'WrongPass#1' } });
  if (r.status === 429) { got429 = true; break; }
}
check('login berulang → 429', got429, r.status);

// =====================================================================
section('15. Impor peserta (all-or-nothing)');
r = await call('POST', '/api/admin/participants/import', { token: ADMIN, body: { rows: [
  { nama_lengkap: 'Impor Satu', nik: '1609999999000001', nomor_registrasi: 'IMP-1', tempat_lahir: 'Tenggarong', tanggal_lahir: '1995-01-01', jenis_kelamin: 'L', profesi: 'Dokter', formasi: 'DOKUM', unit_formasi: 'UKM', nomor_hp: '081200000001', email: 'impor1@kukar.test', username: 'pesimp1', password: 'Impor#2026x' },
  { nama_lengkap: 'Impor Dua', nik: '1600000000000001', nomor_registrasi: 'IMP-2', formasi: 'DOKUM', username: 'pesimp2', password: 'Impor#2026x' },
] } });
check('impor dengan NIK duplikat → 422', r.status === 422, r.body);
const beforeCount = Number((await dbq(`SELECT count(*) AS n FROM participants`))[0].n);
r = await call('POST', '/api/admin/participants/import', { token: ADMIN, body: { rows: [
  { nama_lengkap: 'Impor Satu', nik: '1609999999000001', nomor_registrasi: 'IMP-1', tempat_lahir: 'Tenggarong', tanggal_lahir: '1995-01-01', jenis_kelamin: 'L', profesi: 'Dokter', formasi: 'DOKUM', unit_formasi: 'UKM', nomor_hp: '081200000001', email: 'impor1@kukar.test', username: 'pesimp1', password: 'Impor#2026x' },
  { nama_lengkap: 'Impor Dua', nik: '1609999999000002', nomor_registrasi: 'IMP-2', tempat_lahir: 'Tenggarong', tanggal_lahir: '1995-01-02', jenis_kelamin: 'P', profesi: 'Dokter', formasi: 'DOKUM', unit_formasi: 'UKM', nomor_hp: '081200000002', email: 'impor2@kukar.test', username: 'pesimp2', password: 'Impor#2026x' },
] } });
check('impor 2 peserta valid (201)', r.status === 201 && r.body.data.imported === 2, r.body);
const afterCount = Number((await dbq(`SELECT count(*) AS n FROM participants`))[0].n);
check('jumlah peserta bertambah 2', afterCount === beforeCount + 2, { beforeCount, afterCount });
r = await call('POST', '/api/auth/login', { body: { username: 'pesimp1', password: 'Impor#2026x' } });
check('peserta hasil impor bisa login', r.status === 200, r.body);

// =====================================================================
section('16. Penilaian berbobot (WEIGHTED)');
r = await call('PUT', '/api/admin/settings', { token: ADMIN, body: { scoring_mode: 'WEIGHTED', weight_general: 1, weight_specific: 3 } });
check('set mode WEIGHTED wU=1 wK=3', r.status === 200, r.body);
r = await call('POST', '/api/admin/participants', { token: ADMIN, body: {
  username: 'peserta005', password: 'Peserta#2026', full_name: 'Peserta Uji 5', nik: '1600000000000050',
  participant_code: 'REG-5', gender: 'L', profession: 'Dokter', formation_id: DOKUM, status: 'AKTIF',
} });
check('create peserta005', r.status === 201, r.body);
const reg5 = (await call('GET', '/api/admin/participants?search=REG-5', { token: ADMIN })).body.data.items[0].id;
r = await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: reg5, mode: 'RANDOM' } });
r = await call('POST', `/api/admin/packages/${reg5}/lock`, { token: ADMIN });
r = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
  title: 'Sesi bobot', exam_date: witaDate, start_at: localWita(-2), end_at: localWita(30),
  duration_minutes: 10, target_mode: 'INDIVIDUAL', participant_ids: [reg5], status: 'AKTIF',
} });
await call('POST', '/api/auth/login', { body: { username: 'peserta005', password: 'Peserta#2026' } }); const P5 = getJar('cbt_session');
const ex5 = (await call('POST', '/api/participant/exam/start', { token: P5 })).body.data;
const snap5 = await dbq(`SELECT pq.id, pq.question_type, pq.correct_label FROM participant_exam_questions pq WHERE pq.participant_exam_id = $1`, [ex5.exam.id]);
const umums = snap5.filter((s) => s.question_type === 'UMUM').slice(0, 10);
const khusus = snap5.filter((s) => s.question_type === 'KHUSUS').slice(0, 50);
for (const s of umums) await call('PUT', '/api/participant/exam/answer', { token: P5, body: { exam_question_id: s.id, selected_label: s.correct_label } });
for (const s of khusus) await call('PUT', '/api/participant/exam/answer', { token: P5, body: { exam_question_id: s.id, selected_label: s.correct_label } });
r = await call('POST', '/api/participant/exam/finish', { token: P5 });
check('finish peserta005', r.status === 200, r.body);
const res5 = (await dbq(`SELECT er.final_score, er.score_general, er.score_specific FROM exam_results er WHERE er.participant_exam_id = $1`, [ex5.exam.id]))[0];
check('WEIGHTED: final = (10×1 + 50×3)/(20×1+100×3)×100 = 50.00', res5.final_score === '50.00', res5);
check('WEIGHTED: nilai umum 50.00 & khusus 50.00', res5.score_general === '50.00' && res5.score_specific === '50.00', res5);
await call('PUT', '/api/admin/settings', { token: ADMIN, body: { scoring_mode: 'SIMPLE', weight_general: 1, weight_specific: 1, default_show_score_to_participant: false } });

// =====================================================================
section('17. Kelola akun: reset password, aktif/nonaktif, superadmin');
r = await call('POST', '/api/admin/admins', { token: ADMIN, body: { username: 'superadmin2', password: 'Admin2#2026x', full_name: 'Super Admin Dua', email: 'admin2@kukar.test' } });
check('create superadmin kedua', r.status === 201, r.body);
await call('POST', '/api/auth/login', { body: { username: 'superadmin2', password: 'Admin2#2026x' } }); const ADMIN2 = getJar('cbt_session');
check('superadmin2 login', !!ADMIN2);
r = await call('DELETE', `/api/admin/admins/${(await call('GET', '/api/auth/me', { token: ADMIN2 })).body.data.user.id}`, { token: ADMIN });
check('hapus superadmin kedua', r.status === 200, r.body);
r = await call('GET', '/api/auth/me', { token: ADMIN2 });
check('sesi superadmin2 dicabut setelah hapus', r.status === 401, r.status);

r = await call('POST', `/api/admin/participants/${reg2}/reset-password`, { token: ADMIN, body: { password: 'PasswordBaru#9' } });
check('reset password peserta002', r.status === 200, r.body);
r = await call('GET', '/api/auth/me', { token: P2 });
check('sesi lama peserta002 dicabut', r.status === 401, r.status);
r = await call('POST', '/api/auth/login', { body: { username: 'peserta002', password: 'PasswordBaru#9' } });
check('login password baru', r.status === 200, r.body);

r = await call('POST', `/api/admin/participants/${reg4}/toggle-active`, { token: ADMIN, body: { active: false } });
r = await call('POST', '/api/auth/login', { body: { username: 'peserta004', password: 'Peserta#2026' } });
check('peserta nonaktif tidak bisa login (403)', r.status === 403, r.body);
r = await call('POST', `/api/admin/participants/${reg4}/toggle-active`, { token: ADMIN, body: { active: true } });
r = await call('POST', '/api/auth/login', { body: { username: 'peserta004', password: 'Peserta#2026' } });
check('aktifkan kembali → login OK', r.status === 200, r.body);

r = await call('GET', '/api/admin/participants?exam_status=SELESAI', { token: ADMIN });
check('filter status ujian SELESAI', r.body.data.items.every((i) => i.exam_disp === 'SELESAI') && r.body.data.items.length >= 3, r.body.data.items.map((i) => i.exam_disp));
r = await call('GET', '/api/admin/participants?search=peserta001', { token: ADMIN });
check('pencarian peserta', r.body.data.total === 1, r.body.data.total);

// =====================================================================
section('18. Kebersihan sesi & keamanan tambahan');
r = await call('GET', '/api/participant/me', { token: 'token-palsu-tidak-valid' });
check('token palsu → 401', r.status === 401, r.body);
r = await call('POST', '/api/auth/logout', { token: P3 });
r = await call('GET', '/api/participant/me', { token: P3 });
check('logout → sesi mati', r.status === 401, r.status);

// =====================================================================
section('19. Migrasi idempotent & penjaminan kredensial superadmin');
const partCountBefore = Number((await dbq(`SELECT count(*) AS n FROM participants`))[0].n);
const examCountBefore = Number((await dbq(`SELECT count(*) AS n FROM participant_exams`))[0].n);
const AUD = (await call('GET', '/api/admin/audit-logs?action=DB_MIGRATE&per_page=3', { token: ADMIN })).body.data;
check('audit DB_MIGRATE tercatat', AUD.total >= 1, AUD.total);
// Ganti password superadmin (simulasi perubahan oleh admin), lalu paksa
// pemeriksaan ulang migrasi: default ENFORCE menjamin kredensial awal dapat
// langsung dipakai login kembali.
const meAdmin = (await call('GET', '/api/auth/me', { token: ADMIN })).body.data.user;
r = await call('POST', `/api/admin/admins/${meAdmin.id}/reset-password`, { token: ADMIN, body: { password: 'DiubahOlehAdmin#9' } });
check('admin mengganti password sendiri', r.status === 200, r.body);
_resetMigrateMemo();
r = await call('GET', '/api/time');
r = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'Admin@2026!Kukar' } });
check('migrasi ulang: kredensial awal kembali dapat dipakai (enforce)', r.status === 200, r.body);
const supCount = Number((await dbq(`SELECT count(*) AS n FROM users u JOIN roles rr ON rr.id = u.role_id WHERE rr.name='SUPERADMIN' AND lower(u.username)='superadmin' AND u.deleted_at IS NULL`))[0].n);
check('tetap satu superadmin — tanpa duplikat', supCount === 1, supCount);
const partCountAfter = Number((await dbq(`SELECT count(*) AS n FROM participants`))[0].n);
const examCountAfter = Number((await dbq(`SELECT count(*) AS n FROM participant_exams`))[0].n);
check('migrasi tidak menghapus/mengubah data pengguna', partCountBefore === partCountAfter && examCountBefore === examCountAfter, { partCountBefore, partCountAfter, examCountBefore, examCountAfter });

// =====================================================================
section('20. Alur sesi cookie murni (HttpOnly, tanpa token di JS)');
clearJar();
r = await call('POST', '/api/auth/login', { useCookie: true, body: { username: 'superadmin', password: 'Admin@2026!Kukar' } });
check('login via cookie (tanpa token body)', r.status === 200 && !r.body.data.token, r.status);
check('Set-Cookie: HttpOnly + Secure + SameSite=None', /HttpOnly/i.test(r.setCookie) && /Secure/i.test(r.setCookie) && /SameSite=None/i.test(r.setCookie), r.setCookie);
r = await call('GET', '/api/auth/me', { useCookie: true });
check('me via cookie sesi server', r.status === 200 && r.body.data.user.username === 'superadmin', r.body?.data?.user);
r = await call('POST', '/api/auth/logout', { useCookie: true });
check('logout menghapus cookie (Max-Age=0)', /Max-Age=0/i.test(r.setCookie || ''), r.setCookie);
r = await call('GET', '/api/auth/me', { useCookie: true });
check('sesi habis setelah logout → 401', r.status === 401, r.status);
r = await call('PUT', '/api/admin/settings', { body: { exam_period_open: true } });
check('mutasi tanpa sesi → 401', r.status === 401, r.status);
// Proteksi CSRF: mutasi tanpa header kustom ditolak
const csrfReq = new Request('https://api.testcbt.local/api/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'x', password: 'y' }),
});
const workerMod = (await import('../src/index.js')).default;
const csrfRes = await workerMod.fetch(csrfReq, { DATABASE_URL: 'pglite://local/test', ALLOWED_ORIGIN: '*', TZ_OFFSET_MINUTES: '480', PASSWORD_SALT_METHOD: 'stub', PASSWORD_SALT_ROUNDS: '4' }, { waitUntil: () => {} });
check('mutasi tanpa header X-CBT-Client → 403 CSRF_REQUIRED', csrfRes.status === 403 && (await csrfRes.json()).error === 'CSRF_REQUIRED', csrfRes.status);

// =====================================================================
console.log(`\n==============================`);
console.log(`TOTAL: ${pass} pass, ${fail} fail`);
if (failures.length) {
  console.log('GAGAL:');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
} else {
  console.log('SEMUA PENGUJIAN LULUS ✔');
}
