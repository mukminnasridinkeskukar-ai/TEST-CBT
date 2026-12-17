// =====================================================================
// TEST-CBT :: test/preview-server.mjs
// Server pengembangan lokal: menyajikan frontend statis (root repo:
// index.html + assets/) + API Worker (kode produksi yang sama) di atas
// PGlite, dengan data contoh.
// Jalankan:  node test/preview-server.mjs  →  http://localhost:8787
// =====================================================================
import { createTestEnv, localWita } from './harness.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import http from 'node:http';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url))); // backend/
// Frontend statis berada di root repositori (index.html + assets/)
const FRONT = join(ROOT, '..');
const PORT = 8787;

const { call, worker, env, getJar } = await createTestEnv();

// ---------------------- SEED DATA CONTOH ----------------------
async function seed() {
  // Superadmin di-seed otomatis oleh migrasi (backend/src/migrate.js);
  // cukup login dengan kredensial awal yang ditetapkan.
  const login = await call('POST', '/api/auth/login', { body: { username: 'superadmin', password: 'Admin@2026!Kukar' } });
  if (login.status !== 200) { console.log('login superadmin gagal:', login.status, JSON.stringify(login.body)); }
  const ADMIN = getJar('cbt_session');

  const mkF = async (code, name, cat) => {
    const r = await call('POST', '/api/admin/formations', { token: ADMIN, body: { code, name, category: cat } });
    if (r.status === 201) return r.body.data.id;
    const list = (await call('GET', '/api/admin/formations', { token: ADMIN })).body.data.items;
    return list.find((f) => f.code === code).id;
  };
  const DOKUM = await mkF('DOKUM', 'Dokter Umum', 'MEDIS');
  await mkF('PRWT', 'Perawat', 'KESEHATAN');
  await mkF('BDAN', 'Bidan', 'KESEHATAN');
  await mkF('APT', 'Apoteker', 'KESEHATAN');
  await mkF('EMD', 'Elektromedis', 'KESEHATAN');

  const rows = [];
  for (let i = 1; i <= 40; i++) rows.push({ kategori: 'UMUM', pertanyaan: `Soal umum ${i}: etika profesi dan sistem layanan kesehatan di Indonesia?`, pilihan_a: 'Jawaban A', pilihan_b: 'Jawaban B', pilihan_c: 'Jawaban C', pilihan_d: 'Jawaban D', pilihan_e: 'Jawaban E', kunci: 'ABCDE'[i % 5], tingkat_kesulitan: 'SEDANG', status_aktif: 'YA' });
  for (let i = 1; i <= 120; i++) rows.push({ kategori: 'KHUSUS', formasi: 'DOKUM', pertanyaan: `Soal khusus Dokter Umum ${i}: diagnosis dan tata laksana kasus klinis terkini?`, pilihan_a: `Opsi A-${i}`, pilihan_b: `Opsi B-${i}`, pilihan_c: `Opsi C-${i}`, pilihan_d: `Opsi D-${i}`, pilihan_e: `Opsi E-${i}`, kunci: 'ABCDE'[(i + 1) % 5], tingkat_kesulitan: 'SEDANG', status_aktif: 'YA' });
  for (let i = 1; i <= 110; i++) rows.push({ kategori: 'KHUSUS', formasi: 'PRWT', pertanyaan: `Soal khusus Perawat ${i}: asuhan keperawatan dan tindakan keperawatan dasar?`, pilihan_a: `Opsi A-${i}`, pilihan_b: `Opsi B-${i}`, pilihan_c: `Opsi C-${i}`, pilihan_d: `Opsi D-${i}`, pilihan_e: `Opsi E-${i}`, kunci: 'ABCDE'[(i + 2) % 5], tingkat_kesulitan: 'MUDAH', status_aktif: 'YA' });
  const rImp = await call('POST', '/api/admin/questions/import', { token: ADMIN, body: { rows } });
  console.log('impor soal:', rImp.status, rImp.body?.data);

  const mkP = async (n, fid) => {
    await call('POST', '/api/admin/participants', { token: ADMIN, body: {
      username: `peserta00${n}`, password: 'Peserta#2026', full_name: `Peserta Uji ${n}`,
      nik: String(1600000000000000 + n), participant_code: `REG-${n}`, birth_place: 'Tenggarong',
      birth_date: '1996-05-10', gender: n % 2 ? 'L' : 'P', profession: n % 2 ? 'Dokter' : 'Perawat',
      formation_id: fid, unit_name: 'Dinas Kesehatan Kukar', phone: `0812345678${n}`, email: `peserta00${n}@kukar.test`,
    } });
    const list = (await call('GET', '/api/admin/participants?search=' + `REG-${n}`, { token: ADMIN })).body.data.items;
    return list.find((x) => x.participant_code === `REG-${n}`).id;
  };
  const p1 = await mkP(1, DOKUM);
  const p2 = await mkP(2, DOKUM);
  await mkP(3, DOKUM);
  for (const pid of [p1, p2]) {
    await call('POST', '/api/admin/packages/save', { token: ADMIN, body: { participant_id: pid, mode: 'RANDOM' } });
    await call('POST', `/api/admin/packages/${pid}/lock`, { token: ADMIN });
  }
  const witaDate = new Date(Date.now() - 480 * 60000).toISOString().slice(0, 10);
  const rS = await call('POST', '/api/admin/schedules', { token: ADMIN, body: {
    title: 'CBT Seleksi Dokter Umum — Sesi 1', description: 'Simulasi pelaksanaan CBT (data contoh).',
    exam_date: witaDate, start_at: localWita(-3), end_at: localWita(180), duration_minutes: 120,
    target_mode: 'FORMATION', formation_id: DOKUM, status: 'AKTIF',
  } });
  console.log('jadwal contoh:', rS.status);
  console.log('SEED SELESAI. Login contoh → superadmin / Admin@2026!Kukar ; peserta001 / Peserta#2026');}

await seed();

// ---------------------- HTTP SERVER ----------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks).toString() : undefined;
      const headers = { ...req.headers };
      delete headers.host; delete headers.connection;
      const wreq = new Request(`http://localhost:${PORT}${url.pathname}${url.search}`, {
        method: req.method, headers,
        body: ['GET', 'HEAD'].includes(req.method) || body === undefined ? undefined : body,
      });
      const wres = await worker.fetch(wreq, env, { waitUntil: () => {} });
      res.writeHead(wres.status, Object.fromEntries(wres.headers));
      const buf = Buffer.from(await wres.arrayBuffer());
      res.end(buf);
      return;
    }
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const path = join(FRONT, file);
    if (!existsSync(path) || !path.startsWith(FRONT)) {
      res.writeHead(404); res.end('Not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(readFileSync(path));
  } catch (e) {
    console.error('server err', e);
    try { res.writeHead(500); res.end('error'); } catch { /* */ }
  }
}).listen(PORT, () => console.log(`PREVIEW: http://localhost:${PORT}`));
