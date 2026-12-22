# Keputusan pemilik — 22 Desember 2026

## Pengaturan Super Admin

Pemilik meminta hal operasional yang berulang kali dikerjakan developer dipindahkan ke aplikasi. Halaman `/settings` hanya untuk SUPER_ADMIN.

| Pengaturan | Perilaku |
|---|---|
| Masa berlaku password awal | 1–30 hari, default 7 (mengganti angka tetap pada Q3b/D17). Dihitung sejak password dibuat, jadi perubahan juga berlaku untuk password yang sudah dibagikan. |
| Mulai ulang masa berlaku | Menghitung ulang dari sekarang untuk semua akun aktif yang belum mengganti password awal. Password tidak berubah. |
| Akun demo | Membuat atau mengaktifkan ulang enam akun (EMPLOYEE, ADMIN_DEPT, HOD, HR, PM, GA) milik satu employee demo. Password acak, ditampilkan sekali. |
| Hapus akun demo | Akun tanpa riwayat dihapus. Akun yang pernah memproses data dinonaktifkan supaya riwayat TRF tetap menunjukkan siapa yang menyetujui. |
| Pesan WhatsApp | 50 pesan terakhir dan tombol kirim ulang. Setelah gagal, hanya bagian yang belum diterima Fonnte yang dikirim. |
| Reset password akun role | Di User Management. Password karyawan tetap direset HR di halaman Employees. |

Sengaja tidak dijadikan pengaturan: verifikasi nomor WhatsApp, mode pengiriman WhatsApp, token, dan batas percobaan login. Mengubahnya melemahkan keamanan seluruh sistem, jadi tetap lewat konfigurasi server. Pilihan lumpsum dan target lead time belum pernah diminta berubah.

## Ancaman yang diperiksa

| Risiko | Pengaman |
|---|---|
| Role lain memanggil API pengaturan | API menolak selain SUPER_ADMIN; fungsi database memeriksa peran pelaku sekali lagi. |
| Fungsi hapus dipakai pada akun asli | Hanya baris bertanda `is_demo` yang diproses. Login aplikasi tidak punya izin menulis tanda itu atau menghapus akun. |
| Akun demo dijadikan Super Admin | Ditolak API dan constraint `users_demo_not_admin_check`. |
| Password demo ditebak | Password acak. Akun demo bisa membuka data karyawan asli, jadi hapus setelah demo selesai. |
| Kode verifikasi bocor lewat daftar pesan | Pesan verifikasi tidak ditampilkan dan tidak bisa dikirim ulang; nomor penerima disamarkan. |
| Perubahan disangkal | Setiap perubahan masuk `admin_audit` dalam transaksi yang sama, tanpa password. |
