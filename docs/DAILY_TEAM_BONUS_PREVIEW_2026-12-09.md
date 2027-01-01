# Pratinjau bonus harian tim — 9 Desember 2026

Kandidat ini hanya menampilkan simulasi di tab Komisi berdasarkan data job dan invoice yang sudah dapat dibaca di aplikasi. Mulai tanggal job 1 November 2026; hanya invoice PAID, dikelompokkan berdasarkan tanggal dan susunan anggota. Ambang inklusif: Rp1.250.000 → Rp50.000; Rp1.750.000 → Rp100.000; Rp2.500.000 → Rp150.000. Ambil satu jenjang tertinggi dan bagi rata anggota. Dasar invoice gabungan dialokasikan lewat `buildBonusBillingBases`; jika tidak jelas, kelompok ditahan untuk tinjauan.

HPP harus diketik untuk simulasi dan hanya berada di memori browser. HPP historis otomatis belum tersedia: pemeriksaan agregat produksi 9 Desember menemukan `unit_cost` pada transaksi inventori tertaut belum terisi untuk 530 job lunas yang diperiksa; sumber lain belum diverifikasi. Angka belum dicatat sebagai bonus, tidak masuk Komisi Saya/payroll, tidak punya status pembayaran, dan tidak membayar apa pun. Input hilang ketika bulan diubah atau halaman dimuat ulang. Fungsi ini tidak mengubah database. Bonus per job tetap memakai alur sebelumnya.

Tahap berikutnya memerlukan perancangan dan pengujian penyimpanan idempoten per tanggal/tim, pemeriksaan HPP historis, masa tunggu 30 hari, hak akses dan alur pencairan. Jangan menyimpulkan simulasi ini sudah memenuhi fungsi pencatatan/pembayaran. Rilis aplikasi ini tidak memerlukan migrasi; belum ada pemeriksaan browser atau perhitungan dengan data nyata sesudah deploy.

## Penyaringan kandidat

Kelompok dengan total seluruh invoice lunas teralokasi di bawah Rp1.250.000 disembunyikan otomatis karena HPP tidak negatif. Jika total invoice teralokasi mencapai ambang, tampilkan sebagai kandidat potensial dan jumlahkan seluruh job dalam tim pada tanggal itu; nominal bersih dan kelayakan final tetap menunggu HPP. Kelompok dengan invoice yang belum dapat dipastikan diletakkan pada bagian periksa invoice, bukan dianggap pasti tidak memenuhi. Setelah HPP diisi, kelompok yang ternyata di bawah ambang ditampilkan terpisah agar input tetap dapat diperbaiki. Ini tetap pratinjau tanpa pencatatan atau pencairan bonus, dan bukan deteksi HPP historis otomatis.

## Klarifikasi Complain — lokal 9 Desember 2026

Order yang jenis layanannya masih Complain dilewati dari omzet harian dan tidak ditandai sebagai invoice belum pasti hanya karena gratis. Job yang telah berubah menjadi Repair atau Cleaning memakai aturan invoice lunas biasa; upgrade itu sendiri bukan bukti bahwa seluruh jasa bebas dari garansi atau sudah dibayar. Jika alokasi invoice lunas bernilai positif sementara jenis job masih Complain, tampilkan peringatan untuk pemeriksaan. Perubahan ini disiapkan dalam kode; deployment dan pengujian dengan data nyata belum diverifikasi.

## Pemeriksaan HPP dan aturan pilihan — 26 Desember 2026

Owner mengonfirmasi bonus omzet harian menggantikan bonus freon yang tercakup dalam grup; bila omzet bersih tidak mencapai ambang, bonus freon tetap mengikuti tarif kategori. Pengaturan produksi yang dibaca saat audit menunjukkan freon Rp20.000 per tim. Usulan ini belum disimpan otomatis, dan bonus historis tidak diubah.

Pemeriksaan baca-saja pada empat job grup 6 November 2026 menemukan satu transaksi penggunaan stok untuk job freon tanpa `unit_cost`. Biaya historis yang tercatat tetapi tidak lengkap, nota yang belum disetujui, dan kegagalan membaca sumber historis kini menghalangi fallback otomatis ke estimasi harga saat ini; admin masih harus memeriksa serta mengisi HPP simulasi secara sadar. Sumber historis yang kosong saja tetap dapat menggunakan estimasi invoice. Perubahan ini disiapkan lokal dan belum membuktikan bonus grup tersimpan atau tersedia di produksi.

## Pencatatan bonus grup — disiapkan lokal 26 Desember 2026

Tombol simpan mencatat satu entri bonus tim per tanggal dan susunan anggota ke `order_bonuses`. Rekap bulanan dan Komisi Saya membaca entri yang sama; bonus freon pada grup yang memenuhi kriteria omzet tidak ditambahkan. Freon yang telah dicatat, termasuk yang pernah dibayar lalu di-void, memerlukan pemeriksaan dan tidak diubah otomatis. Data invoice, anggota, tarif dan daftar job diperiksa ulang di database; HPP otomatis dibaca ulang sebelum dikirim dan nilai yang dimasukkan manual memerlukan konfirmasi pengguna. Snapshot biaya dan sumber disimpan untuk audit. Jika hasil penyimpanan tidak pasti, muat ulang dan periksa rekap sebelum tindakan berikutnya.

