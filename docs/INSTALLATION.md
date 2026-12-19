# INSTALLATION — Panduan Instalasi TEST-CBT

Platform TEST-CBT terdiri dari tiga bagian yang dideploy dari **satu repositori GitHub yang sama**:

| Bagian | Teknologi | Hosting (tetap, tidak berubah) |
|---|---|---|
| Database | PostgreSQL (serverless) | **Neon** (neon.tech) — satu-satunya database |
| Backend API | Cloudflare Worker | **Cloudflare Workers** (deploy dari repo yang sama) |
| Frontend | HTML/CSS/JS statis | **GitHub Pages** (repo yang sama) |

```
[Browser Peserta/Admin]
        │  HTTPS + cookie sesi HttpOnly (credentials: include)
        ▼
[GitHub Pages: index.html + style.css + script.js]   ← tanpa localStorage/sessionStorage
        │  fetch() ke API_BASE
        ▼
[Cloudflare Worker: backend/src/*]  ← kredensial hanya di environment variables
        │  @neondatabase/serverless
        ▼
[Neon PostgreSQL]  ← migrasi otomatis + seed superadmin saat request pertama
```

---

## 1. Database — Neon PostgreSQL (satu-satunya database)

1. Buat akun di https://neon.tech → **Create Project** (region terdekat, mis. Singapore).
2. **Tidak perlu menjalankan schema.sql manual** — migrasi otomatis backend akan membuat seluruh tabel, indeks, seed, dan akun superadmin saat request pertama (atau jalankan `database/schema.sql` di SQL Editor bila ingin menyiapkan manual; skema bersifat idempotent).
3. Verifikasi pgcrypto (dipakai untuk hash password bcrypt):
   ```sql
   SELECT crypt('tes', gen_salt('bf', 11));
   ```
4. Catat **Connection String** (Dashboard → Connection Details):
   ```
   postgresql://USER:PASSWORD@ep-xxxx-xxxx.region.aws.neon.tech/neondb?sslmode=require
   ```
   String inilah `DATABASE_URL`. **Jangan pernah** menaruhnya di frontend atau repository publik.

## 2. Backend — Cloudflare Workers

Prasyarat: akun Cloudflare gratis + Node.js ≥ 18.

```bash
cd backend
npm install
npx wrangler login
```

Set secrets (kredensial tidak pernah ditulis di file):

```bash
npx wrangler secret put DATABASE_URL
# tempel connection string Neon, tekan Enter
npx wrangler secret put SUPERADMIN_PASSWORD
# isi: Admin@2026!Kukar   (password awal akun superadmin)
```

Variabel di `backend/wrangler.toml` (lihat komentar di file):

| Variabel | Nilai & arti |
|---|---|
| `ALLOWED_ORIGIN` | **Wajib eksplisit di produksi** (sesi memakai cookie kredensial, tidak boleh `*`): contoh `https://username.github.io` (boleh daftar dipisah koma). |
| `TZ_OFFSET_MINUTES` | `480` (WITA Kutai Kartanegara) — jangan diubah. |
| `PASSWORD_SALT_METHOD` / `ROUNDS` | `bf` / `11` (bcrypt pgcrypto) — jangan diubah. |
| `SUPERADMIN_USERNAME` | `superadmin` (username awal). |
| `SUPERADMIN_ENFORCE_CREDENTIALS` | `true` (default): migrasi menjamin akun `superadmin` dapat login dengan password awal. **Setelah Anda mengganti password dari panel**, set `"false"` agar migrasi tidak menyinkronkan ulang. |

Deploy:

```bash
npx wrangler deploy
```

Saat request pertama masuk (dan tiap siklus cron), backend menjalankan **migrasi otomatis & idempotent**:

- Membuat 19 tabel aplikasi + indeks bila belum ada (`CREATE ... IF NOT EXISTS`) — data yang sudah ada **tidak pernah dihapus/ditimpa**.
- Seed peran, kategori soal umum, dan 10 pengaturan sistem (`ON CONFLICT DO NOTHING`).
- Memastikan akun **`superadmin`** tersedia, aktif, ber-role SUPERADMIN, dengan password **bcrypt** (bukan plaintext) dari secret `SUPERADMIN_PASSWORD` (default `Admin@2026!Kukar`); tanpa duplikat; tanpa verifikasi email; tanpa persetujuan admin lain.
- Semua tercatat di audit log (`DB_MIGRATE`, `SUPERADMIN_ENSURE`). Advisory lock mencegah migrasi serentak antar-isolate.

