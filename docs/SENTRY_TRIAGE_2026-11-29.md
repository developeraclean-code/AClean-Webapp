# Investigasi Sentry produksi — 29 November 2026

Pemeriksaan baca saja dilakukan sekitar 15.55–16.05 WIB. Ini adalah snapshot, bukan bukti bahwa setiap kejadian masih berlangsung setelah waktu tersebut. Tidak ada data pelanggan, token portal, atau payload webhook yang disalin ke dokumen ini.

## Bukti

- [Laporan mingguan 21–28 November](https://mail.google.com/mail/u/?authuser=developer.aclean%40gmail.com#all/1a22446264f8e4dd): 65 kejadian, terdiri dari 60 backend dan 5 frontend. Jumlah kejadian bukan jumlah kegagalan transaksi bisnis.
- [ACLEAN-BACKEND-13](https://aclean-service.sentry.io/issues/7847486755/): 91 event selama sekitar 15 hari, terakhir terlihat 28 November. Stack menunjuk `receiveWa` pada pemanggilan `Sentry.captureMessage` untuk kegagalan klasifikasi Vision. Sampel terbaru menerima webhook dan mengunduh media WhaCenter (`302` lalu `200`) sebelum warning; URL media berakhiran `.f4v`. Kode `classifyPaymentMedia` menolak byte selain gambar/PDF sebagai kegagalan permanen, tetapi sebelumnya tetap mengirim warning Sentry untuk semua hasil `!ok`. Sampel ini mendukung kesimpulan bahwa sebagian alert adalah media yang memang tidak dapat diklasifikasi, tetapi tidak membuktikan alasan seluruh 91 event.
- [JAVASCRIPT-REACT-26](https://aclean-service.sentry.io/issues/7872929432/): satu event `TypeError` dalam React lazy di portal status pada 29 November. [JAVASCRIPT-REACT-24](https://aclean-service.sentry.io/issues/7871823647/) juga satu event sejenis pada aplikasi utama. Pesan penyebab disensor oleh `sentryBeforeSend`, sehingga akar TypeError belum diketahui. Sebelum patch, fallback Maintenance/Project menampilkan `Memuat...` terus setelah ErrorBoundary menangkap error.
- [JAVASCRIPT-REACT-25](https://aclean-service.sentry.io/issues/7872781333/) berasal dari `127.0.0.1:5173`, environment development.
- Endpoint publik `/api/health` melaporkan versi runtime `c176f4c`, database/auth/Whacenter `ok`, Fonnte `fail:device_disconnected` pada 29 November sekitar 12.09 WIB. Provider WA aktif belum diverifikasi; status Fonnte ini belum membuktikan gangguan pengiriman jika WhaCenter terpilih.
- Bundle frontend yang disajikan `app.aclean.id` dan `status.aclean.id` sama (`index-DG-RYx2U.js`) dan berisi release Sentry `196cfdc...`, berbeda dari versi runtime `c176f4c`. Ini membuat filter release frontend menyesatkan. Sumber nilai build arg Coolify belum diverifikasi.

## Perbaikan lokal

- Sentry frontend hanya diinisialisasi pada build produksi, sehingga error dari Vite lokal tidak lagi dikirim.
- Kegagalan klasifikasi media dengan `retryable: false` tetap menandai job `FAILED_PERMANENT` untuk review manual, tetapi tidak lagi membuat warning Sentry. Kegagalan yang dapat dicoba ulang masih menghasilkan warning dengan kode tetap `WA_VISION_RETRYABLE`; sanitizer hanya mengizinkan kode ini tanpa pesan/URL/media pelanggan.
- Semua portal yang memakai lazy component kini menampilkan pesan gagal dimuat dan tombol `Muat ulang` saat ErrorBoundary menangkap error, sehingga pengguna tidak tertahan pada spinner. Ini pemulihan antarmuka, bukan klaim bahwa penyebab TypeError sudah diperbaiki.

## Tindak lanjut operasional

- Cocokkan argumen build `ACLEAN_BUILD_SHA`/`VITE_APP_BUILD_SHA` dengan `SOURCE_COMMIT` pada deploy Coolify berikutnya. Jangan menilai error frontend berdasarkan tag release sampai keduanya sama.
- Periksa apakah `app_settings.wa_provider` memakai Fonnte. Jika ya, sambungkan perangkat; jika WhaCenter, pantau Fonnte sebagai integrasi cadangan.
- Pantau ACLEAN-BACKEND-13 dan JAVASCRIPT-REACT-26 setelah patch dipasang. Event retryable Vision tetap perlu ditindaklanjuti bila berulang. TypeError portal memerlukan pesan asli atau sourcemap untuk memastikan akar masalah.

Verifikasi lokal: 40 tes terkait lulus; lint, typecheck, dan build lulus. Browser Playwright dengan build dan konfigurasi dummy memblokir chunk CustomerPortalView dua kali dan memastikan tombol `Muat ulang` tampil. Commit dan push kode tidak menerapkan patch ke Coolify atau mengubah database produksi; deploy dilakukan terpisah.
