# Pengelolaan Deleted Audit — 29 Desember 2026

Status terbaru: migrasi **273 applied di produksi** pada 29 Desember 2026 sekitar
21.18 WIB, setelah Owner meminta penerapan melalui chat. Database `aclean-live-db`
PostgreSQL 17.6; aplikasi live terverifikasi `68c3f1b`, health HTTP 200 / healthy.
Tidak ada purge audit nyata, mutasi bisnis, perubahan cron, atau deploy oleh agen.
Tahap lokal/push sebelumnya selesai sebelum mandat penerapan ini.

## Kontrak pengguna

- Daftar awal **Belum diperiksa**. Pilih entri atau **Pilih halaman ini** (25 entri),
  lalu **Sudah diperiksa / Arsipkan**. Konfirmasi menampilkan jumlah yang dipilih.
- Status **Arsip / sudah diperiksa** menyimpan snapshot dan mendukung pembukaan
  snapshot, Restore yang sudah ada, dan **Kembalikan ke aktif**. Arsip disimpan di
  database dan berlaku lintas perangkat Owner, bukan localStorage/cache browser.
- **Hapus permanen** hanya untuk arsip. Owner harus mengetik `HAPUS N` sesuai
  jumlah pilihan. Penghapusan menghilangkan snapshot/log sumber terpilih dari
  database aktif. Tidak menghapus invoice, order, pembayaran, atau objek media.
  Snapshot yang dihapus tidak dapat digunakan untuk Restore dari halaman ini.
- Pilihan berlaku pada halaman yang terlihat, bukan semua hasil pencarian. Ganti
  halaman/tab/filter/Refresh mengosongkan pilihan; tidak ada hapus massal tersembunyi.
- Pencarian customer/user, rentang tanggal WIB (kedua hari inklusif), jenis action,
  dan penyebab berjalan di database. Total bukan lagi panjang array berlimit 500.
  Kartu/tab menghitung status + tanggal/customer/user; action/penyebab mempersempit
  hasil tab aktif. Payload snapshot hanya diambil untuk halaman yang diminta.
- UI hanya mengklaim berhasil sesudah DB mengembalikan jumlah yang sesuai. Error
  tidak mengulang mutasi otomatis; klik coba ulang dalam dialog yang sama memakai
  request ID yang sama dan receipt DB mencegah tindakan ganda setelah respons hilang.
  Receipt hanya merekam ID sumber, operasi, jumlah, UID pelaku, dan waktu.

## Database dan keamanan

Migrasi 273 tidak membersihkan data saat di-install. Dua tabel baru memiliki
GRANT eksplisit dan RLS SELECT khusus Owner aktif; aplikasi tidak mendapat hak
INSERT/UPDATE/DELETE langsung. RPC read/write mengecek profil Owner aktif dari
`auth.uid()` pada setiap panggilan. Helper sumber dan trigger tidak bisa dipanggil
langsung oleh anon/authenticated. Tidak ada perluasan akses Admin.

| Lapisan | Owner aktif | Admin/Finance/Teknisi/Helper/nonaktif/tanpa profil/anon |
| --- | --- | --- |
| Menu App.jsx dan view DeletedAuditView | Diizinkan | Ditolak |
| RPC daftar, arsip, batal arsip, purge | Diizinkan | Ditolak |
| Tabel review/receipt langsung | SELECT | Tidak ada baris / ditolak |
| Mutasi langsung tabel review/receipt | Ditolak | Ditolak |

Mutasi maksimal 100 ID unik per request (UI 25), mengunci baris sumber dan
memvalidasi seluruh batch sebelum menulis. Satu ID hilang/di luar scope/status
berubah membatalkan seluruh transaksi dengan `PT409`; tidak memakai `40001`.
ID dari tabel sumber dikirim sebagai string untuk menjaga presisi bigint; lookup
memakai tipe primary key asli tabel melalui `jsonb_populate_record`, juga cocok
dengan ID UUID. Yang dapat dikelola hanya DELETE invoice/order serta empat action
high-risk yang memang ditampilkan; UPDATE audit/tabel lain/log teknis ditolak.

Retensi otomatis yang sudah ada **tetap berlaku**, termasuk pada arsip. Migrasi
195 mendefinisikan audit_log >90 hari sebagai kandidat cleanup; sebagian agent_logs
bisnis dikecualikan. Aktivasi/definisi runtime retensi belum diverifikasi ulang.
Trigger baru menghapus marker review bila sumber dibersihkan (manual atau retensi),
agar marker tidak menjadi orphan. Receipt tindakan tidak ikut terhapus lewat UI.
Purge tidak menghapus salinan backup historis dan tidak menjamin file database OS
langsung mengecil; ruang PostgreSQL dapat dipakai ulang menurut pemeliharaannya.

## Urutan penerapan

1. Periksa ulang main, skema/GRANT/RLS/trigger target produksi, profil Owner, dan
   backup yang berlaku. Fixture lokal membuktikan kontrak SQL terisolasi; bukan
   bukti skema atau kapasitas VPS saat ini. Preflight baca-saja contoh:

   ```sql
   SELECT table_name,column_name,data_type
   FROM information_schema.columns
   WHERE table_schema='public' AND table_name IN ('audit_log','agent_logs','user_profiles')
   ORDER BY table_name,ordinal_position;
   SELECT tablename,policyname,cmd,roles,qual,with_check FROM pg_policies
   WHERE schemaname='public' AND tablename IN ('audit_log','agent_logs','user_profiles');
   SELECT event_object_table,trigger_name,action_statement FROM information_schema.triggers
   WHERE event_object_schema='public' AND event_object_table IN ('audit_log','agent_logs');
   ```

