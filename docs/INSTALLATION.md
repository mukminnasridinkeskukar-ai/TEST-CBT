# INSTALLATION — Panduan Instalasi TEST-CBT

Platform TEST-CBT terdiri dari tiga bagian yang di-deploy terpisah:

| Bagian | Teknologi | Tempat |
|---|---|---|
| Database | PostgreSQL (serverless) | **Neon** (neon.tech) |
| Backend API | Cloudflare Worker | **Cloudflare Workers** |
| Frontend | HTML/CSS/JS statis | **GitHub Pages** (atau hosting statis lain) |

```
[Browser Peserta/Admin]
        │  HTTPS
        ▼
[GitHub Pages: index.html + style.css + script.js]
        │  fetch() ke API_BASE
        ▼
[Cloudflare Worker: backend/src/*]  ← kredensial hanya di sini (env vars)
        │  @neondatabase/serverless
        ▼
[Neon PostgreSQL: database/schema.sql]
```

---

## 1. Database — Neon PostgreSQL

1. Buat akun di https://neon.tech → **Create Project** (region terdekat, mis. Singapore).
2. Buka **SQL Editor**, salin seluruh isi `database/schema.sql`, lalu **Run**.
   - Skema membuat 19 tabel + seed peran, kategori soal umum, dan 10 pengaturan sistem.
3. Verifikasi pgcrypto (dipakai untuk hash password bcrypt):
   ```sql
   SELECT crypt('tes', gen_salt('bf', 11));
   ```
   Jika error, buka Support Neon — pgcrypto adalah ekstensi resmi Neon dan aktif secara default di project baru.
4. Catat **Connection String** (Dashboard → Connection Details), format:
   ```
   postgresql://USER:PASSWORD@ep-xxxx-xxxx.region.aws.neon.tech/neondb?sslmode=require
   ```
   String inilah `DATABASE_URL`. **Jangan pernah** menaruhnya di frontend.

## 2. Backend — Cloudflare Workers

Prasyarat: akun Cloudflare gratis + Node.js ≥ 18 di komputer Anda.

```bash
cd backend
npm install
npx wrangler login
```

Set secrets (kredensial tidak pernah ditulis di file):

```bash
npx wrangler secret put DATABASE_URL
# tempel connection string Neon, tekan Enter
npx wrangler secret put BOOTSTRAP_SECRET
# buat string rahasia sendiri, mis. "bootstrap-kukar-<acak>" — dipakai sekali di langkah 3
```

Sesuaikan variabel di `backend/wrangler.toml`:

| Variabel | Nilai |
|---|---|
| `ALLOWED_ORIGIN` | Origin GitHub Pages Anda, contoh `https://username.github.io` (boleh daftar dipisah koma). Gunakan `*` hanya saat uji lokal. |
| `TZ_OFFSET_MINUTES` | `480` (WITA Kutai Kartanegara, UTC+8) — jangan diubah. |
| `PASSWORD_SALT_METHOD` | `bf` (bcrypt pgcrypto) — jangan diubah. |
| `PASSWORD_SALT_ROUNDS` | `11` (10–12 disarankan). |

Deploy:

```bash
npx wrangler deploy
```

Worker aktif di `https://test-cbt-api.<subdomain>.workers.dev` (lihat output). Cron internal sudah terdaftar (`*/1 * * * *`) untuk finalisasi otomatis ujian yang waktunya habis.

### 3. Buat Superadmin Pertama (sekali saja)

```bash
curl -X POST https://test-cbt-api.<subdomain>.workers.dev/api/setup/bootstrap \
  -H "Content-Type: application/json" \
  -d '{"bootstrap_secret":"<BOOTSTRAP_SECRET Anda>","username":"superadmin","password":"PasswordKuat#2026","full_name":"Administrator CBT"}'
```

Endpoint ini otomatis **nonaktif** setelah superadmin pertama ada. Ganti password via menu Akun Superadmin bila perlu.

## 3. Frontend — GitHub Pages

