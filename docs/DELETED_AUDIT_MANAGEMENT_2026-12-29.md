# Pengelolaan Deleted Audit — 29 Desember 2026

Status: perubahan lokal untuk ditinjau di `main`. Migrasi **273 pending**, belum
diterapkan ke produksi oleh pekerjaan ini. Tidak ada penghapusan audit/data bisnis
produksi, perubahan cron, penerapan database, atau deploy dalam pekerjaan ini.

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

- `node scripts/test-deleted-audit-db.mjs`: 82 assertion lulus; mencakup
  role/RLS/grants, instalasi dua kali, 531 entri, tanggal WIB, bigint/UUID,
  archive/undo, scoped purge, receipt/replay, trigger retensi, dan data bisnis utuh.
- `npx playwright test --config e2e/deleted-audit.config.js`: 12 tes lulus pada
  desktop dan emulasi HP; flow arsip/undo/purge, batal, konfirmasi hitungan,
  paging/filter, sumber order/high-risk, kegagalan/response hilang, respons filter terlambat, dan non-Owner.
  Transport sintetis memblokir domain eksternal; bukan login/browser produksi.
- `npm run lint`, `npm run typecheck`, `npm run check:migrations`, `npm test`
  (190 file / 2.025 tes), `npm run build` lulus. Warning import React build lama
  tetap ada; nomor gap/dobel migrasi historis tetap tercatat oleh checker.

Tidak ada jaminan angka probabilitas produksi dari tes ini. Status lokal cukup
untuk review/push; penerapan migrasi dan verifikasi runtime tetap langkah terpisah.
