# Changelog

Perubahan yang terlihat oleh pengguna dan operator, terbaru di atas. Setiap rilis ke production diberi tag `v-YYYYMMDDHHMM-<sha>` oleh workflow Deploy. Entri ditulis di PR yang membuat perubahannya, di bawah **Belum dirilis**, lalu dipindah ke bagian rilis saat PR rilis `dev` → `main` dibuat.

## Belum dirilis

### Ditambahkan
- Pembuatan TRF anti-dobel: double click atau retry jaringan tidak lagi membuat dua TRF (#35).
- Jejak audit perubahan user, karyawan, dan hotel (#35).
- `/api/health/ready` untuk mengecek koneksi database (#35).
- Log API berformat JSON dengan Request ID di setiap respons, serta pencatatan error dari browser (#40, #41).
- Runbook operasional dan checklist rilis (`docs/runbook.md`) (#43).
- Laporan Lead Time di menu **Laporan Lead Time** (HR, PM, SUPER_ADMIN): lead time per TRF dan per tahap dalam hari kerja WITA, target 4 hari, dan ekspor Excel (#46).
- Verifikasi nomor WhatsApp dengan kode OTP saat login pertama dan saat nomor diubah. Aktif hanya dengan `PHONE_VERIFICATION=required` (#49).
- `WA_MODE=all` untuk mengirim WhatsApp ke semua karyawan di production. Default tetap `allowlist` (#44).
- Kotak **Attention** di form TRF baru dan Edit TRF, berisi 5 ketentuan perjalanan dalam bahasa Inggris dan Indonesia (#182).
- Peta dan statistik **Point of Hire** di Dashboard untuk HR, PM, GA, HOD, dan SUPER_ADMIN. HOD hanya melihat department-nya sendiri (#183).
- Filter role di halaman **Super Admin** dan **User Management**, lengkap dengan jumlah akun per role. Di User Management filter ini bisa digabung dengan pencarian dan status.
- Skrip reset go-live (`deploy/golive-reset.sh`) untuk mengosongkan database UAT menjadi production, dengan langkah go-live dan target pemulihan di `docs/deployment.md` (#47).

### Diubah
- Link dokumen WhatsApp berlaku 72 jam (sebelumnya 7 hari), dan otomatis tidak berlaku setelah GA mengganti dokumennya (#35).
- Isian form TRF baru tidak hilang saat sesi habis, dan setelah login pengguna kembali ke halaman terakhir (#38).
- Pesan aplikasi seragam dalam bahasa Indonesia (#39).
- Halaman yang error tidak lagi menutup menu. Pesan error membedakan koneksi putus, akses ditolak, dan server bermasalah (#41).
- Rilis ke production menunggu tes integrasi database (#42).
- Daftar TRF menampilkan TRF selesai dari 12 bulan terakhir, dengan pilihan **Semua waktu**. TRF yang masih berjalan selalu tampil. Halaman detail TRF menampilkan "TRF tidak ditemukan", bukan "Loading" selamanya (#45).
- Password awal karyawan adalah tanggal lahir (`DDMMYYYY`), yang wajib diganti saat login pertama. Form karyawan meminta tanggal lahir (#48).
- Satu email boleh dipakai beberapa akun. Username tetap unik dan tetap dipakai untuk login (#50).

### Diperbaiki
- Halaman Employees menampilkan dan mencari semua karyawan. Sebelumnya hanya 1.000 nama pertama yang dimuat, dan angka Active account ikut terpotong. Daftar kini 50 baris per halaman. Pilihan karyawan di penyesuaian OS juga tidak lagi dibatasi 1.000.

### Keamanan
- Database menolak TRF tanpa karyawan yang valid, role yang tidak dikenal, dan penghapusan TRF selain draft. Fungsi database tidak lagi berjalan dengan hak superuser (#35).
- Tombol ikon memiliki label untuk screen reader (#37).
- Password awal yang tidak dipakai selama 7 hari tidak berlaku lagi, dan HR harus melakukan reset (#48).
- Nomor HP pribadi dihapus dari `deploy/.env.example` (#44).

## v-202611260135-c7c9e93 — 26 November 2026 (#34)

### Ditambahkan
- Backup harian terenkripsi ke Backblaze B2, dengan uji restore. Timer dimatikan sampai go-live.

### Keamanan
- Origin hanya menerima koneksi dari Cloudflare.
- User dengan password sementara hanya bisa mengakses halaman ganti password.
- Log container disimpan 30 hari. Image 5 rilis terakhir disimpan untuk rollback.

## v-202611252232-57bb37e — 25 November 2026 (#31)

### Ditambahkan
- Satu periode cuti hanya bisa dikonversi menjadi OS sekali (D16).

### Diperbaiki
- Nomor TRF tidak lagi bentrok saat banyak TRF dibuat di hari yang sama.

### Keamanan
- Ekspor PDF tidak bisa lagi dipakai untuk menjalankan skrip (stored XSS). Content-Security-Policy ketat.
- Batas percobaan login per IP. Batas waktu query database.
