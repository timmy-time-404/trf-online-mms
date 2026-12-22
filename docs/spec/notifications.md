# Notifikasi

## WhatsApp (Fonnte)

Dikirim melalui Edge Function `send-whatsapp` yang **tidak ada di repo**. [DB?] Nomor HP dinormalisasi ke format Indonesia. Nomor yang tidak valid dilewati. `apps/web/src/lib/whatsapp.ts`

| Pemicu | Penerima | Isi | Sumber |
|---|---|---|---|
| Setiap baris `status_history` dengan status lama (bukan pembuatan TRF) | Karyawan pemilik TRF | Template per status baru: `PENDING_APPROVAL`, `HOD_APPROVED`, `HR_APPROVED`, `PM_APPROVED`, `GA_PROCESSED`, `REJECTED`, `NEEDS_REVISION` | `store/index.ts` `addStatusHistory`, `lib/notifyStatusChangeWA.ts`, `lib/waMessageTemplates.ts` |
| GA mengedit TRF (status tetap) | Karyawan | Pesan "diedit", bukan "disetujui" | `editAndApproveTRF` |
| GA selesai memproses | Karyawan | Dokumen tiket/voucher terlampir | `lib/notifyTravelDocumentsWA.ts` |
| Early Recall | Karyawan | Template di `earlyRecallWaMessageTemplates.ts` | Helper `notifyEmployeeEarlyRecallWA` **tidak dipanggil** dari frontend, kemungkinan dari server [DB?] |

Sistem lama: semua pengiriman **dipicu dari browser** tanpa `await`, sehingga notifikasi hilang kalau tab ditutup.

**Backend baru:** pesan WhatsApp ditulis ke `notification_outbox` dalam transaksi yang sama dengan perubahan status, lalu dikirim worker di API (`apps/api/src/notifications/worker.ts`) dengan retry. Nomor di luar `WA_ALLOWLIST` dicatat `SKIPPED`. Dokumen GA dikirim sebagai link bertanda tangan yang terikat ke file dan berlaku 72 jam. Approver berikutnya mendapat notifikasi in-app (lihat bagian berikut), bukan WhatsApp.

Untuk `GA_PROCESSED`, pesan status juga memberi petunjuk mengunduh tiket/voucher dari detail TRF di aplikasi bila lampiran WhatsApp tidak muncul. Menurut [dokumentasi Fonnte](https://docs.fonnte.com/api-send-message/), parameter `url` untuk lampiran hanya tersedia pada paket Super/Advanced/Ultra, dan respons `status: true` dapat berarti pesan baru masuk antrean. Jadi status `SENT` pada outbox berarti permintaan diterima Fonnte, **bukan bukti lampiran sudah sampai di perangkat**. Jika baris memuat lampiran, `last_error` berisi keterangan bahwa pengiriman akhir belum terverifikasi, termasuk saat Fonnte menerima antrean. Respons penolakan yang memuat alasan dikenal dicatat sebagai kegagalan untuk retry; ID permintaan dan pesan lampiran yang diterima antrean dicatat tanpa token, nomor, atau URL dokumen. [Status pesan Fonnte](https://docs.fonnte.com/message-status/) mencakup `Url unreachable` setelah proses pengiriman.

Satu baris outbox bisa berisi beberapa pesan: teks status dan satu pesan per dokumen. Kolom `delivered_parts` mencatat pesan yang sudah diterima Fonnte, sehingga retry hanya mengirim sisanya dan satu dokumen yang ditolak tidak menahan dokumen lain. Fonnte menolak file 4 MB ke atas, sedangkan upload menerima sampai 10 MB. Dokumen sebesar itu tidak dilampirkan; karyawan menerima pesan untuk mengunduhnya dari detail TRF.

Pemilik telah mengonfirmasi upgrade paket pada 22 Desember 2026. Pada percobaan pengiriman ulang berikutnya, Fonnte mengambil dokumen dengan HTTP 200 lalu menolak lampiran. PR #169 menambahkan nama file berekstensi pada URL unduhan dan pencatatan alasan penolakan. Setelah PR #169 dirilis pada hari yang sama, pengiriman ulang dokumen yang sama diterima Fonnte, dan pemilik memastikan PDF masuk ke WhatsApp serta bisa dibuka. Alasan penolakan sebelumnya tidak tercatat, jadi ekstensi URL adalah penyebab yang paling mungkin, bukan yang terbukti langsung. Lampiran PNG/JPG belum diuji di production.

## In-app

Tabel `notifications` (penerima `user_id`, judul, pesan, status dibaca). `apps/web/src/store/notificationStore.ts`, `components/common/NotificationBell.tsx`. Klik notifikasi membuka detail TRF.

Sistem lama hanya membuat notifikasi in-app untuk HR Edit & Approve dan GA Edit. Sejak #14, notifikasi ditulis di transaksi yang sama dengan perubahan status (`apps/api/src/modules/trf/workflowRepository.ts`):

| Pemicu | Penerima | Judul |
|---|---|---|
| TRF menjadi `SUBMITTED` (kirim baru, kirim draft, kirim ulang revisi) | ADMIN_DEPT aktif, department sama | `TRF … menunggu verifikasi Anda` |
| `PENDING_APPROVAL` | HOD aktif, department sama | `TRF … menunggu approval Anda` |
| `HOD_APPROVED` / `HR_APPROVED` | HR / PM aktif | `TRF … menunggu approval Anda` |
| `PM_APPROVED` | GA aktif | `TRF … menunggu proses tiket/voucher` |
| `NEEDS_REVISION` | Pemilik TRF | `TRF … perlu direvisi` (pesan = alasan revisi) |
| `GA_PROCESSED` | Pemilik TRF | `Tiket/voucher TRF … sudah siap` (pesan = pesan GA) |
| Reject, pembatalan, HR Edit & Approve, GA Edit | Pemilik TRF | seperti sebelumnya |

Pelaku perubahan tidak menerima notifikasinya sendiri. Draft tidak memberi notifikasi. Notifikasi WhatsApp lewat `notification_outbox` tidak berubah.

## Badge menu

Dihitung di browser dari data TRF yang sudah dimuat: jumlah TRF menunggu verifikasi, approval, atau proses sesuai peran, ditambah Early Recall yang perlu tindakan dan antrean roster. `apps/web/src/layout/MainLayout.tsx`
