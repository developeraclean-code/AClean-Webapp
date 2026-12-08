# Maintenance: perbaikan keandalan — 8 Desember 2026

Paket aplikasi lokal ini memperbaiki ringkasan yang sebelumnya dapat terlihat bersih saat data gagal dibaca, serta menunjukkan unit tanpa jadwal dan PIC kosong. Ringkasan membaca halaman data dan gagal tertutup bila respons tidak lengkap atau melampaui batas. Label hijau hanya menyatakan tidak ada indikator masalah yang terdeteksi, bukan jaminan kesehatan aset.

Impor CSV menerima koma dan baris baru dalam kolom berkutip, memvalidasi baris sebelum penyimpanan, dan menyimpan satu per satu. Kegagalan menghentikan impor dan meminta operator memeriksa hasil tersimpan sebelum mengulang; respons yang terputus tidak menjamin baris terakhir gagal. Foto log manual yang gagal memiliki antrean retry dan harus diselesaikan atau dibuang secara sengaja sebelum simpan. Foto riwayat yang tidak dapat ditampilkan diberi penanda tanpa menyimpulkan objek terhapus.

Di layar maintenance, aksi perusahaan dan unit diubah menjadi nonaktifkan/arsipkan agar sejarah tetap tersedia. Endpoint hapus lama masih ada untuk kompatibilitas; ini belum menjadi pengaman database terhadap pemanggil lama atau akses langsung. Pemeriksa link kini juga membandingkan unit laporan dengan log yang tercatat dan menampilkan perbedaan untuk audit manual. Audit tetap berbatas jendela waktu dan ukuran permintaan; hasilnya bukan audit menyeluruh semua objek R2.

Pada audit awal, autolog belum menggunakan transaksi/idempotensi database dan SSH VPS timeout. Status perbaikan berikutnya dicatat di bagian kandidat dan penerapan di bawah. Belum ada audit fisik objek foto, browser dengan akun teknisi/helper nyata, atau pengukuran keberhasilan operasional yang membuktikan skor 90%.

## Kandidat autolog atomik — 8 Desember 2026

Migrasi lokal 260 dan pemanggil aplikasi yang menyertainya adalah satu paket: indeks unik untuk pasangan order-unit, RPC khusus service role yang mengunci order dan unit, memeriksa ulang versi laporan, serta mencatat log dan temuan dalam satu transaksi. Trigger database memperbarui jadwal. Log lama yang tidak sesuai dihentikan untuk audit manual; tidak ada pengisian ulang otomatis sembilan kandidat historis. Tombol Cek Link menawarkan pencatatan ulang oleh admin bila unit laporan telah lengkap. Aplikasi baru gagal tertutup bila RPC belum ada. Jangan deploy aplikasi baru sebelum migrasi yang cocok diterapkan dan diverifikasi.

Uji lokal PostgreSQL/WASM mencakup izin, laporan berubah, rollback, jadwal, temuan, dan replay. Delapan panggilan bersamaan pada container PostgreSQL 15 sementara tanpa jaringan menghasilkan dua log untuk dua unit, satu temuan, dan tujuh replay; container dibersihkan otomatis. PostgreSQL 17 lab dengan skema dan trigger nyata lulus fixture fiktif log/temuan/jadwal/replay dalam transaksi rollback. Ini bukan uji browser staf nyata, uji beban produksi, atau bukti tingkat keberhasilan operasional 90%. Status penerapan produksi/deployment dicatat di bawah.

## Penerapan database produksi — 8 Desember 2026

Setelah owner menginstruksikan seluruh perbaikan, migrasi 260 (SHA256 `b10a9ad7d4ff36f52bbf8aa38365ff703d3f656625f0b3df151454dd30a3d7fc`) diterapkan ke `aclean-live-db` melalui psql dengan ON_ERROR_STOP dan COMMIT sukses. Indeks `idx_maintenance_logs_order_unit_260` terbukti unik, valid, dan siap; EXECUTE RPC: anon=false, authenticated=false, service_role=true. Uji READ ONLY service role dengan input fiktif mencapai validasi RPC. Agregat log dan temuan sebelum dan sesudah sama: 990 dan 28; pasangan order-unit duplikat 0. Ini bukan fingerprint menyeluruh. Tidak ada backfill sembilan job atau mutasi invoice. Migrasi dijalankan langsung via psql, bukan melalui pencatatan riwayat migrasi otomatis.

Aplikasi produksi saat inspeksi menunjukkan `SOURCE_COMMIT=690e579491d00a8e72ba6eb00722a4200e970851`; penanda `ACLEAN_BUILD_SHA` lama tidak digunakan sebagai bukti SHA image. RPC baru belum digunakan sampai aplikasi kandidat yang memanggilnya dirilis. Tidak ada deployment oleh pekerjaan ini. Perlu uji staf nyata dan pengukuran operasional setelah owner merilis SHA yang telah diuji.

## Ringkasan integritas produksi baca-saja — 8 Desember 2026

Pemanggilan audit operasional `audit_operational_integrity_216()` dengan konteks service role dalam transaksi READ ONLY menghasilkan: `invoice_maint_yatim` 1, `unit_code_dup` 9 kelompok, `unit_ids_other_client` 15 referensi, dan `unit_active_no_interval` 53 unit (info). Angka ini adalah kandidat pemeriksaan; kode unit ganda dapat memerlukan penilaian konteks aset dan jumlah referensi berbeda dari jumlah order. Tidak ada data atau invoice historis yang dikoreksi. Dari 990 log maintenance, 612 memiliki metadata foto dan 378 tidak memiliki foto; nol memiliki format kolom foto non-array. Foto opsional pada sebagian alur dan metadata bukan bukti objek R2 tersedia; jangan menyebut angka tersebut sebagai jumlah foto hilang. Audit baca-saja belum memeriksa objek R2 satu per satu.
