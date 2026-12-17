# PANDUAN SUPERADMIN — TEST-CBT

Panduan operasional lengkap untuk pengelola (Superadmin) platform CBT Seleksi Tenaga Medis dan Tenaga Kesehatan Kabupaten Kutai Kartanegara.

---

## 1. Masuk ke Panel

1. Buka alaman frontend (GitHub Pages Anda) → splash 3 detik → halaman login.
2. Masukkan username & password superadmin. Akun **`superadmin`** di-seed otomatis ke database Neon oleh migrasi backend dengan password awal **`Admin@2026!Kukar`** (di-set via secret `SUPERADMIN_PASSWORD` saat deploy).
3. Setelah login pertama, **segera ganti password**: menu *Akun Superadmin → Reset PW* pada akun Anda sendiri, lalu minta operator deployment menyetel `SUPERADMIN_ENFORCE_CREDENTIALS = "false"` di `wrangler.toml` dan deploy ulang — agar password baru Anda tidak disinkronkan ulang ke nilai awal oleh migrasi.
4. Anda masuk ke **Panel Superadmin** dengan menu sidebar:

| Grup | Menu |
|---|---|
| Utama | Dashboard Utama, Monitoring CBT |
| Data & Akun | Akun Peserta, Formasi, Akun Superadmin |
| Bank Soal | Soal Umum, Soal Khusus Formasi, Paket Soal Peserta |
| Pelaksanaan | Jadwal & Durasi CBT, Hasil & Penilaian |
| Sistem | Pengaturan Sistem, Audit Log |

---

## 2. Urutan Kerja Menyiapkan Ujian (Checklist)

```
1. Formasi  →  2. Bank Soal (20 umum + 100 khusus/formasi, aktif)
        →  3. Akun Peserta  →  4. Paket Soal (atur + KUNCI)
        →  5. Jadwal CBT (AKTIF)  →  6. Buka Periode Ujian
        →  7. Pelaksanaan + Monitoring  →  8. Rekap Hasil & Export
```

---

## 3. Manajemen Formasi

- **Tambah:** klik *+ Tambah Formasi* → isi Kode (mis. `DOKUM`), Nama (`Dokter Umum`), Kategori (Tenaga Medis / Tenaga Kesehatan).
- Sistem otomatis membuat **kategori soal khusus** untuk formasi baru.
- Kolom *Peserta* dan *Soal Khusus (aktif)* menampilkan jumlah per formasi — pastikan soal khusus ≥ 100 sebelum paket dibuat.
- Formasi yang sudah dipakai peserta/soal **tidak dapat dihapus** (soft-protect); gunakan *Nonaktifkan*.
- Kode formasi juga dipakai pada CSV impor (`formasi`).

## 4. Bank Soal

### Soal Umum (menu *Soal Umum*)
- Dipakai **20 soal** untuk setiap peserta. Sediakan minimal 20+ soal aktif.
- **Tambah:** klik *+ Tambah Soal* → isi pertanyaan, 5 pilihan (A–E), **tandai radio pada pilihan kunci**, tingkat kesulitan, pembahasan (opsional), gambar soal (opsional: URL atau unggah).
- **Impor massal:** klik *⬆ Impor CSV* → *Unduh Template* → isi → unggah. Validasi bersifat **all-or-nothing**: jika satu baris salah, seluruh impor ditolak dan daftar kesalahan per baris ditampilkan.
- **Status aktif/nonaktif** dapat diubah per soal; soal yang sudah masuk paket terkunci/snapshot tidak bisa dihapus/nonaktifkan (terlindungi sistem).

### Soal Khusus Formasi (menu *Soal Khusus Formasi*)
- Sama dengan soal umum, tetapi **wajib memilih formasi**; dipakai **100 soal** per peserta.
- Gunakan filter Formasi + kolom jumlah pada dropdown untuk memantau ketersediaan bank.

### Tips gambar soal
- URL gambar publik (https) atau unggah langsung (otomatis dikompres ≤ ~240 KB).
- Gambar tersimpan di database dan ikut ke snapshot peserta.

## 5. Akun Peserta

- **Tambah:** *+ Tambah Peserta* → lengkapi biodata (nama, NIK 16 digit, nomor registrasi, TTL, jenis kelamin, profesi, **formasi**, unit, HP, email), username + password, **foto profil** (otomatis dikompres ke rasio 3:4), status AKTIF.
- **Impor massal:** *⬆ Impor CSV* → unduh template → isi → unggah (validasi NIK/username/no. registrasi duplikat).
- **Export:** *⬇ Export CSV* menghasilkan `data-peserta-testcbt.csv` (Excel-ready, pemisah titik-koma).
- **Filter & pencarian:** cari nama/NIK/no. registrasi/username; filter formasi, status akun, dan **Status CBT** (Belum Dijadwalkan … Waktu Habis).
- **Reset PW:** mengganti password peserta dan **mencabut seluruh sesi login** peserta tersebut.
- **Nonaktifkan:** peserta tidak bisa login; sesi aktif langsung dicabut.
- **Detail:** menampilkan biodata + riwayat ujian + status paket.
- **Hapus:** soft delete; riwayat ujian historis tetap tersimpan di database.

## 6. Paket Soal Peserta (20 + 100 = 120)

> Aturan tetap: **tepat 20 soal umum + 100 soal khusus sesuai formasi = 120 soal**, tanpa duplikat, semua aktif. Tombol simpan/kunci akan menolak bila tidak memenuhi.

