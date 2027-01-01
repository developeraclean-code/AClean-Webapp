# Verifikasi lokal perbaikan keamanan AClean

31 Desember 2026 · Worktree `main-terbaru` · Basis `eb4057f`

Keempat perubahan sudah diterapkan di kode lokal. Estimasi keyakinan teknis mencapai 90% untuk perilaku aplikasi dalam skenario yang diuji. Audit 30 Desember memberi skor keamanan keseluruhan 53/100. Penilaian lokal ini tidak memperbarui skor produksi.

| Temuan | Perubahan | Bukti lokal |
|---|---|---|
| 1 · Perlindungan Owner | API membaca profil aktif pemanggil dan peran akun sasaran. Admin dibatasi saat mengubah profil, mereset kata sandi, menonaktifkan atau menghapus Owner. Migrasi 274 menambahkan proteksi pada penulisan langsung ke tabel profil. | Keempat operasi Admin terhadap Owner ditolak sebelum penulisan. Reset staf yang diizinkan berhasil. Migrasi diuji dua kali pada database PGlite dengan profil sintetis dan operasi Owner yang sah. |
| 3 · Akses dokumen R2 | Pembaca staf memeriksa profil dan cakupan peran atau penugasan. Portal memeriksa token dan relasi objek dengan data pelanggan. Provider WA mendapat akses untuk satu objek selama 15 menit. Respons dokumen memakai `private, no-store`. | Matriks lima peran, dua pelanggan, objek yang berbeda, sesi yang dicabut dan tautan kedaluwarsa diperiksa. Chromium menampilkan foto proyek dan foto staf. Sesi terpisah ditolak, begitu pula pembacaan setelah penonaktifan atau logout. |
| 4 · Tautan portal | Daftar klien tidak mengirim token portal. Teknisi dan Helper memperoleh data klien untuk order yang ditugaskan. Owner/Admin dapat menerbitkan tautan berdasarkan order atau invoice yang diperiksa server. QR maintenance dibuat di browser. | Tes memeriksa pembatasan kelima peran, daftar minimal, kesesuaian kontrak invoice, perbedaan nomor penerima, dan penolakan kontrak dengan token nonaktif. |
| 5 · Unggahan | Unggah langsung dari browser ke R2 ditutup. Server memeriksa tujuan, ukuran dan isi. Gambar didekode, dibatasi jumlah pikselnya, lalu dikodekan ulang. Struk dan foto tas memakai validasi gambar yang sama. PDF di folder yang didukung dan berkas lama dengan isi tak dikenal dikirim sebagai lampiran. | Gambar sah diterima dan dapat dibaca ulang. Data rusak dan penugasan salah ditolak sebelum penulisan R2. Tes juga memeriksa pembuangan byte tambahan, unduhan PDF, serta header lampiran berkas lama. |

## Hasil pengujian

- `npm test` lulus 2.059 tes dalam 193 berkas di worktree saat diperiksa. Sebanyak 28 tes pada tiga berkas yang mencakup perbaikan akses, migrasi perlindungan Owner, dan pengiriman WA juga lulus saat dijalankan tersendiri.
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run check:migrations`, `npm run test:cutover-routes`, dan `git diff --check` lulus. Pemeriksaan migrasi tetap mencatat 14 nomor ganda historis dan 12 celah nomor.
- Instalasi dependensi runtime dari lockfile di direktori sementara lulus dengan `npm ci --omit=dev --offline`. Modul pengolah gambar dan pembuat QR berhasil dimuat pada mesin lokal.
- Skrip `scripts/test-local-media-browser.mjs` menjalankan Chromium dan adapter HTTP aplikasi pada loopback dengan build frontend, data pelanggan fiktif, dan pengganti Supabase serta R2 di memori. Pengujian WhatsApp menggunakan pengganti provider.

## Batas sebelum rilis

1. Verifikasi akses langsung ke bucket, domain CDN, dan cache dengan dokumen fiktif. Bila origin masih publik, orang yang memiliki URL lama tetap dapat membaca berkas di luar aplikasi. Pisahkan aset situs publik dan tutup jalur langsung dokumen privat, lalu bersihkan cache yang terdampak.
2. Jalankan migrasi 274 dan tes akun di staging dengan GoTrue serta PostgreSQL yang digunakan tim. Perubahan Auth dan profil memakai dua layanan terpisah. Skenario promosi staf menjadi Owner bersamaan dengan reset atau penonaktifan belum terverifikasi secara atomik.
3. Uji penerimaan satu lampiran oleh provider WA staging, termasuk percobaan pengambilan ulang, dan cek tautan lama yang masih dipakai pelanggan. Token portal maintenance yang sudah beredar tetap perlu ditinjau sebelum rotasi.

Seluruh perubahan dan pengujian pada pekerjaan ini dilakukan lokal. Migrasi, bucket, cache, akun, tautan pelanggan dan pengiriman WA produksi belum disentuh.
