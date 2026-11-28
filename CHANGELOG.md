# Changelog

Perubahan yang terlihat oleh pengguna dan operator, terbaru di atas. Setiap rilis ke production diberi tag `v-YYYYMMDDHHMM-<sha>` oleh workflow Deploy. Entri ditulis di PR yang membuat perubahannya, di bawah **Belum dirilis**, lalu dipindah ke bagian rilis saat PR rilis `dev` → `main` dibuat.

## Belum dirilis

### Ditambahkan
- Pembuatan TRF anti-dobel: double click atau retry jaringan tidak lagi membuat dua TRF (#35).
- Jejak audit perubahan user, karyawan, dan hotel (#35).
- `/api/health/ready` untuk mengecek koneksi database (#35).
- Log API berformat JSON dengan Request ID di setiap respons, serta pencatatan error dari browser (#40, #41).
- Runbook operasional dan checklist rilis (`docs/runbook.md`).

### Diubah
- Link dokumen WhatsApp berlaku 72 jam (sebelumnya 7 hari), dan otomatis tidak berlaku setelah GA mengganti dokumennya (#35).
- Isian form TRF baru tidak hilang saat sesi habis, dan setelah login pengguna kembali ke halaman terakhir (#38).
- Pesan aplikasi seragam dalam bahasa Indonesia (#39).
- Halaman yang error tidak lagi menutup menu. Pesan error membedakan koneksi putus, akses ditolak, dan server bermasalah (#41).
- Rilis ke production menunggu tes integrasi database (#42).

### Keamanan
- Database menolak TRF tanpa karyawan yang valid, role yang tidak dikenal, dan penghapusan TRF selain draft. Fungsi database tidak lagi berjalan dengan hak superuser (#35).
- Tombol ikon memiliki label untuk screen reader (#37).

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
