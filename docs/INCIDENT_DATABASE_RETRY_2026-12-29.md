# Gangguan REST database — 29 Desember 2026

## Bukti dan penyebab

- UptimeRobot melaporkan `/api/health` HTTP 503 mulai 16.13.47 WIB.
- Pemeriksaan publik 16.38–16.41 WIB: halaman app 200; health database
  `fail:timeout` pada batas 3 detik; Auth 200 sekitar 0,3 detik. HEAD REST
  `agent_logs?select=id&limit=1` berakhir 504 sekitar 10 detik.
- SSH pulih setelah Owner menyambungkan akses. Sekitar 16.43 WIB load host
  26–31; CPU hampir tanpa idle. Container `aclean-live-db` sekitar 96% CPU
  pada batas satu CPU; REST sekitar 27%. Disk 29% terpakai, RAM available
  sekitar 2,6 GiB; swap hampir penuh bukan bukti penyebab primer.
- PostgREST berjalan pada `postgrest/postgrest:v14.18`. Sepuluh koneksi worker
  authenticator bergantian mengeksekusi/menunggu lock `save_keep_note`;
  satu worker juga teramati pada `approve_invoice_atomic` (keduanya termasuk
  sepuluh worker pada snapshot awal). Backend tertua terkait mulai 11.36 WIB.
  Timestamp query terus maju dalam hitungan milidetik meski backend berjam-jam.
  Ini retry transaksi di server, bukan bukti browser mengirim ribuan request.
- Fungsi memakai `RAISE ... ERRCODE='40001'` untuk konflik versi permanen.
  PostgREST 14 mengulang kode serialization failure tersebut; semua slot pool
  terisi. Log REST ringkas memuat sembilan `PGRST003`/504 pada sampel 60 detik.
  `pg_stat_database.xact_rollback` sekitar 1,23 miliar, nilai kumulatif sejak
  statistik dimulai dan **bukan** jumlah rollback yang seluruhnya diatribusikan
  ke insiden ini.

Mekanisme sesuai [panduan resmi Supabase](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b).
Pemeriksaan ini tidak menentukan perangkat/pengguna mana yang mengawali konflik.

## Perbaikan produksi

Owner meminta diagnosis dan perbaikan melalui chat pada 29 Desember 2026.
`origin/main` dibaca ulang; HEAD dan origin sama-sama `06380ad` dan nomor
migrasi tertinggi sebelumnya 271. Perubahan lokal lain dipertahankan.

- Definisi fungsi sebelum perubahan disimpan root-only di VPS pada
  `/etc/aclean-prod-migration/incident-2026-12-29/functions-before.sql`.
  Ini backup definisi fungsi, bukan dump database atau backup baru seluruh VPS.
- Migrasi forward `272_business_conflict_no_transaction_retry.sql` mengganti
  hanya assignment ERRCODE konflik bisnis menjadi `PT409` pada 20 fungsi
  yang terpasang. Pesan, idempotensi, pengecekan versi, izin dan logika transaksi
  dipertahankan. Tidak mengubah baris invoice/pembayaran/catatan historis.
- Percobaan awal sebagai `postgres` ditolak karena `save_keep_note` dimiliki
  `supabase_admin`; transaksi rollback. Penerapan ulang sebagai administrator
  Supabase commit sekitar 16.47 WIB. ACL, owner, SECURITY DEFINER, dan proconfig
  seluruh fungsi public dibandingkan sebelum commit dan tetap sama; kode
  `ERRCODE='40001'` eksplisit tidak tersisa pada fungsi public saat verifikasi.
- Worker lama terlepas setelah perubahan. Eksekusi penghentian backend dengan
  filter role, versi, waktu mulai, dan hash dua query bermasalah mencocokkan
  **nol backend**; tidak ada backend dihentikan oleh perintah itu. Tidak ada
  restart PostgreSQL/PostgREST, perubahan timeout/pool, atau upgrade image.

## Verifikasi dan batas

- Pukul 16.48.05 WIB `/api/health` 200, `healthy`, DB/Auth `ok`, durasi 133 ms,
  build app masih `06380ad`. Pukul 16.49 CPU DB sekitar 0,02%, REST 0,06%.
  Kenaikan counter rollback berhenti antara dua pembacaan setelah pemulihan.
  Verifikasi ulang pukul 16.51.30 WIB tetap 200/healthy, durasi health 86 ms;
  halaman app 200 sekitar 144 ms. Migrasi final dijalankan ulang: nol fungsi
  perlu diubah (idempoten), dan salinannya disimpan di direktori bukti VPS.
- Uji di VPS dengan role authenticated dan UID Owner/Admin aktif nyata lulus:
  simpan fixture, replay idempoten, konflik save/delete PT409, tombstone dan
  larangan resurrect; Finance/Teknisi/Helper/nonaktif ditolak; anon tidak punya
  EXECUTE. Seluruh fixture di-rollback; pemeriksaan sisa fixture nol.
- PGlite menguji migrasi berulang, metadata keamanan tetap, konflik PT409,
  fungsi lain tidak diubah, serta alur simpan/replay/hapus dan pembatasan role.
- Patch frontend/API pendamping disiapkan lokal agar Keep/Jadwal mengenali
  PT409, voucher tetap 409 dan pembayaran grup menampilkan konflik yang pasti
  ditolak. Dukungan kode lama 40001 dipertahankan untuk kompatibilitas.
  Owner kemudian meminta push patch ke `main` dan akan deploy manual di Coolify.
  Patch pendamping disertakan dalam commit rilis ini; deployment tidak dijalankan
  agen. Produksi terakhir diverifikasi masih build `06380ad`. Build lama tetap
  menerima pesan kegagalan, tetapi pengenalan khusus konflik PT409 pada Keep
  dan Jadwal membutuhkan deploy commit baru.
- `npm run check:migrations` kini menolak assignment ERRCODE 40001 atau raise
  serialization failure eksplisit pada migrasi 272 dan yang lebih baru. File
  historis dipertahankan; migrasi 272 memperbaiki fungsi terpasang. Guard ini
  mengizinkan penanganan serialization failure asli dan memiliki tes regresi.
- Verifikasi lokal final: lint, typecheck, 2.022 tes Vitest (190 file),
  `check:migrations`, `git diff --check`, dan tes PGlite lulus. Build produksi
  lokal juga lulus; warning ukuran chunk/import React tetap ada.
- Fonnte `fail:device_disconnected` tetap teramati. Whacenter `ok`. Fonnte
  terputus terpisah dari diagnosis 503 database dan tidak diubah dalam perbaikan ini.

Jangan mengembalikan kode konflik bisnis menjadi 40001 pada PostgREST 14.
Konflik harus dikembalikan kepada pengguna, bukan diulang tanpa perubahan input.
