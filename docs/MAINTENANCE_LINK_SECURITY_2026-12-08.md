# Guard tautan maintenance — 8 Desember 2026

## Temuan baca-saja

Pemeriksaan PostgreSQL 17.6 pada `aclean-live-db` menemukan EXECUTE untuk role `anon` pada fungsi `public.link_order_maintenance_atomic(text,uuid,boolean,text)`. Fungsi `SECURITY DEFINER` memakai `IF role_name NOT IN (...)`; di SQL nilai NULL tidak memenuhi kondisi tersebut. Simulasi role `anon` dan `authenticated` tanpa profil dalam transaksi READ ONLY, menggunakan argumen fiktif, mencapai validasi input bisnis alih-alih ditolak oleh guard. Pengujian tidak memakai ID produksi, tidak menulis data, dan tidak membuktikan pemanggilan HTTP eksternal atau adanya penyalahgunaan.

## Patch lokal

Migrasi `259_maintenance_link_role_guard.sql` memperbaiki hanya guard pada definisi terpasang, menghentikan migrasi jika definisi menyimpang, mencabut EXECUTE dari PUBLIC dan `anon`, serta mempertahankan `authenticated` dan `service_role`. API aplikasi hanya memanggil RPC ini melalui service role setelah pemeriksaan Owner/Admin. Nomor 259 menghindari 257/258 yang sudah ada di worktree lain. Migrasi tidak mengubah data bisnis, invoice, atau job.

## Bukti dan batas

- Uji PostgreSQL sintetis `node scripts/test-maintenance-link-role-db.mjs`: anon, role kosong, Helper, Teknisi ditolak; Owner, Admin, service role berhasil; migrasi dapat diulang dan menolak definisi menyimpang.
- Lab `supabase-db` PostgreSQL 17.6: pengujian dilakukan dengan pemilik fungsi `supabase_admin` dalam transaksi yang di-rollback; ACL anon hilang dalam transaksi dan sesi tanpa profil ditolak. Percobaan pertama dengan role `postgres` gagal karena bukan pemilik fungsi dan tidak disimpan. Ini bukan penerapan permanen atau uji seluruh role nyata.
- Production: hanya inspeksi dan simulasi READ ONLY dengan ID fiktif. Migrasi **belum diterapkan**. Sebelum penerapan verifikasi kembali SHA file, owner fungsi, ACL/definisi terkini, backup, dan lakukan penerapan terkontrol sesuai otorisasi eksplisit; verifikasi guard serta role setelahnya tanpa mengubah data bisnis.
- Audit awal menemukan sembilan job maintenance berlaporan terverifikasi dan berunit tanpa log unit; delapan memiliki invoice PAID dan satu belum memiliki invoice. Ini daftar kandidat untuk audit, bukan bukti kesembilan data harus dibuat ulang. Tidak ada perbaikan data historis yang dilakukan.
- Perbaikan autolog yang aman untuk retry serentak tetap pekerjaan terpisah dan belum tercakup patch ini. Kesiapan operasional 90% belum terukur.