2. Setelah ada mandat penerapan DB, jalankan
   `migrations/273_deleted_audit_review_and_purge.sql` pada target yang diverifikasi.
   Tidak ada runner migrasi otomatis. Verifikasi fungsi, grants, RLS dan trigger
   terpasang; uji role nyata dengan fixture dalam transaksi rollback. Uji dua sesi
   terhadap ID sama sebelum menyatakan concurrency produksi tervalidasi.
3. Deploy SHA aplikasi yang menyertakan fitur ini, kemudian periksa build SHA dan
   uji Owner baca-saja. Tidak perlu menghapus audit nyata untuk smoke read-only.
   Tanpa migrasi, halaman menampilkan pesan migrasi belum siap dan menonaktifkan
   pengelolaan. Deploy aplikasi saja belum membuat fitur berfungsi.

## Bukti lokal

- `node scripts/test-deleted-audit-db.mjs` dan mode `AUDIT_AGENT_ID_TYPE=bigint`: masing-masing 82 assertion lulus; mencakup
  role/RLS/grants, instalasi dua kali, 531 entri, tanggal WIB, bigint/UUID,
  archive/undo, scoped purge, receipt/replay, trigger retensi, dan data bisnis utuh.
- `npx playwright test --config e2e/deleted-audit.config.js`: 12 tes lulus pada
  desktop dan emulasi HP; flow arsip/undo/purge, batal, konfirmasi hitungan,
  paging/filter, sumber order/high-risk, kegagalan/response hilang, respons filter terlambat, dan non-Owner.
  Transport sintetis memblokir domain eksternal; bukan login/browser produksi.
- `npm run lint`, `npm run typecheck`, `npm run check:migrations`, `npm test`
  (190 file / 2.025 tes), `npm run build` lulus. Warning import React build lama
  tetap ada; nomor gap/dobel migrasi historis tetap tercatat oleh checker.

## Penerapan dan verifikasi produksi — 29 Desember 2026

- Preflight READ ONLY memeriksa seluruh kolom sumber, tipe PK bigint pada kedua
  tabel, constraint, RLS/GRANT, trigger, dan profil aktif/nonaktif. Kelima fungsi
  serta dua tabel baru belum ada sebelum penerapan. Tidak mengubah policy tabel
  sumber yang sudah ada.
- Status layanan backup harian terakhir `Result=success`, keluar 0 pada 02.19 WIB.
  Ini status layanan, bukan restore baru. Definisi skema sumber disimpan root-only
  sebelum perubahan pada `/etc/aclean-prod-migration/migration-273-20261229/schema-before.sql`;
  SHA256 `bb3bc33bb039cfc037e7bd7e76f561de7813e5c87667979488007e084d4dd2f0`.
- SQL sumber sama dengan commit fitur `68c3f1b`; SHA256
  `199495fa23ee227a80237627b3b83c8db0aedba0c7027dcca1ee584b92d1815d`, cocok
  lokal/VPS. Body migrasi dijalankan lewat psql `ON_ERROR_STOP` dalam transaksi
  berpengaman, dengan lock sumber singkat dan statement timeout 20 detik.
- Fixture audit/agent memakai ID negatif eksplisit, tanpa menggeser sequence dan
  tanpa membuat invoice/order/pembayaran. Dalam savepoint, simulasi JWT Owner
  nyata lulus read, paging >500, arsip/batal arsip, snapshot, konfirmasi purge,
  replay receipt, penolakan batch di luar scope, dan cleanup marker. Sebanyak
  25 profil nyata non-Owner (termasuk nonaktif), sesi tanpa profil, serta anon
  ditolak. Ini simulasi role database, bukan login Auth/browser seluruh staf.
- Savepoint fixture di-rollback sebelum COMMIT skema. Jumlah dan hash kumpulan ID
  sumber dalam transaksi sama: audit_log 24.475 dan agent_logs 36.142. Bukan
  fingerprint isi penuh semua tabel bisnis. Instalasi hanya DDL dan fixture yang
  di-rollback; tidak menjalankan mutasi tabel bisnis atau purge audit nyata.
- Setelah COMMIT, baca-ulang membuktikan lima fungsi, dua tabel ber-RLS/grant
  eksplisit dan dua trigger aktif. Tabel review/event kosong; seluruh fixture nol.
  RPC Owner mengembalikan invoice 16, order 77, gratis 75, high-risk 677, dengan
  maksimal 25 baris per halaman; satu sampel query masing-masing 13–21 ms.
  Ini pengamatan singkat, bukan uji beban atau SLA.
- Uji dua koneksi PostgreSQL: koneksi pertama menahan row lock; koneksi kedua
  memperoleh penolakan lock timeout sekitar 3.047 ms. Keduanya ROLLBACK, tanpa
  marker/receipt permanen. Baca-ulang terakhir tetap nol fixture/review/event.
- `NOTIFY pgrst, 'reload schema'` dikirim setelah COMMIT. Penerapan melalui psql,
  tidak menambah riwayat runner migrasi otomatis yang tidak digunakan repo ini.
- Health publik `app.aclean.id/api/health` HTTP 200, `healthy`, versi `68c3f1b`.
  Aplikasi fitur sudah live saat verifikasi; tidak perlu redeploy untuk migrasi.
  Browser bisnis nyata belum dijalankan agen. Owner dapat Refresh Deleted Audit.
- Bukti root-only: folder `/etc/aclean-prod-migration/migration-273-20261229/`
  berisi SQL sumber, wrapper `apply-guarded.sql`, `apply.log`, backup skema dan
  `verified.json`. Tidak berisi dump baru data pelanggan atau salinan secret.

Tidak ada jaminan angka probabilitas produksi dari hasil ini. Keberhasilan
penerapan dan pemeriksaan di atas sudah diamati; uji browser Owner nyata tetap
terpisah dari simulasi role database.
