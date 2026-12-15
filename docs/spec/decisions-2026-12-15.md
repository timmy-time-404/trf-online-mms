# Keputusan pemilik proyek — 15 Desember 2026

Keputusan sesi persiapan penggunaan nyata. Daftar PIC resmi belum ditetapkan dan tidak boleh ditebak dari jabatan atau relasi supervisor.

| Topik | Keputusan |
|---|---|
| Acuan Employee | File HR terbaru menjadi acuan. Employee ID menjadi kunci pencocokan; ketidakhadiran pada file tidak otomatis berarti nonaktif atau dihapus. Password lama dipertahankan; password awal akun Employee baru tetap Employee ID. |
| Roster | Kolom `roster_code` yang disediakan sumber mengalahkan pemetaan grade D18. Kolom roster eksplisit yang kosong/tidak valid harus diperbaiki, bukan diam-diam diganti hasil grade. Template lama tanpa kolom tersebut tetap dapat memakai D18. |
| SITE dan D1 | SITE resmi boleh diambil dari sumber. Planned D1 dapat menunjuk tanggal sebelumnya atau berikutnya: default-nya disimpan sebagai informasi sumber. Setelah konteksnya dikonfirmasi HR, operator dapat secara eksplisit membentuk jadwal PLANNED; tanggal rencana bukan bukti Actual Site In. D19 tetap berlaku untuk tanggal yang belum tersedia: dilengkapi HR. |
| Status sumber | Status adalah snapshot per tanggal: D23 berarti 23 hari di site; TO/TRO = Travel Out, TI/TRI = Travel In, BT = Business Trip, FB = Field Break, AL = Annual Leave, OS adalah kategori off-site/cuti pada sumber. Simpan tanggal acuan, kode asli dan tanda estimasi; jangan menaikkan hitungan harian atau mengisi kekosongan kalender dengan tebakan. Status OS pada sumber bukan otomatis saldo OS ledger aplikasi. |
| Akun role | Satu PIC memiliki akun Employee untuk pengajuan pribadi dan akun role terpisah untuk tugasnya. Satu akun role dipegang satu PIC; pemiliknya dipetakan dengan relasi akun, bukan ditebak ulang dari username. Akun yang sudah ada tidak dipindahkan ke orang lain, termasuk akun lama yang belum dipetakan: nonaktifkan akun lama dan buat akun baru untuk PIC pengganti agar kredensial dan riwayat tetap terpisah. |
| Pengajuan pribadi | Pemegang akun role tidak boleh memverifikasi, menyetujui, atau memproses TRF pribadinya melalui akun kedua. Tahap tersebut ditangani PIC lain yang berwenang. Tanpa pengganti, pengajuan menunggu; tidak ada skip otomatis. |
| Admin department | Setiap department memiliki Admin dan HOD. Khusus Earthworks terdapat dua Admin dengan PIC berbeda; antrean bersama dan satu verifikasi cukup. Nama penugasannya masih menunggu pihak perusahaan. HR, PM, GA mencakup lintas department. |

Sinkronisasi sumber hanya mengoreksi roster awal yang belum mempunyai cycle/TRF/OS. Riwayat operasional yang sudah berjalan harus disesuaikan melalui Employee Management. Raw status dan tanggal sumber tetap memerlukan konfirmasi HR sebelum dipakai sebagai keadaan aktual.
