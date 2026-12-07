# Runbook operasional

Panduan untuk menjalankan TRF Online MMS di production: rilis, menangani insiden, dan permintaan bantuan pengguna. Detail instalasi dan backup ada di [deployment.md](deployment.md).

Semua perintah dijalankan di VPS lewat SSH dengan akun admin (bukan root). Alamat VPS dan nama akun sengaja tidak ditulis di sini, karena repo ini publik.

```bash
cd /opt/trf-dev/foundation
FULL="sudo docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml"
LOGS="sudo journalctl CONTAINER_NAME=trf-dev-api-1"
```

## Checklist rilis

Rilis normal: PR ke `dev` → review → PR rilis `dev` → `main` → merge → workflow **Deploy** → approve di environment `production`.

### Pemulihan rilis gagal

`release.sh` menyimpan dump database dan arsip source lama di direktori backup **di luar root source**, lalu mengekstrak kandidat ke staging sebelum mengganti source. Tag baru hanya ditulis setelah build, migrasi dan provisioning berhasil. Gunakan tag baru untuk setiap rilis agar image rollback tidak tertimpa.

Tag tersimpan di `deploy/.env` dan argumen CLI menjadi acuan; `RELEASE_TAG` dari shell pemanggil diabaikan agar tidak menimpa keputusan rilis/pemulihan.

Jika ekstraksi, penggantian source, build, migrasi, provisioning, startup, readiness atau restart gateway gagal, skrip keluar nonzero dan mencoba memulihkan source/tag lama. Jika aktivasi sudah dicoba, container lama dijalankan kembali dengan image yang tersedia, tanpa rebuild/pull, dan gateway direstart. `.env`, `deploy/.env`, `deploy/secrets`, `.git`, `.dev` dan `node_modules` dipertahankan; jangan menyimpan data bisnis lain di root source. Data bisnis harus berada di volume yang dikonfigurasi.

Jika log menyebut migrasi/provisioning mungkin mengubah database:

1. Jangan menjalankan `pg_restore` otomatis: skema bersifat forward-only dan dump lama dapat membuang transaksi baru.
2. Catat fase gagal, tag lama/baru, path arsip source dan dump yang dicetak skrip. Periksa log migrasi dan grant runtime, kemudian pastikan kode lama kompatibel dengan skema saat ini.
3. Bila readiness atau pemulihan source/container lama juga gagal, batasi trafik dan lakukan intervensi operator. Pulihkan source dari arsip yang dicetak sebelum menjalankan Compose lagi; jika `RELEASE_TAG` gagal dipulihkan, betulkan tag tersebut lebih dulu.
4. Utamakan perbaikan migrasi/grant ke depan. Restore database hanya sebagai prosedur insiden data dengan downtime dan persetujuan kehilangan data, mengikuti bagian insiden di bawah.

Tes lokal/CI untuk jalur ini: `sh deploy/release.test.sh`; seluruh layanan eksternal memakai stub dan arsip/source disposable.

Rollback manual memeriksa image API dan web target sebelum mengubah tag. Jika aktivasi atau readiness tag target gagal, skrip mencoba mengembalikan tag dan runtime sebelumnya tanpa mengubah database. Bila pemulihan itu juga gagal, perintah keluar nonzero dan meminta intervensi operator: cocokkan `RELEASE_TAG` di `deploy/.env` dengan container yang benar-benar berjalan, periksa log Compose dan `/api/health/ready`, lalu pulihkan image yang kompatibel dengan skema saat ini. Jangan menganggap pesan kegagalan rollback sebagai bukti bahwa runtime lama sudah aktif.

### Sebelum merge ke `main`
- [ ] Semua PR yang masuk sudah direview dan CI-nya hijau, termasuk job `containers` (migrasi, `verify-schema.sql`, tes integrasi PostgreSQL).
- [ ] Ada migrasi baru? Pastikan sifatnya *additive* (tambah tabel, kolom, index, atau constraint). Kalau migrasi menghapus atau mengubah data, rollback image saja tidak cukup, jadi rencanakan restore (lihat insiden "Data rusak").
- [ ] Constraint baru sudah dicek terhadap data production (misalnya menghitung baris yang akan melanggar) sebelum PR di-merge.
- [ ] `CHANGELOG.md` sudah berisi entri untuk rilis ini.
- [ ] Pilih waktu sepi. Semua container dibuat ulang, jadi aplikasi down beberapa detik.

### Saat deploy
- [ ] Run **Deploy** menjalankan `check` dan `containers` sampai hijau, lalu meminta approval.
- [ ] Setelah approve, step **Public health check** harus hijau pada `/api/health/ready`. Catat tag rilis di Step Summary.

