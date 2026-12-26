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

Migrasi forward `269_daily_team_bonus_records.sql` wajib diterapkan terlebih dahulu agar tombol tersedia. Aplikasi memeriksa keberadaan pengaman database dan tetap memakai tampilan simulasi bila migrasi belum terpasang. Migrasi ini **belum diterapkan ke produksi**. Penyimpanan baru sengaja menolak invoice gabungan, team split atau dasar per job yang tidak dapat diverifikasi; kondisi tersebut perlu tinjauan dan implementasi terpisah. Bonus lama tidak dikoreksi atau dibayarkan otomatis.

Verifikasi lokal meliputi unit, RLS/RPC pada database sintetis, pengujian dua koneksi PostgreSQL sintetis, dan uji browser dengan database palsu. Bukti tersebut tidak menggantikan verifikasi role dan alur bisnis setelah migrasi/deploy pada lingkungan yang tepat.
