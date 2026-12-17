# PANDUAN PESERTA — TEST-CBT

Panduan mengikuti Computer Based Test (CBT) Seleksi Tenaga Medis dan Tenaga Kesehatan Pemerintah Kabupaten Kutai Kartanegara.

---

## 1. Akun Anda

- Username dan password **dibuat oleh panitia** — tidak tersedia pendaftaran mandiri.
- Jika lupa password atau terkunci, hubungi panitia/operator CBT (username Anda di-reset oleh panitia).
- Akun Anda berisi data diri, formasi yang dilamar, dan jadwal ujian. Periksa kebenaran data di dashboard; bila ada kesalahan biodata, laporkan ke panitia (peserta tidak dapat mengubah data).

## 2. Masuk ke Sistem

1. Buka alamat CBT dari panitia. Halaman pembuka (logo TEST-CBT) tampil 3 detik.
2. Pada halaman **Login**, masukkan **Username** dan **Password**.
3. Gunakan ikon mata di kolom password untuk menampilkan/menyembunyikan password.
4. Bila muncul *"Username atau password salah"*, periksa kembali; setelah beberapa kali gagal, sistem menahan percobaan beberapa menit.

## 3. Dashboard Peserta

Dashboard menampilkan:

- **Foto, nama, nomor registrasi, formasi** yang dilamar, kategori (Tenaga Medis/Kesehatan), dan status akun.
- **Status Ujian**: Belum Dijadwalkan → Terjadwal → Siap Mengikuti Ujian → Sedang Berlangsung → Selesai / Waktu Habis.
- **Jadwal CBT**: tanggal, jam mulai (WITA), jam berakhir (WITA), durasi, jumlah soal (120 = 20 umum + 100 khusus formasi), keterangan, dan status jadwal.
- **Countdown** menuju jam ujian, jika jadwal sudah ditetapkan.
- Tombol **MULAI UJIAN** — aktif hanya ketika: Anda sudah dijadwalkan, waktu sudah memasuki periode pelaksanaan, akun aktif, dan paket soal Anda sudah dikunci panitia. Bila tombol belum aktif, cukup tunggu; halaman memperbarui status secara berkala.

## 4. Memulai & Melanjutkan Ujian

- Klik **MULAI UJIAN** saat periode dibuka. Sistem menyiapkan 120 soal khusus untuk Anda.
- Jika Anda keluar/terputus di tengah ujian, **login kembali dan klik LANJUTKAN UJIAN** — ujian berlanjut dengan **sisa waktu menurut waktu server** (jam perangkat tidak memengaruhi waktu).
- Memuat ulang halaman (refresh) **tidak** mengulang atau menambah waktu; jawaban yang sudah tersimpan otomatis muncul kembali.

## 5. Tampilan Ujian

- **Header**: nama & foto Anda, nama ujian/formasi, jumlah terjawab, indikator koneksi ("Tersinkron"), dan **timer sisa waktu berbasis server**.
- **Area soal**: nomor soal, label Soal Umum/Khusus, pertanyaan, gambar (jika ada), dan pilihan **A–E**.
- **Navigasi nomor 1–120** di panel kanan dengan warna:
  - **Abu-abu** — belum dijawab
  - **Biru** — sudah dijawab
  - **Kuning** — ditandai untuk ditinjau kembali
  - **Hijau** — sudah dijawab dan dikonfirmasi
- Tombol: **Sebelumnya / Berikutnya**, **Tandai untuk Ditinjau** (bintang kuning), dan **Konfirmasi Jawaban** (hijau — menandai soal dianggap final).
- Jika panitia menonaktifkan "kembali ke soal sebelumnya", tombol Sebelumnya dan nomor sebelumnya dinonaktifkan.

## 6. Menjawab & Penyimpanan Otomatis

- Pilih jawaban dengan mengklik pilihan atau menekan tombol keyboard **A–E**; panah kiri/kanan untuk berpindah soal.
- **Setiap jawaban langsung tersimpan ke database server** saat dipilih/diubah — indikator header berubah "Menyinkronkan…" lalu kembali "Tersinkron".
- Bila koneksi internet terputus: banner peringatan muncul, Anda **tetap dapat menjawab**; jawaban disimpan sementara dan **otomatis tersinkron ke server begitu koneksi kembali**.
- Jangan khawatir dengan refresh/sinyal hilang: jawaban terakhir yang berhasil terkirim aman di server dan akan dimuat ulang otomatis.

## 7. Menyelesaikan Ujian

1. Klik **SELESAI UJIAN** (di bawah area soal atau panel kanan).
2. Muncul konfirmasi berisi: jumlah **terjawab**, **belum dijawab**, dan **ditandai**.
3. Pastikan sudah memeriksa soal yang ditandai kuning. Klik **Ya, Selesaikan Ujian**.
4. Jawaban **dikunci** — tidak dapat diubah, dan ujian **tidak dapat diulang**.
5. Anda diarahkan ke halaman **Status Ujian Selesai**:
   - Bila panitia mengaktifkan tampilan nilai: nilai akhir, jumlah benar/salah/kosong, nilai umum & khusus, serta status kelulusan (bila diaktifkan).
   - Bila belum: *"Hasil akan diumumkan oleh panitia sesuai ketentuan."*
6. Kunci jawaban dan hasil diolah oleh sistem berdasarkan waktu server. Jika waktu habis saat Anda masih mengerjakan, sistem otomatis mengakhiri ujian dan **seluruh jawaban yang sudah terkirim tetap diproses**.

## 8. Ketentuan Penting

- Ujian pribadi: jangan membagikan akun/soal; setiap aktivitas tercatat di log sistem.
- Peserta tidak dapat melihat bank soal, kunci jawaban, soal peserta lain, mengubah jadwal, atau mengulang ujian — fitur tersebut memang tidak tersedia untuk peserta.
- Durasi, jumlah soal, dan ketentuan pelaksanaan ditetapkan panitia dan tampil pada dashboard Anda.
- Sampaikan kendala teknis (login, koneksi, data diri) ke operator CBT secepatnya — selama waktu ujian berjalan, sisa waktu Anda tetap dihitung dari server.

## 9. Pertanyaan Cepat

| Situasi | Yang terjadi |
|---|---|
| Koneksi terputus saat ujian | Jawab dulu; otomatis tersinkron saat online kembali. |
| Tidak sengaja menutup browser | Login ulang → LANJUTKAN UJIAN dengan sisa waktu server. |
| Refresh halaman | Ujian lanjut, jawaban & waktu tidak berubah. |
| Waktu habis | Ujian diakhiri otomatis; jawaban terkirim tetap dinilai. |
| Sudah klik Selesai | Jawaban terkunci; tidak dapat diulang; hasil sesuai kebijakan panitia. |
