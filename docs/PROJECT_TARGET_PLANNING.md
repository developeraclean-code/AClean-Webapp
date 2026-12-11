# Target proyek dan Planning Order

Kandidat perubahan 11 Desember 2026: Owner/Admin dapat mengubah tanggal target
pada Timeline di Detail Project. Tanggal target wajib valid dan tidak sebelum
tanggal mulai. Simpan hanya mengubah kolom `target`, dengan pemeriksaan nilai
`mulai` dan `target` yang dibaca saat editor dibuka agar perubahan bersamaan
tidak tertimpa. UI baru menampilkan sukses setelah server mengembalikan baris
yang sesuai; jika respons gagal atau tidak pasti, pengguna diminta memuat ulang
sebelum mencoba lagi. Tidak ada migrasi database untuk perubahan ini.

Panel Project Berjalan di Planning Order hanya menampilkan proyek berstatus
`BERJALAN` jika tanggal yang dipilih ada di rentang mulai sampai target.
Perubahan target dapat mengubah perhitungan keterlambatan dan memenuhi filter
tersebut, tetapi tidak mengubah status HOLD/BERJALAN, membuat order, menetapkan
tim, mengirim WhatsApp, atau mengubah laporan lama. Setelah simpan, buka kembali
Planning Order dan pilih tanggal yang diinginkan untuk menugaskan tim.

Tes lokal: validasi tanggal, update bersyarat, konflik, kegagalan dan respons
sukses; formulir browser simulasi desktop/ponsel. Tes ini tidak membuktikan
RLS atau deployment pada target. Sebelum menggunakan di produksi, verifikasi
hak akses sebenarnya dan hasil simpan melalui akun yang sesuai.