Migrasi forward `269_daily_team_bonus_records.sql` wajib diterapkan terlebih dahulu agar tombol tersedia. Aplikasi memeriksa keberadaan pengaman database dan tetap memakai tampilan simulasi bila migrasi belum terpasang. Pada tahap persiapan ini migrasi belum diterapkan; lihat hasil penerapan produksi di bawah. Penyimpanan baru sengaja menolak invoice gabungan, team split atau dasar per job yang tidak dapat diverifikasi; kondisi tersebut perlu tinjauan dan implementasi terpisah. Bonus lama tidak dikoreksi atau dibayarkan otomatis.

Verifikasi lokal meliputi unit, RLS/RPC pada database sintetis, pengujian dua koneksi PostgreSQL sintetis, dan uji browser dengan database palsu. Bukti tersebut tidak menggantikan verifikasi role dan alur bisnis setelah migrasi/deploy pada lingkungan yang tepat.

## Penerapan database produksi — 26 Desember 2026

Atas instruksi Owner, migrasi `269_daily_team_bonus_records.sql` dari commit `3b03d1ab18a53d066bfc774aff98f41e01d01ff2` diterapkan ke PostgreSQL VPS dalam satu transaksi dengan `lock_timeout` 3 detik dan `statement_timeout` 30 detik; `COMMIT` terkonfirmasi. Database target tidak memiliki tabel riwayat `supabase_migrations.schema_migrations`, sehingga penerapan ini diverifikasi melalui objek dan dicatat di sini, bukan diklaim masuk ledger migrasi.

Kolom, indeks unik, trigger, dua policy restrictive dan grant RPC diverifikasi; anon tidak dapat menjalankan RPC. Simulasi sesi Owner, Admin, Finance, Teknisi, Helper dan tanpa profil lulus. Penyimpanan Owner, replay idempoten, penolakan freon yang bertabrakan, serta penyimpanan freon biasa diuji dalam transaksi `ROLLBACK` tanpa bonus permanen. Perhitungan simulasi memakai HPP Rp0 semata untuk uji guard, bukan bukti biaya riil atau persetujuan nominal pembayaran. Sebelum dan sesudah, jumlah bonus 426 dan fingerprint `e3b33061c9df06490144292e093074eb` sama; tidak ada bonus `daily_team` tersimpan. Backup R2 terjadwal terakhir tercatat sukses 26 Desember 02.29–02.30 WIB, snapshot `caf03ebe` dan pemeriksaan metadata tanpa error; ini bukan uji restore baru.

Sekitar 13.08 WIB `/api/health` masih melaporkan versi aplikasi `86d6d40`; deploy manual Coolify commit `3b03d1ab18a53d066bfc774aff98f41e01d01ff2` belum dibuktikan. Sesi Auth/browser nyata dan pencatatan bonus produksi setelah deploy belum diuji. Tidak ada pembayaran, perubahan data bonus permanen, atau deploy aplikasi dalam langkah ini.

## Pemeriksaan HPP dua job — 26 Desember 2026

Pemeriksaan baca-saja job `WA-1794277001752` menemukan empat transaksi usage (pipa 6 m, duct tape dua jenis masing-masing 1, breket 1) dengan `unit_cost` NULL. Harga beli inventori saat pemeriksaan menghasilkan estimasi Rp662.000, bukan bukti biaya historis. Job `WA-1794290625233` tidak memiliki usage atau expense material tertaut pada sumber yang dibaca; item kapasitor dalam invoice berlabel `LABOR`, sehingga `invoiceMaterialCostHPP()` melewatinya dan estimasi Rp0 tidak membuktikan biaya sebenarnya Rp0. Kedua job dan grup belum memiliki entri bonus pada saat pemeriksaan. Tidak ada data produksi yang diubah.

## Usulan HPP saat historis tidak lengkap — perubahan lokal 26 Desember 2026

Untuk transaksi stok yang harga historisnya kosong, perubahan lokal menghitung alternatif berdasarkan harga beli inventori saat ini apabila kuantitas dan biaya material dari invoice cocok dengan pemakaian stok dan tidak ada sumber biaya yang belum jelas. Alternatif tampil sebagai estimasi yang perlu diperiksa dan baru masuk simulasi setelah dipilih; sebelum penyimpanan bonus, harga dan pemakaian otomatis dibaca ulang. Harga yang tidak tersedia, kuantitas tidak cocok, biaya yang belum disetujui, atau kegagalan membaca sumber tidak diasumsikan Rp0. Ini tidak mengubah biaya historis atau data produksi. Usulan untuk job kapasitor berlabel `LABOR` masih perlu pemeriksaan terpisah. Penerapan perubahan estimasi ini ke aplikasi produksi belum diverifikasi.

Pemeriksaan endpoint produksi sebelumnya pada 26 Desember 2026 pukul 13.41 WIB melaporkan versi `3b03d1a`; ini bukti versi aplikasi saat diperiksa, bukan bukti semua alur bisnis atau perubahan estimasi lokal ini telah digunakan.

## Rekap bonus dan Performa Tim — perubahan lokal 31 Desember 2026

Rekap & Cetak kini memakai preview omzet harian yang sama dengan Komisi untuk menjelaskan kandidat yang belum disimpan, HPP/alokasi belum pasti, dan invoice belum lunas. Grup yang telah memiliki bonus material tetapi memerlukan review omzet tetap terlihat. Preview tidak menambah bonus tersimpan. Jumlah job berbonus dibedakan dari seluruh penugasan per orang. Kontrak Performa/SLA dan batas aturan lintas hari ada di [TEAM_PERFORMANCE.md](TEAM_PERFORMANCE.md). Artefak audit yang bersumber dari data produksi disimpan lokal dan tidak disertakan dalam commit aplikasi. Patch aplikasi ini belum di-deploy; tidak ada koreksi bonus atau pembayaran produksi.
