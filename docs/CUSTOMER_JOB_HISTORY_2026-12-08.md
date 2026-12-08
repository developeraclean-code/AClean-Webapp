# Riwayat customer pada job — perbaikan lokal 8 Desember 2026

Tombol History pada dashboard teknisi dan jadwal membaca riwayat melalui API berdasarkan ID job. Server memverifikasi profil aktif dan penugasan teknisi/helper pada job sebelum membaca pekerjaan lokasi tersebut. Admin/Owner/Finance juga memakai ID job. Riwayat tidak lagi bergantung pada data bootstrap yang terbatas.

ID customer dan kontrak maintenance menjadi dasar lokasi; log maintenance tanpa order yang sudah ditampilkan juga disertakan. Order lama tanpa tautan dicocokkan hanya bila nomor dan alamat sama dan tepat satu customer cocok. Relasi yang tidak pasti tidak ditebak, dan ada pemberitahuan untuk pemeriksaan admin. Kegagalan database ditampilkan sebagai kegagalan, bukan dianggap riwayat kosong. Tidak ada penulisan ke database atau pengubahan RLS.

Pemeriksaan lokal menggunakan data fiktif. Belum ada verifikasi skema/data, akses foto atau sesi teknisi nyata di deployment aktif. Order lama dengan nomor/alamat yang tidak cocok, atau data maintenance dengan relasi customer yang tidak jelas, dapat memerlukan pemeriksaan dan penautan oleh admin. API membatasi pembacaan maksimal 10.000 baris per query dan gagal tertutup jika terlampaui.

## Kontrak akses History — 8 Desember 2026

History memiliki aturan khusus yang harus dipertahankan saat role, RLS, bootstrap, atau akses laporan diubah. Akun aktif Owner, Admin, dan Finance boleh membuka History berdasarkan job. Teknisi dan Helper aktif hanya boleh membukanya jika saat permintaan masih ditugaskan pada job tersebut; setelah itu mereka boleh melihat riwayat lokasi yang sama, termasuk pekerjaan yang dikerjakan tim lain. Penugasan dan status profil diperiksa ulang server pada setiap permintaan. Akun tanpa profil aktif, role yang belum dikenal, dan teknisi/helper yang tidak ditugaskan tetap ditolak. Aturan ini tidak memberi akses umum ke daftar order, laporan, lokasi lain, atau fitur lain; relasi lokasi yang ambigu tetap tidak ditebak.

Sebelum mengubah autentikasi, role, RLS, penugasan, router, relasi customer/maintenance, atau History, pertahankan kontrak ini dan jalankan `npx vitest run src/lib/__tests__/customerJobHistory.test.js src/lib/__tests__/customerJobHistoryRoute.test.js` serta uji integrasi peran nyata pada lingkungan yang relevan. Bila aturan bisnis perlu diubah, perbarui kontrak dan tes dalam perubahan yang sama. Tes menjadi gerbang regresi, bukan jaminan bahwa perubahan masa depan atau konfigurasi produksi tidak bisa mengganggu fitur.
