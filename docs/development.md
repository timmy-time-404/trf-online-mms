# Panduan development

Panduan ini untuk siapa pun yang mengembangkan TRF Online: kamu, rekan tim, maupun AI agent. Ikuti urutannya dari atas.

## 1. Prinsip: tiga lingkungan, data tidak pernah dicampur

| Lingkungan | Dipakai untuk | Database | Data | Secret |
|---|---|---|---|---|
| **Local** (laptop masing-masing) | Menulis dan mencoba kode | PostgreSQL di Docker (`compose.dev.yaml`) | Dummy dari seed | `.dev/` + `apps/api/.env` (tidak di-commit) |
| **Staging** (menyusul) | Uji bersama sebelum rilis | DB terpisah di VPS | Dummy | Di server |
| **Production** (`meong-mms.org`) | Pengguna sungguhan | DB produksi di VPS | Data nyata | Di server dan GitHub Secrets |

Aturannya sama seperti di industri:

- **Kode sama, konfigurasi beda.** Nama variabel environment identik di semua lingkungan (`DB_HOST`, `APP_ORIGIN`, dan seterusnya), hanya nilainya yang berbeda.
- **Data produksi tidak pernah dibawa ke laptop.** Untuk mereproduksi bug, buat data dummy yang mirip.
- **Secret tidak pernah masuk Git atau chat.** Di lokal tersimpan di `.dev/`, di server di `deploy/secrets/`, dan untuk CI di GitHub Secrets.
- **Skema database hanya berubah lewat migrasi** (`db/migrations`). Migrasi yang sama berjalan berurutan di lokal, lalu CI, lalu produksi.

## 2. Setup laptop (sekali saja)

Prasyarat: Git, Node.js 24+, pnpm 10 (`npm install -g pnpm@10`), dan Docker Desktop.

```bash
git clone https://github.com/timmy-time-404/trf-online-mms.git
cd trf-online-mms
pnpm install
pnpm dev:setup      # buat .dev/ (secret lokal) dan apps/api/.env
pnpm dev:db         # jalankan PostgreSQL 17 lokal di Docker (port 5433)
pnpm db:init        # migrasi + akun API terbatas + data dummy
pnpm dev            # API http://localhost:3000 + web http://localhost:5173
```

Akun dummy lokal (username dan password acak) ada di `.dev/dummy-accounts.json`. File ini khusus untuk laptopmu dan berbeda dengan akun di server.

Perintah lain:

| Perintah | Fungsi |
|---|---|
| `pnpm db:reset` | Hapus database lokal dan buat ulang dari nol (migrasi + seed) |
| `pnpm dev:db:stop` | Matikan database lokal |
| `pnpm check` | Lint, typecheck, tes, dan build (sama dengan CI) |
| `pnpm --filter @trf/api test:workflow` | Tes integrasi terhadap PostgreSQL (database harus bernama `*_test`) |

Tanpa Docker? Pakai PostgreSQL lokal biasa lalu arahkan ke sana: `DEV_DB_PORT=5432 DEV_DB_USER=postgres DEV_DB_PASSWORD_FILE=/path/password pnpm db:init`.

## 3. Alur kerja harian (berdua)

```
main  ─────────────●─────────────●──────  produksi (deploy otomatis + approval)
                   ▲             ▲
dev   ──●──●──●────┴──●──●───────┴──────  integrasi
        ▲  ▲          ▲
feat/…  ┘  fix/…      feat/…               satu branch per pekerjaan
```

1. `git switch dev && git pull`
2. `git switch -c feat/nama-singkat` (atau `fix/…`, `refactor/…`, `docs/…`)
3. Kerjakan di lokal, commit kecil-kecil dengan format Conventional Commits (`feat: …`, `fix: …`).
4. `pnpm check` harus lolos sebelum push.
5. Push lalu buka PR ke `dev`. CI berjalan otomatis (Checks, Deployment foundation, PR title).
6. **Rekan me-review dan approve.** Jangan merge PR sendiri tanpa review.
7. Rilis: PM membuka PR `dev → main`, me-merge, lalu **menyetujui deploy** di tab Actions.

Detail aturan review ada di `CONTRIBUTING.md`, dan pola kode backend di `docs/backend-conventions.md`.

## 4. CI/CD

| Kejadian | Yang berjalan |
|---|---|
| PR ke `dev` atau `main` | `Checks` (lint, typecheck, tes, build), `Deployment foundation` (migrasi + seluruh tes integrasi di Docker), `PR title` |
| Push ke `main` | Workflow **Deploy**: `pnpm check`, lalu **menunggu approval** di environment `production`, lalu rilis ke VPS lewat `deploy/release.sh`, lalu readiness database publik |
| Manual (Actions → Deploy → Run workflow → isi `rollback_to`) | Rollback ke tag rilis sebelumnya |