Worker aktif di `https://test-cbt-api.<subdomain>.workers.dev` (lihat output deploy). Cron `*/1 * * * *` juga menjalankan migrasi (bila ada versi baru) dan finalisasi otomatis ujian yang waktunya habis.

### 3. Verifikasi Akun Superadmin di Neon

**Cara paling praktis** — skrip verifikasi all-in-one (cek koneksi, 19 tabel, record
superadmin + hash bcrypt, lalu LOGIN nyata via API produksi):

```bash
cd backend
DATABASE_URL="postgres://…neon.tech/db?sslmode=require" \
API_BASE="https://test-cbt-api.<subdomain>.workers.dev" \
SUPERADMIN_PASSWORD="Admin@2026!Kukar" \
node test/verify-neon.mjs
```

Semua baris harus `PASS` (kredensial hanya dibaca dari environment, tidak pernah dicetak).

Alternatif verifikasi manual — pastikan seeding berjalan (cukup sekali):

```bash
curl -s -X POST "https://test-cbt-api.<subdomain>.workers.dev/api/auth/login" \
  -H "Content-Type: application/json" -H "X-CBT-Client: curl" \
  -d '{"username":"superadmin","password":"Admin@2026!Kukar"}' -i | grep -E "HTTP|set-cookie"
```

Hasil yang benar: `HTTP/2 200` + header `set-cookie: cbt_session=…; HttpOnly; Secure; SameSite=None`.

Cek langsung di Neon SQL Editor:

```sql
SELECT u.username, r.name AS role, u.is_active, u.deleted_at,
       left(u.password_hash, 7) AS hash_prefix      -- harus diawali '$2' (bcrypt)
FROM users u JOIN roles r ON r.id = u.role_id
WHERE lower(u.username) = 'superadmin';
```

> **Rekomendasi keamanan:** setelah login pertama, ganti password melalui menu *Akun Superadmin → Reset PW*, lalu set `SUPERADMIN_ENFORCE_CREDENTIALS = "false"` di `wrangler.toml` dan deploy ulang agar password baru Anda tidak di-reset otomatis oleh migrasi.

Endpoint `POST /api/setup/bootstrap` (dengan `BOOTSTRAP_SECRET`) tetap tersedia sebagai alat operasional, namun **tidak lagi diperlukan** karena seeding otomatis; endpoint menolak membuat duplikat (409).

**Fallback (hanya bila migrasi Worker tidak dapat dijalankan):** `database/seed-superadmin.sql` membuat akun superadmin langsung dari Neon SQL Editor — SQL murni, idempoten (tidak pernah menimpa akun yang sudah ada), password di-hash bcrypt pgcrypto `gen_salt('bf',11)` persis metode backend. Validasi otomatis: `node backend/test/check-seed-sql.mjs` (7 cek, semuanya lulus).

## 4. Frontend — GitHub Pages (hosting tetap)

Struktur frontend berada di **root repositori**: satu file `index.html` + aset terpisah (`assets/css/style.css`, `assets/js/app.js`, `assets/images/`).

1. Repository GitHub yang sama: pastikan `index.html`, `assets/`, `backend/`, `database/`, `templates/`, `docs/` berada di root (sudah demikian di repositori ini).
2. **Penting:** `assets/js/app.js` baris atas:
   ```js
   const API_BASE = 'https://test-cbt-api.<subdomain>.workers.dev';
   ```
3. GitHub → Settings → Pages → Source: **Deploy from a branch**, branch `main`, folder **`/ (root)`** → Save. URL aplikasi **tidak berubah** (jika sebelumnya Pages menayangkan folder lain seperti `/frontend` atau `/docs`, cukup alihkan ke `/ (root)` — satu-satunya penyesuaian setelan, bukan penggantian hosting).
4. Pastikan `ALLOWED_ORIGIN` di Worker = origin GitHub Pages persis (untuk cookie kredensial), lalu `npx wrangler deploy`.

