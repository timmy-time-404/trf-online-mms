# Keputusan pemilik — 16 Desember 2026

## Pengajuan pribadi melalui akun role

Pemilik menetapkan: **“Izinkan pemilik memproses pengajuan sendiri pada tahap role-nya, dengan audit lengkap.”** Keputusan ini menggantikan larangan self-processing pada keputusan 15 Desember.

- Akun Employee tetap digunakan untuk pengajuan pribadi; akun role tetap mempunyai satu PIC Employee aktif.
- Pemegang role boleh memverifikasi, menyetujui, mengedit sesuai kewenangan, atau menjalankan proses GA untuk TRF/Early Recall miliknya sendiri. Role, department, urutan tahap, dokumen wajib, version check dan tanggal aktual tetap diperiksa. Tidak ada tahap dilewati.
- PIC kosong atau tidak aktif tetap ditolak. Akun tidak boleh dipindahkan ke orang lain; pergantian petugas memakai akun baru agar riwayat tiap orang tetap terpisah.
- Riwayat baru menyimpan snapshot user, role, Employee pemilik akun, Employee pemohon, kebijakan yang berlaku, dan penanda self-processing. Early Recall menampilkan penandanya pada riwayat. Pemulihan OS dari RETURNED_TO_SITE juga mencatat pelaku; retry tidak menggandakan audit atau OS.
- Antrean dan notifikasi tahap berikutnya menerima akun role pemilik pengajuan. Notifikasi tetap tidak dikirim ke akun yang baru melakukan tindakan itu sendiri.
- Data dan riwayat lama tidak ditulis ulang. Audit baru mulai berlaku setelah migrasi 0033.

