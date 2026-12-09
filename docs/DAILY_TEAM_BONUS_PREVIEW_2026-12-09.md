# Pratinjau bonus harian tim — 9 Desember 2026

Kandidat ini hanya menampilkan simulasi di tab Komisi berdasarkan data job dan invoice yang sudah dapat dibaca di aplikasi. Mulai tanggal job 1 November 2026; hanya invoice PAID, dikelompokkan berdasarkan tanggal dan susunan anggota. Ambang inklusif: Rp1.250.000 → Rp50.000; Rp1.750.000 → Rp100.000; Rp2.500.000 → Rp150.000. Ambil satu jenjang tertinggi dan bagi rata anggota. Dasar invoice gabungan dialokasikan lewat `buildBonusBillingBases`; jika tidak jelas, kelompok ditahan untuk tinjauan.

HPP harus diketik untuk simulasi dan hanya berada di memori browser. HPP historis otomatis belum tersedia: pemeriksaan agregat produksi 9 Desember menemukan `unit_cost` pada transaksi inventori tertaut belum terisi untuk 530 job lunas yang diperiksa; sumber lain belum diverifikasi. Angka belum dicatat sebagai bonus, tidak masuk Komisi Saya/payroll, tidak punya status pembayaran, dan tidak membayar apa pun. Input hilang ketika bulan diubah atau halaman dimuat ulang. Fungsi ini tidak mengubah database. Bonus per job tetap memakai alur sebelumnya.

Tahap berikutnya memerlukan perancangan dan pengujian penyimpanan idempoten per tanggal/tim, pemeriksaan HPP historis, masa tunggu 30 hari, hak akses dan alur pencairan. Jangan menyimpulkan simulasi ini sudah memenuhi fungsi pencatatan/pembayaran. Rilis aplikasi ini tidak memerlukan migrasi; belum ada pemeriksaan browser atau perhitungan dengan data nyata sesudah deploy.

## Penyaringan kandidat

Kelompok dengan total seluruh invoice lunas teralokasi di bawah Rp1.250.000 disembunyikan otomatis karena HPP tidak negatif. Jika total invoice teralokasi mencapai ambang, tampilkan sebagai kandidat potensial dan jumlahkan seluruh job dalam tim pada tanggal itu; nominal bersih dan kelayakan final tetap menunggu HPP. Kelompok dengan invoice yang belum dapat dipastikan diletakkan pada bagian periksa invoice, bukan dianggap pasti tidak memenuhi. Setelah HPP diisi, kelompok yang ternyata di bawah ambang ditampilkan terpisah agar input tetap dapat diperbaiki. Ini tetap pratinjau tanpa pencatatan atau pencairan bonus, dan bukan deteksi HPP historis otomatis.

## Klarifikasi Complain — lokal 9 Desember 2026

Order yang jenis layanannya masih Complain dilewati dari omzet harian dan tidak ditandai sebagai invoice belum pasti hanya karena gratis. Job yang telah berubah menjadi Repair atau Cleaning memakai aturan invoice lunas biasa; upgrade itu sendiri bukan bukti bahwa seluruh jasa bebas dari garansi atau sudah dibayar. Jika alokasi invoice lunas bernilai positif sementara jenis job masih Complain, tampilkan peringatan untuk pemeriksaan. Perubahan ini disiapkan dalam kode; deployment dan pengujian dengan data nyata belum diverifikasi.