### Setelah deploy (15 menit pertama)
- [ ] `curl -s https://meong-mms.org/api/health/ready` menjawab `{"status":"ok"}`.
- [ ] Login, buka daftar TRF, lalu buka satu detail TRF.
- [ ] Tidak ada error baru: `$LOGS --since "15 min ago" | grep '"level":"error"'`.
- [ ] Kabari pengguna kalau ada perubahan yang terlihat.

### Pemicu rollback
Rollback langsung, tanpa debugging di production, bila salah satu ini terjadi:
- Login atau pembuatan TRF gagal untuk pengguna mana pun.
- `/api/health/ready` tidak `ok` lebih dari 2 menit.
- Lebih dari 5 error 5xx per menit di log yang tidak ada sebelum rilis.

Caranya: Actions → **Deploy** → Run workflow → `rollback_to` diisi tag rilis sebelumnya. Image 5 rilis terakhir tetap tersimpan.

## Insiden

| Gejala | Langkah |
|---|---|
| UptimeRobot merah, situs tidak bisa dibuka | 1) Cek status Cloudflare (error 52x berarti masalahnya di origin). 2) `$FULL ps` untuk melihat container yang tidak `healthy`. 3) `$LOGS --since "30 min ago" \| tail -50`. 4) `df -h` dan `free -m`. 5) `$FULL up -d --wait` |
| `/health` ok tapi `/health/ready` 503 | API hidup tetapi koneksi role runtime, grant SELECT, atau kolom inti database gagal. Cek `$FULL ps db` dan log API/database; periksa disk, memori, migrasi, serta grant. |
| Pengguna melaporkan error | Minta **Request ID** (header `X-Request-Id`, terlihat di DevTools → Network), lalu jalankan `$LOGS --since today \| grep <requestId>`. Baris itu memuat route, status, dan kode error |
| Halaman blank atau "Halaman ini gagal dimuat" | `$LOGS --since today \| grep '"source":"client"'` menampilkan pesan dan stack dari browser |
| Rilis baru rusak | Rollback (lihat di atas). Aman selama migrasi rilis itu additive |
| Data rusak atau migrasi salah | 1) `$FULL stop api gateway`. 2) Ambil dump keadaan sekarang untuk forensik. 3) Pulihkan dari `pre-<tag>.dump` atau dari restic ([deployment.md](deployment.md#backup-offsite)). 4) Rollback image ke tag yang cocok. 5) Nyalakan, cek, lalu umumkan rentang data yang hilang |
| Disk penuh | `sudo docker system df`, `sudo docker builder prune -f`, lalu hapus dump lama di `/opt/trf-dev/backups` |
| WhatsApp tidak terkirim | Cek `notification_outbox`: baris `PENDING`/`FAILED` dan kolom `last_error`. Cek saldo dan device Fonnte. Notifikasi in-app tetap jalan |
| Secret bocor | Rotasi secret itu ([deployment.md](deployment.md)). Kunci deploy: hapus dari `authorized_keys`, buat yang baru, perbarui secret environment `production`. Signing key dokumen: ganti, maka link dokumen lama tidak berlaku lagi |
| VPS hilang | VPS baru → hardening → Docker → ekstrak rilis terakhir `main` → `restic restore` (dump, documents, `.env`, secrets) → `pg_restore` → `up` → ubah DNS di Cloudflare → perbarui `DEPLOY_HOST` dan `DEPLOY_KNOWN_HOSTS`. Kalau VPS dibobol, rotasi **semua** secret |

## Permintaan bantuan pengguna

| Permintaan | Siapa | Cara |
|---|---|---|
| Lupa password | HR atau SUPER_ADMIN | Employee Management → **Reset password**. Password sementara diberikan langsung ke karyawan (jangan lewat grup chat), dan wajib diganti saat login |
| Akun terkunci setelah salah password | — | Terbuka sendiri 15 menit setelah percobaan gagal terakhir (maksimal 10 percobaan per 15 menit) |
| Karyawan keluar | HR | Nonaktifkan akun dan data karyawan. Sesi aktifnya langsung dicabut |
| TRF tertahan dan tidak ada approver | SUPER_ADMIN | Daftar TRF menampilkan `blockedBy`. Aktifkan atau buat user dengan peran tahap itu (HOD harus satu department) |
| TRF salah dan sudah disubmit | Pemilik TRF | **Batalkan TRF** dengan alasan, lalu buat TRF baru. Hanya draft yang bisa dihapus |
