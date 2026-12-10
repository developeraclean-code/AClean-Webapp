# Audit dan perbaikan pengaturan otomasi — 6 Desember 2026

Status: **perubahan lokal, belum diterapkan ke staging/produksi**. Worktree `codex/schedule-notes-preview-20261201` di `.worktrees/papan-catatan`; kondisi runtime produksi tidak disimpulkan dari tes lokal.

## Kontrak yang diperbaiki

- Toggle Material Harian, WA, dan Customer Portal baru tampil berubah setelah simpan database berhasil. Gagal simpan muncul sebagai notifikasi. Input batas alarm infrastruktur dan URL Customer Portal mengembalikan nilai sebelumnya jika simpan gagal.
- Gagal membaca pengaturan WA saat webhook masuk menonaktifkan aksi otomatis untuk pesan itu dan dicatat sebagai kegagalan. Forward ke Owner memakai outbox `claim_wa_send`/`finish_wa_send`; hasil `forwarded` hanya benar setelah provider menerima kiriman. Kegagalan kirim webhook lain dicatat di log/Sentry; penerusan bukti transfer ke grup baru diberi penanda DB setelah provider menerima. Notifikasi absen menampilkan peringatan bila WA gagal atau statusnya tidak pasti.
- Semua chat dengan bukti bayar `PENDING`, termasuk yang lebih tua dari 14 hari, dilindungi dari cleanup sampai admin menyelesaikannya. Cleanup tidak lagi mengubah `PENDING` menjadi `CONFIRMED` atas nama sistem. Pembacaan proteksi gagal atau nomor tidak valid membatalkan penghapusan.
- Laporan Mingguan dan Overdue Detection memiliki gerbang backend terpisah. Overdue Detection menjadi satu-satunya penulis status `UNPAID → OVERDUE` dari scheduler, pada atau setelah 17.00 WIB. Payment Reminder tidak mengubah status. Jalur cron lama mendelegasikan ke dispatcher yang sama. Baris catatan jadwal tidak lagi menampilkan toggle palsu; tambah/hapus catatan memakai penulisan bersyarat agar tidak menimpa toggle lain yang tersimpan bersamaan.
- Migrasi 263 (sebelumnya bernomor lokal 257) menghubungkan baris Cron Jobs lama ke gerbang nyata; migrasi 264 (sebelumnya bernomor lokal 258) menegakkan OFF Material Harian untuk penulisan staf langsung ke database. Keduanya **belum diterapkan**.

## Bukti lokal

- Sebelum perubahan: 1886 tes unit lulus, tetapi reproduksi terarah menunjukkan UI tetap ON setelah upsert gagal; pembacaan pengaturan absen gagal masih mengirim WA; jalur forwarding gagal dapat mengaku terkirim; baris weekly/overdue tidak terhubung ke task.
- Sesudah perubahan: `npm test` (1902 tes), `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:migrations`, `npm run test:cutover-routes`, dan 5 tes Playwright lokal lulus. Migrasi 263/264 (saat itu bernomor 257/258) dijalankan terhadap skema PGlite sintetis; dua gerbang cron dan blokir tulis staf OFF teruji. `git diff --check` bersih.
- Tes ini tidak membuktikan versi kode, skema, izin, scheduler, maupun provider WA yang berjalan di produksi.

## Tahap manual sebelum rilis

1. Owner/Admin memeriksa commit aktif Coolify, status scheduler tunggal, dan riwayat migrasi database target. Pastikan fungsi `set_automation_setting`, `claim_wa_send`, `finish_wa_send`, tabel `teknisi_material_checkout`, dan kebijakan RLS aktual cocok dengan kode sebelum menerapkan migrasi 263/264. Jangan menyalakan penjadwal kedua.
2. Terapkan migrasi 263/264 **di staging terisolasi lebih dahulu**, setelah backup terverifikasi. Uji Owner menyalakan dan mematikan Weekly/Overdue; pastikan dua gate (`app_settings` dan `cron_jobs`) berubah bersama. Uji akun Teknisi/Helper gagal menulis Material Harian saat OFF; Admin tetap bisa mewakili, dan staf bisa menulis lagi saat ON.
3. Dengan nomor WA uji yang disetujui, kirim pesan masuk ketika Forward ON dan OFF; paksa kegagalan provider dan pembacaan settings pada staging, lalu periksa respons webhook, outbox, dan log. Uji laporan absen ketika notifikasi WA gagal. Jangan mengulang kiriman yang statusnya tidak pasti tanpa memeriksa outbox/provider.
4. Gunakan invoice dan payment suggestion **fiktif** untuk menguji Overdue ON/OFF, Weekly ON/OFF, serta chat `PENDING` berumur >14 hari. Cocokkan status DB dan bukti tidak ada kiriman/penandaan saat OFF. Baru setelah lulus, siapkan rilis produksi bertahap dan pantau satu siklus scheduler.

Tidak ada migrasi, toggle, WA, cron, atau data pembayaran produksi yang diubah oleh pekerjaan lokal ini.

## Penomoran ulang lokal — 10 Desember 2026

Setelah main memuat migrasi 259–262, dua rancangan yang belum diterapkan dipindahkan dari nomor 257/258 ke 263/264 agar urutan berikutnya jelas. Nama fungsi dan trigger yang berakhiran `_258` tetap dipertahankan karena merupakan identitas objek di dalam SQL. Pemeriksaan VPS baca-saja tidak menemukan fungsi atau trigger tersebut; kunci `overdue_detection_enabled` juga tidak ditemukan. Ini bukan verifikasi lengkap seluruh efek migrasi. Tidak ada migrasi yang dijalankan selama penomoran ulang ini.
