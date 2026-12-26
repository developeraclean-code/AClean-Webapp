# Format nama customer — 26 Desember 2026

Pemeriksaan baca-saja VPS pukul 22.25 WIB: customers berisi 1.850 baris;
80 nama belum seluruhnya kapital, tidak ada nama kosong, dan empat nama
memiliki spasi ganda. Pengelompokan awalan: BAPAK 841, IBU 812, PT 69,
varian sapaan MR 3, lainnya/tanpa sapaan 125. Awalan yang berbeda tidak
otomatis salah: perusahaan, toko dan kontak dapat memiliki format berbeda.
Sembilan kelompok nama kapital/trim memiliki lebih dari satu customer,
namun tidak ditemukan pasangan phone + nama kapital/trim yang sama.
Ini tidak membuktikan semua identitas pelanggan unik secara fisik.

Migrasi 271 mengubah nama menjadi upper(trim(name)) saat
INSERT atau UPDATE kolom name dan menolak pasangan phone/nama yang sudah
ada meski nama lama mixed-case. Tidak ada backfill atau penggabungan data.
Form Customer menampilkan input nama baru dalam kapital dan menyimpan
kapital saat edit. Tidak ada penambahan sapaan atau perubahan spasi internal.
Aturan database mencakup jalur penulisan selain form; frontend perlu deploy
agar penyesuaian form tampil.

Uji database sintetis lulus untuk insert, edit nama, perubahan kolom lain
tanpa mengubah nama lama, penolakan duplikat, nomor HP berbeda, replay
ON CONFLICT, dan rerun.

Atas instruksi Owner, migrasi 271 diterapkan pada database VPS melalui psql
dalam satu transaksi, COMMIT terkonfirmasi. Uji sesi Owner/Admin/Finance
untuk insert, edit dan ON CONFLICT lulus; Teknisi/Helper tetap ditolak.
Semua fixture diuji dalam savepoint yang di-rollback. Baca ulang pukul
22.34 WIB: trigger aktif, total customer tetap 1.850, nama belum kapital
tetap 80, fingerprint id/name/phone sebelum dan sesudah sama:
`a4a9cb8e67492002b5aeee1304afabca`. Tidak ada backfill nama historis.
Database tidak memiliki tabel `supabase_migrations.schema_migrations`;
penerapan dibuktikan melalui objek/fungsi, bukan ledger otomatis.
Penyesuaian form frontend belum diverifikasi pada aplikasi produksi.