1. Buat repository GitHub, unggah isi folder `frontend/` (3 file: `index.html`, `style.css`, `script.js`).
2. **Penting:** edit `script.js` baris paling atas:
   ```js
   const API_BASE = 'https://test-cbt-api.<subdomain>.workers.dev';
   ```
3. GitHub → Settings → Pages → Source: branch `main`, folder `/ (root)` → Save.
4. Buka `https://username.github.io/<repo>/` → muncul splash 3 detik → halaman login.
5. Kembali ke `wrangler.toml`, set `ALLOWED_ORIGIN` = `https://username.github.io`, jalankan `npx wrangler deploy` lagi (agar CORS tepat).

> Routing memakai hash (`#/login`, `#/admin/...`) sehingga **tidak perlu** konfigurasi rewrite khusus di GitHub Pages.

## 4. Uji Cepat Pasca-Instalasi

1. Login superadmin → Dashboard terisi angka & grafik.
2. Buat 1 formasi → kategori soal khusus otomatis dibuat.
3. Impor soal: 20+ soal UMUM dan 100+ soal khusus formasi tersebut (menu Bank Soal → Impor CSV, template di folder `templates/`).
4. Tambah 1 peserta → Buat Paket Soal (ACAK) → Kunci.
5. Buat Jadwal (status AKTIF, jam mulai beberapa menit dari sekarang) → login peserta → MULAI UJIAN.

## 5. Pengembangan & Pengujian Lokal

```bash
cd backend
npm install
npm test              # 134 pengujian E2E terhadap PostgreSQL lokal (PGlite/WASM)
node test/preview-server.mjs
# buka http://localhost:8787 — frontend + API + data contoh (seed otomatis)
# login contoh: superadmin / Admin#2026x — peserta001 / Peserta#2026
```

`test/preview-server.mjs` menjalankan **kode Worker produksi yang sama** di atas PostgreSQL lokal — cocok untuk demo/latihan tanpa menyentuh database produksi.

## 6. Pemecahan Masalah

| Gejala | Penyebab & Solusi |
|---|---|
| `DATABASE_URL belum dikonfigurasi` | Secret belum di-set: `npx wrangler secret put DATABASE_URL`. |
| Login gagal semua | pgcrypto tidak aktif di Neon — jalankan `CREATE EXTENSION IF NOT EXISTS pgcrypto;` lalu verifikasi `gen_salt('bf')`. |
| Halaman login memuat tapi tombol login "Tidak dapat terhubung" | `API_BASE` di `script.js` salah / Worker belum di-deploy. |
| CORS error di console browser | `ALLOWED_ORIGIN` di `wrangler.toml` tidak sama dengan origin GitHub Pages (termasuk protokol). |
| Jam jadwal tergeser | Pastikan `TZ_OFFSET_MINUTES=480` dan input jadwal memakai jam WITA. |
| `BANK_INSUFFICIENT` saat membuat paket | Bank soal umum < 20 aktif atau soal khusus formasi < 100 aktif — tambah/impor soal. |
| Peserta "Paket soal belum ditetapkan" | Kunci paket di menu Paket Soal sebelum jadwal dimulai. |
| Nilai tidak muncul ke peserta | Default `show_score_to_participant` = nonaktif. Aktifkan di Pengaturan Sistem atau override per jadwal. |

## 7. Keamanan Operasional

- Semua kredensial berada di **Cloudflare secrets** — tidak pernah di frontend/git.
- Password di-hash **bcrypt** di dalam PostgreSQL (pgcrypto); token sesi disimpan sebagai SHA-256 di tabel `sessions`, kedaluwarsa 12 jam.
- Kunci jawaban **tidak pernah dikirim** ke browser peserta (terverifikasi oleh pengujian E2E).
- Rate limiting login (10 percobaan/5 menit per IP+username) + batas permintaan per IP.
- Seluruh aktivitas penting terekam di **Audit Log** (menu Audit Log).
- Backup berkala: Dashboard → **Backup Data (JSON)**, dan gunakan fitur export CSV hasil/peserta.