Setiap rilis otomatis:

1. Membuat backup database (`/opt/trf-dev/backups`, 5 terakhir disimpan).
2. Mengganti source, build image, migrasi, dan restart.
3. **Kembali otomatis ke image sebelumnya** kalau readiness database gagal. Migrasi tidak dibalik.

Migrasi hanya maju. Rollback aman hanya ke rilis yang cocok dengan skema saat ini.

## 5. Menambah fitur: checklist

- [ ] Branch dari `dev`
- [ ] Perubahan skema? Buat migrasi baru `db/migrations/00NN_*.sql` beserta grant-nya. Migrasi lama tidak diubah.
- [ ] Endpoint baru? Ikuti `docs/backend-conventions.md` (cek peran di server, Zod, transaksi, `If-Match`)
- [ ] Tes integrasi untuk jalur sukses dan ditolak
- [ ] Perubahan aturan bisnis? Harus ada keputusan pemilik di `docs/spec/decisions-*.md`
- [ ] Dicoba di lokal (`pnpm dev`) untuk setiap peran yang terdampak
- [ ] `pnpm check` lolos, PR, review, merge

## 6. Data

- **Lokal:** seed dummy (`pnpm db:init`). Boleh dihapus dan dibuat ulang kapan saja.
- **Produksi:** data nyata masuk lewat aplikasi (onboarding HR, User Management) atau impor terkontrol yang di-review. Seed dummy menolak berjalan di database yang tidak ditandai `development`.
- Jangan menjalankan SQL manual di produksi. Kalau terpaksa, tulis sebagai migrasi atau skrip yang di-review, dan ambil backup dulu.

## 7. Tes E2E (browser)

`e2e/` berisi tes Playwright yang menjalankan aplikasi lewat browser sungguhan. Tes ini tidak ikut `pnpm check`, karena butuh stack yang sedang berjalan. Isinya:
- `trf-flow.spec.ts`: karyawan mengirim TRF, lalu Admin Dept memverifikasi, HOD, HR (dengan lumpsum), dan PM menyetujui, GA mengunggah tiket dan memproses, dan terakhir karyawan melihat status *GA Processed*.
- `trf-revise.spec.ts`: HOD meminta revisi dengan alasan, karyawan melihat alasan itu di halaman Edit, mengubah TRF, lalu mengirim ulang, dan TRF kembali diverifikasi Admin Dept.
- `early-recall.spec.ts`: HOD membuat dan mengirim Early Recall, HR memvalidasi, PM menyetujui (TRF Travel-In tertaut dibuat otomatis), GA memproses TRF itu dan menandai tiket dipesan, lalu HR mengonfirmasi kepulangan dan OS 11 hari terbentuk.
- `pages.spec.ts`: untuk tiap peran, setiap halaman statis terbuka tanpa error JavaScript atau server, dan halaman di luar haknya mengarah ke `/`. Ini hanya membuktikan halaman terbuka, bukan semua tombolnya.
- `admin.spec.ts`: GA menambah, mengubah, dan menghapus hotel; SUPER_ADMIN membuat akun, user mengganti password sementara saat login pertama tanpa toast error, lalu akun dinonaktifkan dan diaktifkan kembali.
- `reports-and-drafts.spec.ts`: HR mengekspor laporan lead time; karyawan menyimpan draft kosong lalu menghapusnya.
- Tes lain (`trf-export`, `trf-cancellation`, `mobile-navigation`, `trf-form-*`, `reports-stale-filter`, `users-role-prerequisites`) masing-masing menjaga perbaikan dari audit Desember 2026.

Menjalankan secara lokal:
1. Jalankan API dan web (`pnpm dev`) terhadap database berisi seed dummy, yaitu `.dev/dummy-accounts.json` dari `pnpm db:init`.
2. Sekali saja: `pnpm --filter @trf/e2e exec playwright install chromium`.
3. `E2E_ACCOUNTS=.dev/dummy-accounts.json pnpm --filter @trf/e2e e2e`. Default `E2E_BASE_URL` adalah `http://localhost:5173`.

Setiap run membuat TRF baru, dan Early Recall memakai periode cuti acak di masa lalu, jadi tes bisa diulang di database yang sama. Pengecualiannya: kalau sebuah run Early Recall gagal di tengah jalan, recall itu masih aktif dan memblokir run berikutnya, karena satu karyawan hanya boleh punya satu Early Recall aktif. Batalkan recall itu dulu.

Di CI, job `containers` menjalankan tes ini terhadap stack container (`http://localhost:8080`), setelah seed dan sebelum uji reset go-live.