- Menu *Paket Soal Peserta* memuat seluruh peserta aktif beserta chip komposisi (`20/20 umum`, `100/100 khusus`, `120/120 total`) — **hijau** = sah.
- **Atur Soal** → dua mode:
  - **ACAK:** sistem memilih acak dari bank soal aktif (wajib bank umum ≥ 20 dan khusus formasi ≥ 100).
  - **MANUAL:** centang soal satu per satu (pencarian tersedia); jumlah terpilih tampil pada counter.
- **Kunci Paket:** mengunci paket dan membuat **snapshot permanen** — bila peserta sudah terjadwal, snapshot 120 soal (urutan + pilihan teracak + kunci) dibuat saat itu; perubahan bank soal setelahnya tidak mengubah soal peserta.
- **Buka Kunci:** hanya dapat dilakukan sebelum peserta memulai ujian.
- **⚡ Generate Massal per Formasi:** membuat & mengunci paket acak untuk semua peserta aktif formasi sekaligus; laporan sukses/gagal per peserta ditampilkan.

## 7. Jadwal & Durasi CBT

- **Buat Jadwal:**
  - Judul, keterangan, tanggal, **jam mulai & batas akhir (WITA)**, durasi menit.
  - Deadline peserta = `jam mulai ujian + durasi`, dibatasi maksimum oleh **batas akhir** (peserta yang mulai terlambat tidak mendapat waktu melebihi jendela).
  - **Target:** *Kolektif* (seluruh peserta aktif satu formasi) atau *Individual* (pilih peserta, ada pencarian).
  - **Pengaturan opsional per jadwal** (kosongkan = ikuti global): soal acak, boleh kembali ke soal sebelumnya, boleh menandai soal, nilai ke peserta, status kelulusan ke peserta.
  - Status: **DRAF** (belum bisa diakses) atau **AKTIF**.
- Sistem **menolak jadwal yang beriraman** (overlap) bagi peserta yang sama pada jadwal AKTIF lain (`SCHEDULE_CONFLICT`).
- Jadwal hanya dapat diedit **sebelum ada peserta yang memulai**; setelah itu gunakan pembatalan (dengan alasan) untuk jadwal yang belum dimulai.
- Mendukung **beberapa sesi** (peserta bisa mengikuti ujian di jadwal berbeda secara historis).

## 8. Monitoring CBT (Real-time)

- Diperbarui otomatis tiap 10 detik: daftar peserta **sedang ujian** (foto, formasi, jadwal, jam mulai, **sisa waktu live**, progres terjawab/120, **sinkron terakhir**, status warna).
- Status warna: abu-abu belum mulai · biru berlangsung · hijau selesai · merah waktu habis · **kuning** = koneksi bermasalah (sinkronisasi tertunda > 40 detik).
- Bagian *Selesai Terbaru* menampilkan hasil masuk bersama waktunya.
- Superadmin **hanya melihat** — tidak dapat mengubah jawaban peserta.

## 9. Hasil & Penilaian

- Penilaian otomatis saat peserta menyelesaikan ujian / waktu habis:
  - Mode **SIMPLE** (default): `Nilai = benar ÷ 120 × 100`.
  - Mode **WEIGHTED**: `Nilai = (benarU×wU + benarK×wK) ÷ (20×wU + 100×wK) × 100`.
  - Tersimpan juga: nilai umum (benarU/20×100) dan nilai khusus (benarK/100×100), jumlah salah & kosong, waktu mulai/selesai, durasi, alasan finalisasi (PESERTA/WAKTU_HABIS).
- **Detail Jawaban:** tabel 120 soal — jawaban peserta vs kunci, penanda benar/salah/kosong, tanda tinjau — dapat dicetak.
- **Export CSV** (`rekap-hasil-testcbt.csv`) dan **🖨 Cetak Laporan** (simpan sebagai PDF lewat dialog cetak browser).

## 10. Pengaturan Sistem

| Pengaturan | Efek |
|---|---|
| **Buka Periode Ujian** | Saklar global: saat NONAKTIF tidak ada peserta yang bisa memulai ujian di mana pun. |
| Rumus penilaian | SIMPLE / WEIGHTED + bobot umum & khusus. |
| Nilai ambang lulus | Dipakai untuk status LULUS/TIDAK LULUS (bila ditampilkan). |
| Default jadwal | Acak soal, kembali ke soal, tandai soal, tampilkan nilai, tampilkan kelulusan. |

Perubahan pengaturan tercatat di Audit Log.

## 11. Akun Superadmin & Audit

- **Akun Superadmin:** tambah/edit/hapus akun pengelola, reset password. Sistem mencegah menonaktifkan akun sendiri dan mencegah sisa nol superadmin aktif.
- **Audit Log:** jejak seluruh aktivitas — login (ok/gagal), CRUD data, impor, paket, jadwal, mulai/simpan jawaban/finalisasi ujian, perubahan pengaturan, export/backup — dengan waktu (WITA), aktor, objek, IP, dan detail JSON. Gunakan filter aktivitas/pencarian.

## 12. Backup

- **Dashboard Utama → ⬇ Backup Data (JSON):** unduh salinan seluruh tabel utama.
- Export CSV peserta & hasil untuk kebutuhan administrasi.
- Cadangkan pula di sisi Neon (Console Neon → branch → point-in-time restore tersedia pada plan berbayar).

## 13. Menutup / Membuka Periode Ujian

- Sebelum sesi: pastikan *Buka Periode Ujian* = AKTIF dan jadwal berstatus AKTIF.
- Menunda/menghentikan darurat: matikan saklar global — peserta yang **sedang** ujian tetap dapat menyelesaikan waktu berjalan, namun tidak ada peserta baru yang bisa memulai.
- Setelah semua selesai: jadwal dapat diubah status ke SELESAI untuk arsip.