Catatan penting migrasi ini:

- **localStorage & sessionStorage sepenuhnya tidak dipakai** — seluruh data tersimpan di Neon melalui backend.
- Sesi login memakai **cookie HttpOnly+Secure+SameSite=None** yang di-set server (`cbt_session`, kedaluwarsa 12 jam, disimpan sebagai SHA-256 di tabel `sessions`); token tidak pernah berada di JavaScript.
- Setiap request mutasi (POST/PUT/DELETE) wajib membawa header `X-CBT-Client` (dikirim otomatis oleh `script.js`) sebagai proteksi CSRF; API client manual (curl) juga harus menyertakannya.

## 5. Uji Cepat Pasca-Instalasi

1. Buka aplikasi → splash 3 detik → login `superadmin` dengan password awal → Dashboard terisi.
2. Buat formasi → impor soal (20+ umum, 100+ khusus formasi) → buat peserta → buat paket (ACAK) → **Kunci** → buat jadwal AKTIF → login peserta → MULAI UJIAN.

## 6. Pengembangan & Pengujian Lokal

```bash
cd backend
npm install
npm test              # 152 pengujian E2E (database kosong → migrasi otomatis → alur lengkap)
node test/preview-server.mjs
# http://localhost:8787 — frontend + API + data contoh
# login contoh: superadmin / Admin@2026!Kukar — peserta001 / Peserta#2026
```

`test/preview-server.mjs` menjalankan **kode Worker produksi yang sama** di atas PostgreSQL lokal (PGlite/WASM), dimulai dari database kosong sehingga jalur migrasi + seeding yang diuji identik dengan produksi.

## 7. Pemecahan Masalah

| Gejala | Penyebab & Solusi |
|---|---|
| `DATABASE_URL belum dikonfigurasi` | `npx wrangler secret put DATABASE_URL`. |
| Login gagal semua / `crypt() tidak tersedia` | pgcrypto tidak aktif di Neon — jalankan `CREATE EXTENSION IF NOT EXISTS pgcrypto;` di SQL Editor. |
| Cookie tidak terkirim dari browser | `ALLOWED_ORIGIN` bukan origin GitHub Pages persis (cookie kredensial menolak `*`). |
| `CSRF_REQUIRED` saat memakai curl | Tambahkan header `-H "X-CBT-Client: curl"` pada POST/PUT/DELETE. |
| Password superadmin kembali ke nilai awal | `SUPERADMIN_ENFORCE_CREDENTIALS` masih `"true"` — ganti password lalu set `"false"` + deploy ulang. |
| CORS error di console | Origin GitHub Pages tidak cocok dengan `ALLOWED_ORIGIN`. |
| Jam jadwal tergeser | `TZ_OFFSET_MINUTES=480` dan input jadwal memakai jam WITA. |
| `BANK_INSUFFICIENT` saat membuat paket | Bank umum < 20 aktif atau khusus formasi < 100 aktif. |
| `Paket soal belum ditetapkan` | Kunci paket di menu Paket Soal sebelum jadwal dimulai. |
| Nilai tidak muncul ke peserta | Aktifkan `show_score_to_participant` (global atau override jadwal). |

## 8. Keamanan Operasional

- Kredensial database & password awal hanya di **Cloudflare secrets** — tidak di frontend/git.
- Password bcrypt (pgcrypto) di dalam PostgreSQL; token sesi disimpan sebagai SHA-256; kedaluwarsa 12 jam; reset password mencabut seluruh sesi.
- Cookie `HttpOnly; Secure; SameSite=None` + proteksi CSRF (header kustom) + validasi Origin + rate limiting (login 10/5 menit per IP+username; global 1500/menit per IP untuk mengakomodasi NAT sekolah).
- Kunci jawaban **tidak pernah dikirim** ke browser peserta (terverifikasi pengujian E2E).
- Audit log menyeluruh; backup berkala via **Dashboard → Backup Data (JSON)** dan export CSV.
