# TEST-CBT — Computer Based Test

**Seleksi Tenaga Medis dan Tenaga Kesehatan · Pemerintah Kabupaten Kutai Kartanegara**

Platform CBT operasional (bukan prototype): pengelolaan peserta & akun, bank soal (umum + khusus formasi), paket soal 120 soal per peserta (20 umum + 100 khusus) dengan **snapshot permanen**, jadwal & timer berbasis **waktu server**, autosave jawaban ke PostgreSQL, penilaian otomatis, monitoring real-time, rekap hasil, audit log, dan ekspor data.

---

## Hasil Akhir (struktur repositori)

```
test-cbt/
├── index.html                 # Entry point frontend — deploy ke GitHub Pages (root)
├── assets/
│   ├── css/
│   │   └── style.css          # Desain Healthcare Government Premium (responsif)
│   ├── js/
│   │   └── app.js             # Entry point JS: router, CBT engine, panel admin
│   └── images/
│       ├── logo.png           # Logo aplikasi (512px, identitas brand)
│       └── favicon.ico        # Favicon multi-ukuran
├── backend/                   # API — deploy ke Cloudflare Workers (repo yang sama)
│   ├── src/
│   │   ├── index.js           # Router + migrasi otomatis + cron finalisasi
│   │   ├── db.js              # Neon serverless driver (q stateless + tx transaksional)
│   │   ├── migrate.js         # Migrasi idempotent + seed akun superadmin (bcrypt)
│   │   ├── schema.js          # Skema kanonik (dari database/schema.sql)
│   │   ├── auth.js            # Sesi cookie HttpOnly, bcrypt via pgcrypto, role check
│   │   ├── exam-engine.js     # Mulai/lanjut ujian, snapshot, finalisasi, penilaian
│   │   ├── util.js            # Validasi, rate limit, audit, CSV, CORS
│   │   ├── routes-auth.js     # login (set-cookie)/logout/me/time/bootstrap
│   │   ├── routes-participant.js  # API peserta (me, exam, answer, finish, result)
│   │   ├── routes-admin-people.js # Peserta, formasi, superadmin, impor, export
│   │   ├── routes-admin-bank.js   # Bank soal + paket soal (20/100/120)
│   │   └── routes-admin-exams.js  # Jadwal, monitoring, hasil, dashboard, pengaturan, audit, backup
│   ├── wrangler.toml          # Konfigurasi Worker + cron + variabel superadmin
│   ├── package.json
│   └── test/
│       ├── harness.mjs            # Harness: Worker asli + PostgreSQL lokal (PGlite)
│       ├── run-e2e.mjs            # 152 pengujian E2E (npm test) — SEMUA LULUS
│       ├── prove-superadmin.mjs   # Bukti nyata akun superadmin: seed, login, ganti password (20 cek)
│       ├── verify-neon.mjs        # Verifikasi akun & koneksi di NEON PRODUKSI (1 perintah)
│       ├── check-seed-sql.mjs     # Validasi seed-superadmin.sql (idempoten, 7 cek)
│       └── preview-server.mjs     # Server demo lokal: frontend+API+data contoh
├── database/
│   ├── schema.sql             # Skema Neon PostgreSQL (19 tabel, indeks, trigger, seed)
│   └── seed-superadmin.sql    # Fallback bootstrap superadmin langsung di Neon SQL Editor
├── templates/
│   ├── template-import-soal.csv
│   └── template-import-peserta.csv
└── docs/
    ├── INSTALLATION.md        # Instalasi Neon + Worker + GitHub Pages + troubleshooting
    ├── PANDUAN-SUPERADMIN.md  # Buku operasional superadmin
    └── PANDUAN-PESERTA.md     # Buku panduan peserta
```

> **Catatan arsitektur:** folder `backend/` sekaligus merupakan seluruh lapisan API aplikasi (Cloudflare Worker yang dideploy dari repo ini) — frontend statis TIDAK pernah mengakses Neon secara langsung; seluruh autentikasi dan operasi database melewati backend server-side.

## Arsitektur

```
Browser (index.html + style.css + script.js)   ← TANPA localStorage/sessionStorage
   │  fetch JSON + cookie sesi HttpOnly (credentials: include)
   ▼
Cloudflare Worker (migrasi otomatis + API + RBAC + CSRF guard + rate limit + audit)
   │  @neondatabase/serverless  (HTTP stateless + WebSocket transaksional)
   ▼
Neon PostgreSQL (19 tabel, UUID, FK, soft delete, snapshot soal, seed superadmin)
```

Prinsip keamanan yang diterapkan dan **teruji** (lihat `backend/test/run-e2e.mjs`, 152/152 lulus):

