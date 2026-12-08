# Riwayat customer pada job — perbaikan lokal 8 Desember 2026

Tombol History pada dashboard teknisi dan jadwal membaca riwayat melalui API berdasarkan ID job. Server memverifikasi profil aktif dan penugasan teknisi/helper pada job sebelum membaca pekerjaan lokasi tersebut. Admin/Owner/Finance juga memakai ID job. Riwayat tidak lagi bergantung pada data bootstrap yang terbatas.

ID customer dan kontrak maintenance menjadi dasar lokasi; log maintenance tanpa order yang sudah ditampilkan juga disertakan. Order lama tanpa tautan dicocokkan hanya bila nomor dan alamat sama dan tepat satu customer cocok. Relasi yang tidak pasti tidak ditebak, dan ada pemberitahuan untuk pemeriksaan admin. Kegagalan database ditampilkan sebagai kegagalan, bukan dianggap riwayat kosong. Tidak ada penulisan ke database atau pengubahan RLS.

Pemeriksaan lokal menggunakan data fiktif. Belum ada verifikasi skema/data, akses foto atau sesi teknisi nyata di deployment aktif. Order lama dengan nomor/alamat yang tidak cocok, atau data maintenance dengan relasi customer yang tidak jelas, dapat memerlukan pemeriksaan dan penautan oleh admin. API membatasi pembacaan maksimal 10.000 baris per query dan gagal tertutup jika terlampaui.
