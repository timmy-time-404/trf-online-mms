# Deployment lingkungan pengembangan

## Status dan batas penggunaan

Konfigurasi `deploy/compose.yaml` menyiapkan PostgreSQL 17, API Hono, dan gateway
Caddy. Image gateway membangun React dengan `VITE_API_BASE_URL=/api`, menyajikan SPA,
dan meneruskan `/api/*` ke Hono pada origin yang sama. Autentikasi serta inti TRF
(daftar/detail, buat, edit, resubmit, hapus DRAFT), serta workflow approval memakai
PostgreSQL. Perubahan workflow, history, dan outbox berada dalam satu transaksi;
outbox belum dikirim. WP3 menambahkan master data, notifikasi in-app milik sendiri,
dan statistik dashboard. Onboarding HR penuh, roster, Early Recall, dan dokumen
masih menunggu paket berikutnya.
Konfigurasi ini hanya untuk pengujian fitur yang telah dimigrasi; bukan bukti paritas seluruh sistem.
Supabase lama tetap tersedia dan tidak diubah oleh konfigurasi ini.

Target saat ini adalah lingkungan uji bersama pada satu VPS. Backup offsite harian
sudah terpasang dan teruji, tetapi timer-nya **dimatikan** atas keputusan pemilik sampai
aplikasi dipakai dengan data asli (lihat [Backup offsite](#backup-offsite)). Gunakan data dummy.

## Backup offsite

Skrip di `deploy/backup/` dipasang di VPS sebagai `/usr/local/sbin/trf-backup` dan
`/usr/local/sbin/trf-restore-test`, dengan unit `trf-backup.service` dan `trf-backup.timer`.

- **Isi backup:** dump `pg_dump -Fc` (dicek dengan `pg_restore -l` sebelum dipakai), volume
  `trf-dev_documents`, `deploy/.env`, dan `deploy/secrets`. Signing key ikut dicadangkan,
  sehingga link dokumen lama tetap valid setelah restore.
- **Tujuan:** restic ke penyimpanan S3-compatible (Backblaze B2). Data dienkripsi di VPS
  sebelum dikirim.
- **Status:** `trf-backup.timer` dimatikan sampai go-live. Nyalakan setelah data asli mulai
  dimasukkan: `sudo systemctl enable --now trf-backup.timer`. Saat itu juga rotasi secret
  lingkungan dev, dan bila perlu hapus snapshot dummy (`restic forget <id> --prune`).
- **Jadwal:** setiap hari pukul 18:00 UTC (02:00 WITA). Retensi 7 harian, 4 mingguan,
  6 bulanan. Setiap Minggu, `restic check` membaca ulang 5% data.
- **Konfigurasi:** `/etc/trf-backup/env` dan `/etc/trf-backup/restic-password`, milik root
  dengan mode 600. Format env ada di kepala `trf-backup.sh`. **Salinan password restic wajib
  disimpan di password manager pemilik, di luar VPS.** Tanpa password itu, backup tidak bisa dibuka.
- **Uji restore:** `sudo /usr/local/sbin/trf-restore-test` memulihkan snapshot terbaru ke
  kontainer PostgreSQL sementara (tanpa jaringan), lalu membandingkan jumlah baris dengan
  database live. Jalankan sebulan sekali dan catat hasilnya.

| Tanggal | Snapshot | Hasil | Waktu restore |
|---|---|---|---|
| 2026-11-25 | 57b97cb7 | trfs/employees/users/migrations sama (27/8/12/11) | 10 detik |

Memulihkan database production setelah insiden:
1. Hentikan `api` dan `gateway`.
2. Pulihkan dump dan volume dokumen dari **snapshot restic yang sama** ke direktori sementara. Gunakan `docker volume inspect trf-dev_documents` untuk memastikan path volume; jangan hanya memulihkan dump.
3. `pg_restore --clean --if-exists -U trf_owner -d trf` dari dump itu, di dalam kontainer `db`. Pulihkan file ke volume dokumen dengan kepemilikan dan permission yang sesuai untuk pengguna API.
4. Periksa seluruh referensi `ga_documents` menggunakan `deploy/backup/verify-documents.mjs` terhadap file hasil restore. Skrip `trf-restore-test.sh` menjalankan pemeriksaan ini pada kontainer disposable: path, keberadaan, ukuran, serta SHA-256 untuk dokumen baru. Dokumen lama tanpa checksum dilaporkan terpisah; metadata tanpa file lokal menyebabkan tes gagal.
5. Nyalakan kembali setelah validasi lulus, lalu jalankan health check.

Dokumen memakai path versi unik dan tidak ditimpa. Penggantian atau penghapusan referensi dari TRF mempertahankan file fisik supaya snapshot database sebelum perubahan tetap dapat dipulihkan. Link lama tetap ditolak oleh pemeriksaan referensi saat ini. File dari transaksi yang gagal juga dapat tertinggal demi menghindari penghapusan setelah hasil commit tidak diketahui. Pantau kapasitas disk; belum ada garbage collection otomatis. Jangan menghapus versi lama tanpa memeriksa keterjangkauannya dari backup yang masih disimpan.

Tes lokal backup: `pnpm test:backup` menguji validator file nyata dan menjalankan skrip shell dengan Docker/restic stub. Bash diperlukan; di Windows dengan beberapa instalasi Bash, arahkan `TRF_TEST_BASH` ke Git Bash. Tes ini bukan bukti restore container/restic produksi; jalankan uji restore disposable pada host yang disetujui sebelum mengandalkan versi backup baru.

### Master SITE dan kepemilikan akun

HR dan Super Admin dapat menambah SITE resmi melalui tombol **Tambah SITE** di Employee Management. Nama dan kode wajib; kode unik tanpa membedakan huruf besar/kecil. Setelah disimpan, daftar SITE dimuat ulang agar onboarding dapat dilanjutkan. Department, roster, SITE dan planned D1 tetap wajib; patch ini tidak memasukkan SITE atau tanggal produksi fiktif.

Migrasi `0024_stable_account_employee` mengisi relasi `users.account_employee_id` dari mapping lama dan menjaga kaitan akun role saat username diubah. Relasi ini terpisah dari identitas pemilik TRF; hak akses TRF tidak diperluas. Akun lama yang telah kehilangan prefix sebelum migrasi dan tidak memiliki relasi eksplisit memerlukan rekonsiliasi resmi, bukan tebakan berdasarkan email bersama. Migrasi `0025_site_master` menambah izin insert SITE, kode unik, dan audit LOCATION. Jalankan migrasi sebelum API versi baru pada deployment yang disetujui nanti.

### Transfer department, kehadiran aktual, dan draft bantuan admin

Keputusan pemilik 11 Desember 2026 untuk AUD-12, AUD-07 dan AUD-11:

- Saat HR/Super Admin mengubah department employee, setiap akun role terkait harus mendapat keputusan eksplisit: **pindahkan** ke department baru, **pertahankan** penugasan saat ini dengan alasan wajib, atau **nonaktifkan**. Akun nonaktif juga ditinjau agar penugasan saat diaktifkan kembali jelas. Perubahan employee, keputusan akun dan audit disimpan atomik. Sesi akun role terkait dicabut; pengguna login kembali. Keputusan yang tidak lengkap atau berdasarkan role/department/status akun yang sudah berubah ditolak dan perlu dimuat ulang. Perlindungan Super Admin aktif terakhir tetap berlaku. Endpoint employee lama menolak transfer dengan akun role dan mengarahkan ke Employee Management.
- **On Site Active** menghitung employee aktif yang unik, memiliki Site In aktual pada atau sebelum tanggal bisnis WITA, belum memiliki Site Out aktual, dan berada pada cycle ON_SITE/TRAVEL_OUT_PENDING. Jadwal dan TRF GA_PROCESSED bukan bukti kehadiran. Department mengikuti data employee saat ini dan cakupan role tetap berlaku. **Days In Site** menjumlahkan selisih tanggal WITA sejak Site In aktual untuk employee yang masih berada di site; hari masuk bernilai 0, sesuai perhitungan actual_site_days database. Metrik jumlah perjalanan tetap berdasarkan TRF.
- Super Admin boleh mengedit/menghapus draft yang dibuatnya sendiri selama status masih **DRAFT**. Identitas pembuat berasal dari sesi server, bukan input formulir. Employee tetap pemilik pengajuan dan dapat mengelola/mengirim draft; hak approval tidak berubah. Hak bantuan ini tidak memberi izin mengirim atau membatalkan pengajuan atas nama employee. Setelah pengajuan meninggalkan DRAFT, Super Admin pembuat tidak mendapat hak edit/delete tambahan. Edit dicatat di status history; edit oleh admin pembuat dan penghapusan juga dicatat pada admin_audit agar jejak pelaku tetap ada setelah draft dihapus.

Migrasi `0026_transfer_retry_read` memberi izin baca kolom audit yang diperlukan untuk retry transfer, tanpa izin mengubah audit. Migrasi `0027_draft_creator` menambahkan identitas pembuat TRF dan audit entity TRF. Untuk data lama, pembuat hanya diisi bila ada bukti creation history yang cocok dengan akun user; draft tanpa bukti tetap dikelola employee pemilik. Migrasi belum boleh diterapkan pada VPS tanpa deployment yang disetujui. AUD-04 tetap menunggu daftar approver resmi; jangan mengisi penugasan fiktif atau melewati tahap approval yang belum memiliki petugas.

## Persiapan host

Workflow `Deployment foundation` memakai `deploy/compose.ci.yaml` paling akhir, hanya untuk stack disposable GitHub Actions. API dan db-tools berjalan dalam mode test; OTP dimatikan dan WA tetap allowlist agar fixture sintetis dapat diuji tanpa pengiriman nyata. Overlay ini juga wajib pada tahap auth, browser dan go-live reset di CI. Jangan menyertakannya pada perintah produksi. Mode produksi tetap menolak konfigurasi OTP yang tidak diwajibkan. `pnpm test:ci-config` memeriksa hasil merge Compose tanpa memerlukan daemon Docker; workflow juga memeriksa guard produksi dari image yang baru dibangun.

- Docker Engine dan Compose yang mendukung `up --wait`.
- OpenSSL untuk menghasilkan secret lokal.
- Akses SSH dengan key. Untuk operasi rutin gunakan akun operator khusus;
  akses grup Docker setara hak root, jadi batasi siapa yang mendapatkannya.
- Simpan checkout rilis yang sudah ditinjau, misalnya `/opt/trf-dev/releases/<id>`.
  Jangan salin `.env` frontend, secret Supabase, atau `docs/internal` ke image.
- Periksa RAM dan disk sebelum deployment. Batas kontainer saat ini cocok untuk
  fondasi kecil, lalu sesuaikan berdasarkan pengukuran saat fitur ditambahkan.

## Go-live

Database yang sekarang dipakai untuk UAT akan menjadi database production, tetapi **di-reset** dulu ke kondisi awal saat go-live (keputusan Q8b). Tanggal cutover ditentukan HR.

**Target pemulihan (Q5b):**
- **RTO 4 jam:** waktu maksimal aplikasi boleh tidak bisa dipakai sampai dipulihkan di VPS baru dari backup B2.
- **RPO 24 jam:** backup berjalan sekali sehari, jadi data maksimal 1 hari bisa hilang.
- Kalau TRF sudah ramai, ubah `OnCalendar` di `trf-backup.timer` menjadi tiap 6 jam (`*-*-* 00/6:00:00 UTC`).
- Satu VPS diterima sebagai single point of failure.

**Urutan pada hari go-live** (di VPS, dari `/opt/trf-dev/foundation`, dengan `FULL="sudo docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml"`):
1. Umumkan jendela maintenance. Pastikan rilis terakhir `main` sudah ter-deploy.
2. Reset. Skrip ini membuat dump dan memverifikasinya lebih dulu, lalu membuat ulang database dari migrasi, mengosongkan dokumen, dan membuat pola roster resmi (D14) serta SUPER_ADMIN pertama:
   ```bash
   sudo BOOTSTRAP_ADMIN_EMAIL=<email admin> sh deploy/golive-reset.sh --confirm=$(date +%Y-%m-%d)
   sudo cat deploy/secrets/superadmin-credentials.json
   ```
   Login sebagai `superadmin`, ganti password, lalu hapus file tersebut: `sudo rm deploy/secrets/superadmin-credentials.json`.
3. Rotasi secret yang pernah dipakai saat pengembangan: `document_signing_key`, password runtime (`runtime_password` + `provision-runtime`), dan token Fonnte. Lalu `$FULL up -d`.
4. Di `deploy/.env`, set `WA_MODE=all` dan `PHONE_VERIFICATION=required` (Q6, lihat bagian Verifikasi nomor WhatsApp), lalu `$FULL up -d api`. **Wajib sebelum import:** password awal adalah Employee ID, jadi tanpa verifikasi nomor siapa pun yang tahu ID seseorang bisa memakai akunnya.
5. Import karyawan dan akun dari daftar HR (bagian Import data karyawan). Lalu HR/GA melengkapi lokasi site, hotel, dan site + D1 tiap karyawan. Password awal adalah Employee ID (D17), diganti setelah nomor WhatsApp terverifikasi, dan kedaluwarsa setelah 7 hari kalau belum dipakai.
6. Nyalakan backup: `sudo systemctl enable --now trf-backup.timer`. Jalankan backup pertama dan uji restore (`trf-restore-test`). Hapus snapshot dummy lama dari restic bila tidak diperlukan.
7. Pasang heartbeat backup (`HEARTBEAT_URL`), lalu arahkan UptimeRobot ke `/api/health/ready`.

## Import data karyawan

HR mengisi template (satu baris per karyawan, kolom `app_role` untuk approver), lalu menyimpannya sebagai CSV UTF-8. Tanggal `first_join_date` harus `YYYY-MM-DD`. Aturannya ada di [decisions-2026-12-07.md](spec/decisions-2026-12-07.md).

Import menambahkan department yang belum ada ke master data. Per karyawan, import membuat data employee, akun EMPLOYEE (username dan password awal = Employee ID), dan roster sesuai grade (D18). Kalau `app_role` bukan EMPLOYEE, ditambah akun `<employee_id>.<role>` dengan email yang sama (D20). Akun itu mengikuti karyawannya: verifikasi WhatsApp ke nomor karyawan, ikut nonaktif saat karyawan dinonaktifkan, dan ikut direset saat HR mereset password karyawan. Cycle belum dibuat: HR mengisi site dan D1 lewat Employee Management > Edit.

```bash
sudo install -m 600 employees.csv deploy/secrets/employees.csv
# Dry run: memeriksa semua baris tanpa menyimpan.
$FULL run --rm -v "$PWD/deploy/secrets/employees.csv:/import/employees.csv:ro" -e IMPORT_FILE=/import/employees.csv db-tools node dist/db/import-employees.js
# Simpan.
$FULL run --rm -v "$PWD/deploy/secrets/employees.csv:/import/employees.csv:ro" -e IMPORT_FILE=/import/employees.csv -e IMPORT_APPLY=1 db-tools node dist/db/import-employees.js
sudo rm deploy/secrets/employees.csv
```

- Satu baris salah menggagalkan seluruh import dan tidak ada yang tersimpan. Pesannya menyebut nomor baris.
- Karyawan dan username yang sudah ada dilewati, jadi import aman dijalankan ulang setelah HR memperbaiki file.
- Peringatan muncul kalau sebuah department belum punya HOD atau Admin Dept, atau belum ada akun HR, PM, atau GA. Tanpa mereka, TRF berhenti di tahap itu.
- `IMPORT_ACTOR` (default `superadmin`) harus akun SUPER_ADMIN atau HR yang aktif; namanya tercatat di audit Employee Management.

## Verifikasi nomor WhatsApp

Keputusan Q6b: karyawan mengonfirmasi nomor WhatsApp-nya dengan kode 6 angka yang dikirim lewat WhatsApp, **saat login pertama** (sebelum ganti password, karena password awal adalah Employee ID) dan **setiap kali nomor HP-nya diubah**. Selama belum terverifikasi, semua endpoint selain verifikasi menjawab 403 `PHONE_UNVERIFIED`, dan aplikasi mengarahkan karyawan ke `/verify-phone`.

- Aturannya hanya berlaku kalau `PHONE_VERIFICATION=required` di `deploy/.env`. Default-nya `off`, karena di pengembangan dan UAT WhatsApp hanya sampai ke nomor allowlist, sehingga hampir semua akun akan terkunci. Nyalakan saat go-live, bersama `WA_MODE=all`.
- Kode berlaku 5 menit, maksimal 5 kali salah per kode, kirim ulang paling cepat setelah 60 detik, dan maksimal 5 kode per jam. Database hanya menyimpan hash kode.
- Worker memeriksa ulang kode sebelum mengirim: kode yang kedaluwarsa, sudah dipakai, digantikan kode baru, atau tidak cocok dengan nomor saat ini ditandai `SKIPPED`. Antrean OTP dari versi lama tanpa `verificationId` juga dilewati; pengguna perlu meminta kode baru setelah masa tunggu kirim ulang. Perubahan ini tidak memerlukan migrasi database.
- Akun approver `<employee_id>.<role>` memakai nomor karyawannya. Selama password-nya masih sementara (Employee ID), **setiap akun** harus memverifikasi kode sendiri sebelum mengganti password, walaupun nomor itu sudah diverifikasi lewat akun lain. Setelah password diganti, nomor yang sudah terverifikasi berlaku untuk semua akun karyawan itu.
- Reset password oleh HR menerbitkan Employee ID lagi sebagai password, jadi akun yang direset diminta kode baru sebelum mengganti password.
- Akun tanpa data karyawan (misalnya admin) tidak diminta verifikasi.
- Akun karyawan yang nomor HP-nya kosong atau tidak valid **tidak bisa mengganti password sementara** (403 `PHONE_MISSING`); halaman `/verify-phone` meminta karyawan menghubungi HR. HR memperbaiki nomor di Employee Management, lalu karyawan login lagi dan memverifikasi nomornya. Akun yang passwordnya sudah diganti tetap bisa dipakai.
- Kalau Fonnte bermasalah, pertahankan OTP aktif. Periksa konektivitas dan acknowledgement provider, pulihkan layanan, lalu minta pengguna mengirim kode baru; kode antrean yang tidak berlaku akan dilewati. Jangan membuka akses akun berpassword awal Employee ID untuk mengatasi gangguan pengiriman.
- API produksi menolak startup tanpa `PHONE_VERIFICATION=required` dan `WA_MODE=all`. Import dengan `IMPORT_APPLY=1` juga mewajibkan keduanya sebelum membuka transaksi; dry run tetap tersedia. Mode development/test dapat memakai allowlist. Password awal tetap Employee ID.

## Menjalankan fondasi privat

Jalankan dari root checkout pada Linux:

```sh
cp deploy/.env.example deploy/.env
sh deploy/init-secrets.sh
# Edit RELEASE_TAG di deploy/.env menjadi identitas rilis yang sudah ditinjau.
docker compose --env-file deploy/.env -f deploy/compose.yaml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.yaml build api gateway
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d --wait --wait-timeout 120
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
curl --fail http://127.0.0.1:8080/api/health
```

Script secret tidak mengganti password yang sudah ada. PostgreSQL membaca
password awal dari file Compose secret; perubahan file tersebut setelah database
dibuat **tidak** merotasi password database. Jangan menaruh isi secret di log.
User `trf_owner` adalah administrator bootstrap; jangan gunakan untuk request API.
Hubungkan API ke database menggunakan overlay autentikasi setelah migrasi dan
provisioning role runtime, sesuai langkah di bawah.

Database tidak memublikasikan port dan memakai jaringan internal tersendiri.
Gateway hanya terikat ke `127.0.0.1:8080`. Untuk mengakses dari komputer penguji:

```sh
ssh -N -L 8080:127.0.0.1:8080 <operator>@177.202.249.54
```

Buka `http://127.0.0.1:8080` melalui tunnel. Endpoint API adalah
`http://127.0.0.1:8080/api/health`. Respons ini adalah liveness proses API,
bukan pemeriksaan koneksi database maupun kesiapan fitur.
Setelah overlay autentikasi aktif, gunakan `/api/health/ready` sebagai gerbang
rilis. Endpoint itu menjalankan query singkat memakai role runtime API pada tabel
`users`, `app_sessions`, dan `trfs`, sehingga koneksi, grant SELECT, serta kolom
inti yang hilang menghasilkan 503. Ini bukan pengganti `verify-schema.sql` atau
tes alur bisnis.

## Persistensi dan rilis

Migrasi dan seed dijalankan eksplisit dari root checkout setelah build API:

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools
# Jalankan hanya pada database pengembangan baru yang kosong:
SEED_CONFIRM=trf-development-dummy-only docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools node dist/db/seed.js
```

File penyerahan password berada pada `deploy/secrets/dummy-accounts.json` di host,
mode 0600. Jangan masukkan ke Git atau log, dan jangan kirim isinya ke chat.
Seed membuat tujuh akun dummy tanpa kewajiban ganti password, tujuh karyawan HRMD, referensi
departemen, pola roster 8:2, dan satu TRF DRAFT. Menjalankan ulang seed akan gagal
tanpa mereset akun/data. Jika koneksi terputus saat seed, periksa DB dan file
credential sebelum mengulang. Akun dummy tidak diwajibkan mengganti password.

Untuk mengaktifkan autentikasi runtime setelah migrasi dan seed:

```sh
sh deploy/init-secrets.sh
docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools node dist/db/provision-runtime.js
docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml up -d --wait
docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm -e AUTH_TEST_URL=http://api:3000/auth db-tools node dist/auth-smoke.js
```

Gunakan tiga file Compose tersebut untuk operasi rilis berikutnya. Role `trf_api`
menjadi anggota `trf_auth_runtime`, tanpa superuser atau update user. Migrasi `0002`
memberi akses baca employee serta CRUD terbatas TRF dan insert history; otorisasi
per akun diperiksa API. `provision-runtime` menyelaraskan password login DB dengan
file private `deploy/secrets/runtime_password`; jangan jalankan saat ada rotasi
password tanpa merencanakan restart API. File mount runtime dapat dibaca proses
non-root, sementara direktori host tetap mode 0700. File credential akun dummy
tetap mode 0600. Jangan memakai credential pemilik database pada API.

Endpoint `/api/auth/login`, `/me`, dan `/logout` memakai cookie Secure/HttpOnly,
Origin yang tepat untuk mutasi, expiry bergeser 30 menit dengan batas 12 jam,
dan pembatasan percobaan login per identifier. Belum ada perubahan password atau
undangan. `VITE_API_BASE_URL=/api` mengaktifkan adapter cookie frontend untuk uji
integrasi; modul bisnis yang belum dimigrasi mengembalikan error eksplisit.
Inti TRF dan workflow WP2 bisa diuji setelah rilis terkait diterapkan; modul WP3–WP5 belum tersedia.

Uji integrasi WP1 memakai database PostgreSQL terpisah yang namanya berakhiran
`_test`, dengan administrator yang dapat menjalankan migrasi dan membuat role uji:

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml exec -T db createdb -U trf_owner trf_wp1_test
DB_NAME=trf_wp1_test docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools node dist/modules/trf/integration.js
```

Harness menjalankan API dengan koneksi role terbatas, menguji tujuh peran,
konflik status, rollback history, dan sesi invalid, lalu menghapus fixture miliknya.
Untuk PostgreSQL lokal, set `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_NAME`,
`DB_PASSWORD_FILE`, dan `DB_MIGRATIONS_DIR`, jalankan build shared lalu
`pnpm --filter @trf/api test:integration`.

WP2 memakai database disposable lain yang belum memiliki user aplikasi, karena
tes skip-approver mengubah status aktif semua fixture peran di database tersebut:

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml exec -T db createdb -U trf_owner trf_wp2_test
DB_NAME=trf_wp2_test docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools node dist/modules/trf/workflow.integration.js
```

Untuk PostgreSQL lokal dengan variabel koneksi yang sama dan `DB_NAME=trf_wp2_test`,
jalankan `pnpm --filter @trf/api test:workflow`. Migrasi `0003_trf_workflow` menambah
outbox, indeks pending, dan grant terbatas. Jangan mengubah migrasi WP1 yang sudah dirilis.
Upload masih ditunda hingga WP5; pengujian GA sementara dapat menyelesaikan proses
dengan metadata dokumen kosong. Outbox memakai nomor employee dari DB; worker WP5
wajib menangani nomor kosong dan membatasi pengiriman ke nomor uji yang disetujui.

WP3 memerlukan migrasi `0004_master_data` sebelum image API baru diaktifkan.
Migrasi menambah tabel hotel minimal dan grant kolom terbatas untuk master data.
CREATE user mengembalikan password acak sekali kepada SUPER_ADMIN; password tidak
tersimpan di state bisnis/localStorage dan hanya hash Argon2id disimpan di DB.
User baru tetap wajib mengganti password, sementara endpoint ganti password
menunggu WP4. DELETE user berarti nonaktif dan mencabut semua sesi, bukan hapus fisik.

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml exec -T db createdb -U trf_owner trf_wp3_test
DB_NAME=trf_wp3_test docker compose --env-file deploy/.env -f deploy/compose.yaml run --rm db-tools node dist/master-data.integration.js
```

Untuk PostgreSQL lokal gunakan `DB_NAME=trf_wp3_test` dengan variabel koneksi yang
sama, lalu `pnpm --filter @trf/api test:master-data`. Harness memerlukan database
disposable tanpa user aplikasi. CI menjalankan regresi WP1, WP2, dan WP3 pada DB terpisah.
Data kamar contoh statis dihapus. CRUD hotel menyimpan nama/kapasitas opsional;
okupansi belum dihitung karena belum ada sumber dan aturan yang disepakati.

Untuk uji migrasi, buat database kosong terpisah dan atur `DB_NAME` pada task;
ubah `SEED_CREDENTIALS_FILE` ke path berbeda di `/run/seed` untuk credential uji.
Periksa `deploy/verify-schema.sql` sebelum seed, lalu `db/tests/seed-contract.sql`
setelah seed menggunakan `psql -X -v ON_ERROR_STOP=1` pada database uji tersebut.
Lihat [db/README.md](../db/README.md) untuk batas pengujian dan aturan migrasi.

- Volume `trf-dev_database` berisi database, `trf-dev_documents` disiapkan untuk
  dokumen pada `/data/documents`. Endpoint dokumen belum diimplementasikan;
  direktori ini tidak diekspos sebagai file publik.
- Pertahankan nama project Compose `trf-dev` antar-rilis agar volume tetap sama.
- Jalankan `pnpm check` dan workflow `Deployment foundation` sebelum memakai rilis.
  Workflow membangun image, memeriksa HTTP, query database, dan shutdown API.
- Build image API dengan tag rilis baru; jangan menimpa tag rilis lama. Simpan
  image sebelumnya untuk rollback. Image Node, PostgreSQL, dan Caddy dikunci ke
  digest. Perbarui digest secara terencana dan jalankan ulang pemeriksaan container.
- Jalankan migrasi database sebagai langkah eksplisit setelah SQL ditinjau.
  Baseline berada di `db/migrations`; file audit/draft internal bukan input deployment.
- Untuk database validasi yang sudah dipulihkan dari draft tersebut, jalankan
  `psql -X -v ON_ERROR_STOP=1 -d <database-validasi> -f deploy/verify-schema.sql`.
  Skrip memeriksa jumlah objek, FK hierarki, akses default dan contoh aturan
  remarks; probe role/fungsi dibatalkan dengan rollback. Jalankan sebagai pemilik
  skema dengan hak membuat role. Ini bukan pengujian kesetaraan seluruh workflow.
- Rollback aplikasi: arahkan `RELEASE_TAG` ke image rilis sebelumnya yang masih
  tersedia pada host, lalu `up -d --no-build --wait`. Ini tidak membatalkan skema.
  Untuk perubahan skema, gunakan migrasi kompatibel dan langkah pemulihan tersendiri.
- `docker compose ... down` mempertahankan volume. **Jangan gunakan `down -v` pada
  lingkungan bersama**; opsi itu hanya dipakai CI untuk data sekali pakai.
- Log memakai rotasi 10 MB, maksimal 3 file per layanan. Periksa kesehatan dan
  kapasitas disk secara berkala; belum ada pemantauan eksternal atau job terjadwal.

## Syarat sebelum pemakaian seluruh fitur

Migrasikan autentikasi, otorisasi per role, TRF, approval, GA, early recall,
roster/OS, dokumen, serta notifikasi dan verifikasi terhadap spesifikasi lama.
Siapkan satu akun per role, termasuk `superadmin` dan `adm_hrmd_01`, dengan password
sementara berbeda; kewajiban ganti password akun dummy ditunda selama pengujian.
Siapkan fixture yang saling terhubung.
Pengiriman WhatsApp diatur oleh `WA_MODE` di `deploy/.env`:
- `allowlist` (default): hanya nomor di `WA_ALLOWLIST`, yang dipakai selama pengembangan dan UAT. Nomor lain dicatat `SKIPPED` di `notification_outbox`.
- `all`: semua karyawan dengan nomor HP valid. Nyalakan hanya di production, setelah data karyawan asli masuk dan data dummy dikosongkan, lalu `$FULL up -d api`. Log API mencatat mode yang aktif saat start.

Domain terbaru yang dikonfirmasi pemilik adalah `meong-mms.org`.
Gateway TLS untuk uji WP1 memakai overlay berikut setelah build dan migrasi:

```sh
# Set APP_DOMAIN=meong-mms.org di deploy/.env, pastikan A/AAAA benar dan port 80/443 tersedia.
docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.yaml -f deploy/compose.auth.yaml -f deploy/compose.domain.yaml up -d --wait
curl -I http://meong-mms.org/
curl -i https://meong-mms.org/
curl --fail https://meong-mms.org/api/health
curl --fail https://meong-mms.org/api/health/ready
```

Caddy menyimpan sertifikat di volume persisten. Jangan hapus volume TLS saat rilis.
Pastikan record AAAA tidak menunjuk ke hosting lain. Untuk VPS yang baru memakai
IPv4 ini, hapus AAAA lama pada domain utama sampai IPv6 VPS dikonfigurasi dan diuji.
Health check kontainer TLS hanya liveness, bukan validitas sertifikat. Respons root
menjadi 200 saat image frontend terpasang; health API 200 tidak membuktikan paritas bisnis.
Overlay ini belum menambahkan pembatasan akses penguji ketika fitur diaktifkan.

`deploy/release.sh` menunggu readiness publik maksimal 30 kali dengan batas
3 detik per request dan jeda 2 detik. Gagal pada image baru, termasuk setelah
restart gateway, mengembalikan tag image sebelumnya dan keluar nonzero. Migrasi
tetap maju; jika image lama juga tidak ready, operator harus memeriksa log dan
kompatibilitas skema sebelum tindakan lanjutan. Rollback manual juga wajib
melewati readiness sebelum dilaporkan berhasil.

Sebelum fitur diaktifkan untuk penguji: siapkan pembatasan akses penguji,
pembatasan login, cookie aman, dan batas upload. Rencanakan ulang backup dan uji
pemulihan sebelum data penting mulai digunakan.

Referensi: [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/),
[image PostgreSQL](https://hub.docker.com/_/postgres),
[Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).

## Catatan rilis

Hapus folder source lama sebelum mengekstrak arsip rilis (`rm -rf apps packages db`), supaya file yang sudah dihapus di Git tidak ikut ter-build. Jangan hapus `deploy/.env` dan `deploy/secrets`. Ambil `pg_dump -Fc` ke `/opt/trf-dev/backups` sebelum menjalankan migrasi.

## Audit setelah rilis

Jalankan audit end-to-end per role lewat domain (membuat data dummy):

```sh
cd /opt/trf-dev/foundation
docker run --rm -u 0 -v $PWD/deploy/smoke/domain-smoke.mjs:/s.mjs:ro -v $PWD/deploy/secrets/dummy-accounts.json:/a.json:ro --entrypoint node trf-api:$RELEASE_TAG /s.mjs https://meong-mms.org
```

Exit code 0 berarti semua pemeriksaan lulus.

## CI/CD (deploy otomatis)

Rilis normal: merge ke `main` → workflow **Deploy** → approve di environment `production` → `deploy/release.sh` dijalankan di VPS. Manual tetap bisa:

```sh
cd /opt/trf-dev/foundation
sh deploy/release.sh release <tag> /path/release.tar.gz   # dari git archive
sh deploy/release.sh rollback <tag-sebelumnya>
```

### Setup sekali (pemilik repo)

1. Di VPS, `~/.ssh/authorized_keys` root berisi kunci `trf-github-deploy` dengan `restrict,command="sh /opt/trf-dev/foundation/deploy/ci-entry.sh"` — kunci ini hanya bisa `release`/`rollback`.
2. GitHub Secrets repo: `DEPLOY_SSH_KEY` (private key tersebut), `DEPLOY_KNOWN_HOSTS` (host key VPS), `DEPLOY_HOST` (`root@<ip>`).
3. GitHub Environment `production`: required reviewer = PM, branch `main` saja.

## Pengamanan host

File di `deploy/firewall/` dan `deploy/maintenance/` dipasang manual di VPS. Script dan cron masuk ke `/usr/local/sbin`, `/etc/systemd/system`, dan `/etc/cron.d`.

- **Hanya trafik Cloudflare** (`trf-cloudflare-only`): port 80/443 hanya menerima rentang IP Cloudflare. Filter dipasang di chain `DOCKER-USER`, karena port yang dibuka Docker tidak melewati ufw. Unit systemd memasangnya ulang setiap boot. Akses langsung ke IP origin akan timeout. Perbarui daftar IP bila Cloudflare mengumumkan perubahan. Dengan filter ini header `CF-Connecting-IP` bisa dipercaya, dan batas login per IP benar-benar berlaku.
- **Image untuk rollback** (`trf-image-prune`, cron 01:57 UTC): menyimpan 5 tag terakhir `trf-api` dan `trf-web`, lalu hanya membuang image dangling. Cron lama `docker image prune -af --filter until=24h` sudah dinonaktifkan, karena ikut menghapus image rilis sebelumnya.
- **Log** (`journald-trf.conf` → `/etc/systemd/journald.conf.d/trf.conf`): kontainer menulis log ke journald (`LOG_DRIVER`, default `journald`), sehingga log tetap ada setelah rilis membuat ulang kontainer. Log disimpan 30 hari, maksimal 2 GB. Cara membaca: `sudo journalctl CONTAINER_NAME=trf-dev-api-1 --since today`.
  - API menulis satu baris JSON per request: `requestId`, `method`, `route` (pola route, misalnya `/trfs/:id`, jadi token dan ID tidak tercatat), `status`, `ms`, `actor` (ID user), dan `error` (nama, kode Postgres, pesan) untuk request yang gagal. Health check yang sehat tidak dicatat.
  - Setiap respons API membawa header `X-Request-Id`. Kalau pengguna melaporkan error, minta ID itu lalu cari: `sudo journalctl CONTAINER_NAME=trf-dev-api-1 --since today | grep <requestId>`.
  - Error di browser dikirim ke `POST /api/client-errors` dan dicatat dengan `"source":"client"`: `sudo journalctl CONTAINER_NAME=trf-dev-api-1 --since today | grep '"source":"client"'`.
  - Semua error server: `sudo journalctl CONTAINER_NAME=trf-dev-api-1 --since today | grep '"level":"error"'`.