1. **Migrasi & inisialisasi otomatis, idempotent**: saat request pertama/cron, backend membuat seluruh tabel (`IF NOT EXISTS`, data lama tidak disentuh), seed peran/pengaturan, dan **memastikan akun `superadmin` tersedia di Neon** — aktif, role SUPERADMIN, password **bcrypt** dari secret (default `Admin@2026!Kukar`), tanpa duplikat, tanpa verifikasi email/persetujuan.
2. **Tanpa localStorage/sessionStorage** — nol panggilan di frontend (diverifikasi grep); seluruh data & sesi melalui backend ke Neon.
3. **Sesi berbasis server dengan cookie aman**: `cbt_session` HttpOnly+Secure+SameSite=None, kedaluwarsa 12 jam, hanya SHA-256 hash di database; logout/reset password mencabut sesi; proteksi CSRF (header kustom wajib untuk mutasi) + validasi Origin + CORS kredensial ketat.
4. Timer berbasis server (`started_at`/`deadline_at` disimpan; refresh tidak mengubah waktu).
5. Jawaban tersimpan di database (autosave per klik; outbox memori + flush `keepalive` saat halaman ditutup).
6. Peserta tidak dapat mengubah waktu, kunci jawaban, bank soal, paket peserta lain, atau mengulang ujian (validasi per-request; kunci jawaban **tidak pernah** dikirim ke frontend).
7. Paket soal terkunci + snapshot permanen sebelum/di awal ujian; perubahan bank soal setelahnya tidak memengaruhi peserta.
8. Jawaban dikunci setelah finalisasi (PESERTA / WAKTU_HABIS otomatis via heartbeat, akses lazy, dan cron per menit).
9. Password bcrypt (pgcrypto) di dalam database; rate limiting login 10/5 menit per IP+username.
10. Audit log menyeluruh (login, jawaban, koneksi, finalisasi, CRUD admin, pengaturan, migrasi, export/backup).

## Rumus Penilaian

```
SIMPLE   : Nilai akhir = (jumlah benar ÷ 120) × 100
WEIGHTED : Nilai akhir = (benarU×wU + benarK×wK) ÷ (20×wU + 100×wK) × 100
Nilai umum   = benarU ÷ 20  × 100
Nilai khusus = benarK ÷ 100 × 100
```

Contoh spesifikasi terverifikasi otomatis: 90 benar, 20 salah, 10 kosong → **Nilai akhir 75.00**.

## Alur Data Ujian

```
Formasi → Bank Soal (≥20 umum, ≥100 khusus/formasi aktif)
       → Akun Peserta (biodata + foto + username/password bcrypt)
       → Paket Soal (ACAK/MANUAL, validasi 20+100=120, tanpa duplikat)
       → KUNCI paket → snapshot 120 soal (teks, opsi teracak, kunci) permanen
       → Jadwal CBT (kolektif formasi / individual, anti-benturan)
       → Peserta MULAI (deadline = mulai + durasi, dibatasi batas akhir)
       → Autosave jawaban (outbox + resinkron) → SELESAI / WAKTU_HABIS otomatis
       → Penilaian otomatis → Monitoring & Hasil → Export CSV / Cetak PDF / Backup JSON
```

## Memulai

1. Baca **[docs/INSTALLATION.md](docs/INSTALLATION.md)** — Neon → Cloudflare Worker → GitHub Pages (± 30 menit).
2. Uji lokal tanpa deploy: `cd backend && npm install && npm test && node test/preview-server.mjs` → buka `http://localhost:8787`.
3. Panduan pemakaian: **[docs/PANDUAN-SUPERADMIN.md](docs/PANDUAN-SUPERADMIN.md)** dan **[docs/PANDUAN-PESERTA.md](docs/PANDUAN-PESERTA.md)**.

## Pengujian yang Telah Dilakukan (Wajib §16)

Seluruh 23 poin pengujian spesifikasi dijalankan otomatis (`npm test`, **152 kasus uji**, 152/152 lulus) terhadap PostgreSQL asli, dimulai dari **database kosong** sehingga jalur migrasi otomatis + seeding superadmin diuji persis seperti produksi — termasuk: migrasi idempotent tanpa duplikat & tanpa menghapus data, penjaminan kredensial superadmin (enforce), login multiuser, keamanan akses peserta (403 untuk semua endpoint admin), paket 20+100=120 bebas duplikat & sesuai formasi, imunitas snapshot terhadap perubahan bank soal, anti-benturan jadwal, timer server (deadline = mulai+durasi), autosave + pulih setelah refresh, izin soal peserta lain (403), finalisasi WAKTU_HABIS otomatis + nilai terproses, dua peserta bersamaan dengan progres terpisah, monitoring, penilaian 75.00, penilaian berbobot 50.00 (wU=1,wK=3), penguncian jawaban pasca-selesai, visibilitas nilai sesuai kebijakan, export CSV peserta/hasil, backup JSON, audit log, rate limiting login (429), impor CSV all-or-nothing, reset password yang mencabut sesi, nonaktif-aktifkan akun, alur sesi cookie murni (HttpOnly/Secure/SameSite) dan proteksi CSRF (403).

## Catatan Desain

- Zona waktu pelaksanaan **WITA (Asia/Makassar, UTC+8)**; database menyimpan UTC; seluruh tampilan dikonversi ke WITA.
- Foto peserta dikompres di browser ke rasio 3:4 dan ditampilkan dengan `object-fit: cover` (konsisten, tidak terdistorsi).
- **Nol localStorage/sessionStorage**: sesi di-cookie HttpOnly oleh server; outbox jawaban tertunda hanya di memori (sumber kebenaran tetap Neon PostgreSQL).
- Grafik dashboard memakai Chart.js (CDN) dengan fallback bar HTML bila CDN tidak tersedia.

— Dibangun untuk Dinas Kesehatan Kabupaten Kutai Kartanegara · 2026
