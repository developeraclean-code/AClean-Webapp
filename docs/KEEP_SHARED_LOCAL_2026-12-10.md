# Keep bersama — kandidat lokal 10 Desember 2026

Aplikasi masih kandidat lokal; status penerapan migrasi VPS dan bukti
verifikasinya dicatat pada bagian penerapan di bawah. Preview mandiri `preview/keep/`
masih menggunakan penyimpanan browser dan tidak tersambung ke database.

Pada aplikasi dengan klien Supabase, Keep membaca `keep_notes`, menyimpan via
`save_keep_note`, dan memuat ulang setiap 15 detik. Tabel dan riwayat memakai
RLS untuk Owner/Admin aktif, tanpa akses tulis langsung untuk authenticated.
RPC menggunakan versi dan id mutasi, serta mempertahankan lima versi server.
Draf yang belum tersimpan hanya di memori; tidak ditulis ke browser. Konflik
menahan draf dan membutuhkan pengguna menyalin draf sebelum memilih versi server.
Jika jaringan putus, pengguna harus menunggu simpan sukses sebelum keluar.

Catatan preview browser yang sudah ada tidak diimpor otomatis. Jalur Planning
Keep masih pratinjau dan belum membuat order; integrasi Planning memerlukan
pengamanan hubungan sumber dan idempotensi tersendiri.

Bukti lokal: `scripts/test-keep-shared-db.mjs` menggunakan PGlite dan profil
fiktif; `src/lib/__tests__/keepSharedStore.test.js` menguji konflik serta retry.
Uji browser dua sesi menggunakan server tiruan dan tidak menyentuh produksi.
Sebelum rilis: verifikasi skema/RLS/grant dan nomor migrasi pada target aktual,
uji sesi Owner/Admin dan peran lain pada database terisolasi, uji konflik dan
pemulihan koneksi, lalu review prosedur migrasi dan deployment terpisah.

## Penerapan VPS — 10 Desember 2026

Migrasi lokal diberi nomor `262_shared_keep_notes.sql` setelah pemeriksaan
`origin/main` dan diterapkan pada `aclean-live-db` di namespace
`aclean-production` dalam satu transaksi. Backup produksi terakhir yang
teramati berhasil pukul 02.18 WIB pada tanggal yang sama. PostgREST diminta
memuat ulang skema. Verifikasi transaksi rollback dengan profil aktif nyata:
Owner membuat dan replay idempoten, Admin membaca dan menyimpan versi berikutnya,
riwayat tercatat, konflik versi dan tulis langsung ditolak, Finance tidak dapat
membaca atau menyimpan, dan `anon` tidak memiliki SELECT/EXECUTE. Fixture tidak
tersisa setelah rollback. Permintaan REST dengan kunci anon memberi HTTP 401
SQLSTATE 42501. Ini bukan pengujian browser menggunakan login staf nyata.

Lint, typecheck, build, pemeriksaan nomor migrasi, 1.974 tes Vitest dan tes RPC
PGlite lulus pada kandidat rilis. Halaman Keep mandiri masih preview lokal;
aplikasi tidak akan memakai penyimpanan bersama hingga build baru dirilis.
Impor catatan lama dan konfirmasi Planning dari Keep belum tersedia.
