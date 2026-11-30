# Estimasi Cepat — verifikasi lokal 28 November 2026

## Service Cleaning Perusahaan di Jasa Lain — 30 November 2026

- Pilihan baru di dalam Jasa Lain merinci penawaran Cleaning per kelompok AC: area, tipe unit, jenis cleaning, jumlah unit, dan harga per unit yang dapat diisi. Tarif tidak dipatok karena harga Cleaning aplikasi utama berasal dari price list database. Item Manual ditambahkan sekali sesuai jumlah dan harga satuannya, tanpa ikut dikalikan jumlah AC.
- Pratinjau, PDF, dan JPEG memakai judul Cleaning Perusahaan serta kepala kelompok biru lembut. Ketentuan memakai teks umum Jasa Lain yang sudah ada dengan judul khusus Cleaning; isinya tetap dapat diedit. Form yang belum lengkap tidak dapat diekspor.
- Migrasi `252_quick_estimate_cleaning_category.sql` menambah kategori `cleaning` ke batasan tabel riwayat yang sudah ada. Riwayat Cleaning terpisah dari Jasa Lain Umum dan tetap dibatasi lima penawaran per akun. Migrasi ini belum diterapkan ke database mana pun dalam pekerjaan ini; fitur lintas perangkat membutuhkan penerapan migrasi sebelum aplikasi versi baru dipakai.
- Uji lokal: 17 tes kalkulasi/validasi, retensi kategori serta isolasi peran pada PGlite, dan seluruh 19 tes browser Estimasi Cepat (termasuk ekspor dan buka ulang riwayat Cleaning) lulus. Lint, typecheck, build, dan pemeriksaan migrasi lulus. JPEG Cleaning ditinjau visual. Tidak ada deploy atau perubahan database produksi dalam pekerjaan ini.

## Tombol simpan penawaran — 29 November 2026

- Panel Riwayat kini menampilkan **Simpan penawaran** saat membuat draft baru dan **Simpan revisi** ketika suatu entri aktif. Tombol menyelesaikan simpan yang masih menunggu jeda otomatis, lalu menampilkan **Tersimpan dalam riwayat** hanya setelah database mengonfirmasi. Simpan otomatis tetap aktif.
- Seluruh 36 uji browser desktop dan Pixel 7 lulus, termasuk simpan draft awal, ubah nama customer, simpan revisi pada entri yang sama, muat ulang halaman, dan buka kembali isian hasil revisi. Lint, typecheck, dan build juga lulus. Pengujian memakai data lokal; migrasi dan deploy produksi belum dijalankan.

## Riwayat lima penawaran per kategori — 29 November 2026

- Estimasi Cepat kini menampilkan lima riwayat terbaru untuk kategori aktif, terpisah per akun Owner/Admin. Perubahan formulir disimpan otomatis setelah jeda singkat; indikator hanya menyebut "Tersimpan otomatis" setelah database mengonfirmasi. Riwayat dapat dibuka untuk revisi pada entri yang sama atau disalin menjadi penawaran baru. Reset membuat draft baru tanpa menghapus riwayat.
- Migrasi lokal `251_quick_estimate_history.sql` menambah tabel dengan kepemilikan `auth.uid()`, pemeriksaan profil aktif Owner/Admin, GRANT eksplisit, RLS untuk baca/tulis/hapus, dan pemangkasan otomatis menjadi lima entri per akun dan kategori. Kolom `revision` mencegah simpan dari perangkat lama menimpa revisi yang lebih baru; pengguna dapat menyelamatkan isian konflik sebagai penawaran baru. Migrasi **belum diterapkan ke database produksi**; fitur lintas perangkat baru aktif sesudah migrasi yang disetujui diterapkan dan aplikasi versi baru dideploy.
- Uji lokal PGlite lulus untuk batas lima per kategori, revisi, penolakan perubahan stale, isolasi akun, dan penolakan Finance/akun nonaktif/anonim. Seluruh 34 tes browser desktop dan Pixel 7 lulus, termasuk simpan, buka, revisi setelah reload, salin, batas lima, dan konflik dua perangkat. Lint, typecheck, build, serta pemeriksaan migrasi lulus. Browser memakai adapter database fiktif yang persisten selama pengujian, bukan data produksi.

## Garis tabel dan kepala kolom — 28 November 2026

- Garis biru abu tipis memisahkan empat kolom rincian pekerjaan pada pratinjau, JPEG, dan PDF; garis berlanjut melewati kepala grup Unit AC. Font label kolom dibesarkan sedikit. Warna biru lembut kepala Unit AC tetap berbeda dari latar kepala tabel dan total.
- PDF contoh dua unit berisi dua halaman (rincian dan ketentuan), tanpa halaman kosong setelah koreksi pemisahan halaman. Ekspor pada tes browser desktop/mobile tetap lulus.

## Latar biru lembut untuk rincian dan total — 28 November 2026

- Latar baris "Rincian pekerjaan" dan kotak "Perkiraan total"/"Total penawaran" diganti dari hijau kebiruan menjadi biru logo yang dipudarkan `#EFF2FA`. Tulisan total memakai biru logo `#315BA8`; garis bawah tabel memakai `#C1D0E8`.
- Kepala tiap Unit AC tetap memakai dua rona biru muda `#EAF4FF` dan `#DCECFF`, dengan garis samping, sehingga hierarki kategori tetap jelas. Warna pratinjau, JPEG, dan PDF konsisten; harga dan konten tidak berubah.
- Verifikasi lokal: enam tes browser terkait desktop/mobile, lint, typecheck, dan build lulus. JPEG dua unit dan halaman PDF yang dirender telah ditinjau visual. Belum ada commit, push, atau deploy.

## Judul ketentuan mengikuti subkategori pekerjaan — 28 November 2026

- Judul preset bersama sebelumnya tetap berbunyi "Ketentuan & catatan bongkar pasang AClean" pada Pasang AC Baru dan Ganti Instalasi Pipa. Sekarang judul mengikuti pilihan aktif: "Ketentuan & catatan pasang AC baru AClean", "Ketentuan & catatan bongkar pasang AClean", "Ketentuan & catatan bongkar & pasang terpisah AClean", atau "Ketentuan & catatan ganti instalasi pipa AClean".
- Tujuh butir ketentuan yang sudah disetujui tidak berubah. Sparepart dan Jasa Lain tetap memakai judul preset masing-masing. Pratinjau, JPEG, dan PDF menerima judul yang sama tanpa judul umum tambahan.
- Verifikasi lokal: 15 tes unit, seluruh 30 tes browser Estimasi Cepat desktop/mobile, lint, typecheck, dan build lulus. Empat PDF desktop yang diunduh dibaca dengan PDFKit; masing-masing memuat tepat satu judul ketentuan sesuai subkategori. Perubahan tetap lokal, tanpa commit, push, atau deploy.

## Identitas dan pembayaran pada header estimasi — 28 November 2026

- Header seluruh kategori penawaran cepat kini menampilkan "AClean Service" lebih besar dengan warna biru logo lokal `#315BA8`, diikuti "Profesional Air Conditioning Service", baris "Estimasi biaya · 0812-8989-8937 · aclean.id", lalu "Payment : BCA 8830883011 - Malda Retta". Bagian "BCA 8830883011" dan "Malda Retta" ditebalkan. Garis bawah header pratinjau/JPEG memakai biru yang sama.
- Pratinjau, JPEG, dan PDF memakai urutan yang sama. Header PDF lama yang berbunyi "Penawaran jasa dan material AC" diganti agar konsisten dengan pratinjau.
- Verifikasi lokal: 30 tes browser desktop/mobile lulus untuk susunan awal; setelah koreksi warna dan ketebalan nama, empat tes browser terkait desktop/mobile lulus; lint, typecheck, dan build lulus. Teks PDF dari Pasang AC Baru, Ganti Instalasi Pipa, Sparepart, dan Jasa Lain berisi empat baris sesuai urutan. JPEG serta halaman pertama PDF Pasang AC Baru dirender dan ditinjau visual setelah koreksi. Tidak ada commit, push, atau deploy.

## Kepala grup biru untuk Pasang & Bongkar Pasang — 28 November 2026

- Rincian penawaran mode Pasang & Bongkar Pasang kini memisahkan setiap Tipe AC dengan kepala grup biru lembut yang menampilkan nama unit (atau "Tipe AC #n" jika kosong) dan ukuran PK. Dua nuansa biru bergantian membuat batas antarkategori lebih mudah terlihat.
- Item Manual pemasangan memiliki kepala grup tersendiri agar tidak terlihat menyatu dengan unit terakhir. Ganti Instalasi Pipa, Sparepart, dan Jasa Lain tetap tanpa kepala grup biru ini.
- Pratinjau, JPEG, dan PDF memakai pengelompokan yang sama; kepala PDF tetap bersama baris pekerjaan pertamanya saat pindah halaman. Harga, jumlah, dan total tidak berubah.
- Verifikasi lokal: 14 tes unit, seluruh 28 tes browser Estimasi Cepat desktop/mobile, lint, typecheck, dan build lulus. JPEG desktop serta halaman PDF yang dirender telah ditinjau visual dan menunjukkan kedua kepala grup. Semua perubahan tetap lokal tanpa commit, push, atau deploy.

## Nama unit per Tipe AC — 28 November 2026

- Setiap kotak Tipe AC di menu Pasang & Bongkar Pasang kini memiliki input nama opsional, misalnya "Ruang Tamu (AC#1)" dan "Ruang Living (AC#2)". Nama mengikuti grupnya saat jenis pekerjaan diubah atau menu lain dibuka, dan terhapus bersama grup atau lewat Reset estimasi.
- Nama yang diisi ditambahkan ke rincian pekerjaan pada pratinjau, JPEG, dan PDF. Nama kosong mempertahankan label pekerjaan sebelumnya. Harga dan QTY tidak berubah karena penamaan.
- Verifikasi lokal: 14 tes unit Estimasi Cepat, dua tes browser desktop/mobile, lint, typecheck, dan build lulus. PDF desktop/mobile terbaca dengan kedua nama; JPEG desktop ditinjau visual dan kedua nama muncul pada baris masing-masing. Perubahan tetap lokal tanpa commit, push, atau deploy.

## Item Manual untuk Pasang & Bongkar Pasang — 28 November 2026

- Pasang AC Baru, Bongkar Pasang AC, dan Bongkar & Pasang Terpisah kini memakai form Item Manual yang sama seperti Ganti Instalasi Pipa: nama, jumlah, satuan, harga satuan, subtotal, tambah, dan hapus item.
- Item Manual pemasangan ditambahkan sekali ke rincian dan total dengan rumus jumlah × harga satuan; jumlah unit AC tidak mengalikannya. Draft pemasangan tetap ada saat berpindah jenis pemasangan, terpisah dari draft Ganti Instalasi Pipa, dan dibersihkan oleh Reset estimasi. Item belum valid memblokir unduhan PDF/JPEG.
- Verifikasi lokal: 13 tes unit Estimasi Cepat, enam tes browser terkait desktop/mobile, lint, typecheck, dan build lulus. PDF desktop/mobile diperiksa memuat item 2,5 m × Rp40.000 = Rp100.000 dan total contoh Rp4.735.000. JPEG diunduh dan lolos pemeriksaan format serta ukuran. Belum ada commit, push, atau deploy.

## Judul penawaran sesuai pilihan pemasangan — 28 November 2026

- Pada mode Pasang & Bongkar Pasang, judul di layar dan pratinjau mengikuti pilihan aktif: **Estimasi Penawaran Pasang AC Baru**, **Estimasi Penawaran Bongkar Pasang AC**, atau **Estimasi Penawaran Bongkar & Pasang Terpisah**. Judul yang sama diteruskan ke PDF dan JPEG.
- Label umum di bagian atas pratinjau pemasangan kini memakai judul spesifik. Kategori Ganti Instalasi Pipa, Sparepart, dan Jasa Lain tetap mengikuti judul sebelumnya.
- Dua tes browser judul desktop/mobile dan empat tes ekspor pemasangan desktop/mobile lulus. Teks empat PDF contoh diperiksa dan memuat judul sesuai pilihan. Lint, typecheck, dan build lulus. Perubahan tetap lokal; tidak ada commit, push, atau deploy.

## Pembaruan lokal untuk ditinjau Owner — 28 November 2026

- Pergantian Instalasi Pipa kini memberi input QTY tersendiri pada setiap opsi Freon yang dicentang. Baris penawaran, subtotal, PDF, dan JPEG memakai jumlah tersebut; pilihan lama tanpa QTY tetap dihitung satu. QTY dibatasi minimal satu bilangan bulat di form.
- Sparepart dan Jasa Lain memulai kotak "Ketentuan & catatan" dengan preset yang diberikan Owner. Isi dapat diedit sebelum ekspor; pindah kategori mempertahankan draft masing-masing dan Reset mengembalikan preset awal.
- Ketentuan Pasang & Bongkar Pasang serta Ganti Instalasi Pipa diganti dengan tujuh butir baru dari Owner. Pratinjau, JPEG, dan PDF memakai isi yang sama; teks tebal/miring dasar dirender tanpa tanda Markdown mentah.
- Verifikasi setelah perubahan: 10 tes unit Estimasi Cepat lulus, 18 tes browser desktop/mobile lulus, seluruh 1.801 tes repo lulus, lint/typecheck/build lulus. PDF preset Sparepart dan Jasa Lain dirender dari unduhan browser dan diperiksa visual; masing-masing satu halaman untuk contoh satu item. Hasil fiktif lokal ada di `/private/tmp/aclean-estimate-qa/`.
- Semua perubahan masih di worktree lokal. Tidak ada commit, push, deploy, perubahan database, atau transaksi produksi.

## Bongkar dan pasang dengan jumlah berbeda — 28 November 2026

- Mode **Bongkar & Pasang Terpisah** menambah QTY bongkar dan QTY pasang per ukuran AC. Jenis pemasangan dipilih eksplisit: pasang kembali atau pasang AC baru. Mode Pasang AC Baru dan Bongkar Pasang AC yang sudah ada tetap memakai perhitungan sebelumnya.
- Material dan jasa pendukung hanya dikalikan QTY pasang. Bongkar saja tidak menagih material. Input kedua QTY harus bilangan bulat tidak negatif, setiap tipe AC harus mempunyai setidaknya satu pekerjaan, dan ekspor diblokir jika isian tidak valid.
- Contoh lokal 1 PK: 3 bongkar × Rp150.000 + 1 pasang kembali × Rp400.000 + pipa 4 m Rp600.000 + kabel 5 m Rp175.000 + vacuum Rp50.000 + breket Rp150.000 + duct tape Rp20.000 = **Rp1.845.000**. Nilai ini tampil pada pratinjau, JPEG, dan PDF fiktif. Ketentuan panjang diletakkan pada halaman PDF terpisah ketika rincian item cukup banyak.
- Verifikasi akhir lokal: 12 tes unit Estimasi Cepat, 20 tes browser desktop/mobile, 1.803 tes repo, lint, typecheck, build, dan `git diff --check` lulus. PDF contoh 3 bongkar/1 pasang memiliki halaman rincian dan halaman ketentuan yang telah dirender serta ditinjau visual; JPEG contoh sesuai angka Rp1.845.000. Tidak ada mutasi database, commit, push, atau deploy.

## Satu judul ketentuan per dokumen — 28 November 2026

- Judul umum "Ketentuan & catatan" di atas isi dokumen dihapus dari pratinjau, JPEG, dan PDF. Sparepart, Jasa Lain, Ganti Instalasi Pipa, serta Pasang & Bongkar Pasang kini langsung menampilkan judul ketentuan spesifik masing-masing. Label kotak edit "Ketentuan & catatan (opsional)" tetap ada sebagai petunjuk form.
- Enam tes browser terpilih desktop/mobile lulus; teks PDF unduhan dari kelima variasi diperiksa dengan PDFKit dan masing-masing hanya memiliki satu judul ketentuan spesifik. PDF Sparepart dirender dan ditinjau visual tanpa judul umum yang berulang. Semua perubahan tetap lokal.

Cakupan: Invoice → Quotation → Estimasi Cepat (Owner/Admin), mode pemasangan/bongkar-pasang, pergantian pipa + item manual, Sparepart manual, dan Jasa Lain manual untuk ducting/pekerjaan lainnya. Simulasi browser memakai fixture fiktif `preview/quick-estimate/`; skenario riwayat memakai adapter database lokal fiktif. Tes menolak dan mencatat kegagalan untuk setiap request API atau host selain localhost. Tidak ada mutasi bisnis/produksi oleh pengujian ini.

## Temuan dan koreksi

- Implementasi awal mengambil harga dari hasil indeks web dan halaman paket berbeda. Verifikasi HTML/JS asli https://aclean.id/estimasi dan pembacaan publik `get_website_pricing` 28 November menemukan perbedaan. Kode lokal sekarang mengikuti tarif small/large: pasang 400/450 ribu; bongkar 150/200 ribu ditambah pasang kembali indoor+outdoor 400 ribu; kabel 35/45 ribu per meter; freon 2,5 PK 1 juta / kuras 1,15 juta. Paket bongkar/renovasi yang tidak ada pada kalkulator referensi dihapus. Pipa 3 PK tetap tersedia pada pergantian pipa; kalkulator pasang maksimal 2,5 PK seperti referensi.
- Freon dapat dicentang bersamaan mengikuti perilaku referensi. Material pergantian pipa/manual tidak dikalikan jumlah AC; jumlah AC hanya mengalikan jasa dasar.
- Contoh default aktual: pasang baru 1 PK Rp1.395.000; pergantian pipa Rp960.000. Angka lama Rp1.370.000/Rp940.000 berasal dari harga fallback/index lama.
- PDF item panjang sebelumnya terpotong antarhalaman. Baris sekarang utuh; header, nomor halaman, footer berulang, judul ketentuan ikut paragraf pertama. Label total Sparepart diperbaiki menjadi TOTAL PENAWARAN.
- Ekspor JPEG sekarang berukuran 1800 px lebar dari layout 900 px, konsisten desktop/mobile. Tabel lebar dapat digeser di layar kecil; seluruh tabel diekspor. Form material memakai grid responsif.
- Jasa Lain berada di samping Sparepart dan memakai item manual yang sama: nama pekerjaan (misalnya ducting), jumlah, satuan, harga satuan, serta ketentuan/catatan bebas. Masing-masing mode menyimpan draft terpisah selama halaman terbuka; reset mengosongkan keduanya. Total hanya jumlah × harga satuan item valid, tanpa tarif dasar otomatis. PDF/JPEG berjudul Penawaran Jasa Lain dan menampilkan TOTAL PENAWARAN.

## Bukti pengujian

- 8 tes Vitest PASS pada `src/lib/__tests__/quickEstimate.test.js`. Salah satunya membandingkan 2.304 kombinasi terhadap fungsi calcGroup asli dari HTML referensi dengan snapshot harga RPC publik: 3 tier × 3 jumlah unit × 2 jenis pekerjaan × 32 kombinasi material × 4 pilihan freon.
- 14 tes Playwright PASS (7 desktop + 7 Pixel 7 emulation) pada `e2e/quick-estimate.spec.js`: Owner/Admin dan penolakan empat role lain/role dicabut, kabel auto/manual, banyak tipe, item manual/pecahan/negatif/gratis, ekspor kosong/incomplete diblokir, pergantian mode/reset, tarif tier besar, freon bersamaan, layout ponsel, serta ducting Jasa Lain dengan catatan terpisah.
- Sepuluh PDF dan sepuluh JPEG benar-benar diunduh untuk instalasi, pipa+manual, Sparepart, Jasa Lain, dan 30 item panjang pada desktop/mobile. Signature file diperiksa; seluruh JPEG berlebar 1800 px.
- Delapan PDF dirender menggunakan PDFKit macOS dan teks diekstrak. Isi desktop/mobile identik; total sesuai tampilan: 1.395.000 / 1.035.000 (pipa + 75.000 manual) / 700.000 / 970.000. Semua 30 item dan ketentuan manual ada. Dokumen panjang 4 halaman. Render halaman ditinjau visual setelah koreksi pagination.
- PDF Jasa Lain desktop tambahan dirender dan ditinjau visual; teks memuat Ducting galvanis 2,5 m × Rp120.000 = Rp300.000, ketentuan dua baris, serta label TOTAL PENAWARAN. JPEG desktop juga ditinjau visual tanpa pemotongan. Ekspor mobile berukuran sama dan lulus pemeriksaan signature.
- ESLint file fitur dan tes PASS; Vite production build PASS (4,46 detik, peringatan impor dinamis/statis yang sudah ada); git diff --check PASS.

## Menjalankan ulang

Node ARM/universal yang berfungsi adalah `/usr/local/bin/node`; Node default NVM x86_64 tidak berjalan pada sandbox ARM64 ini.

```sh
/usr/local/bin/node node_modules/vitest/vitest.mjs run src/lib/__tests__/quickEstimate.test.js
/usr/local/bin/node node_modules/@playwright/test/cli.js test --config e2e/quick-estimate.config.js
/usr/local/bin/node node_modules/vite/bin/vite.js build
```

Playwright membutuhkan Vite lokal aktif di 127.0.0.1:5173; macOS sandbox mungkin memerlukan izin menjalankan Chromium. Pengujian memakai konfigurasi khusus tanpa kredensial E2E atau konfigurasi tes produksi.

## Batas bukti

- Harga lokal merupakan snapshot publik 28 November, belum disinkronkan otomatis apabila website mengubah tarifnya.
- Cakupan ini adalah penawaran cepat dan dokumen keluarannya. Tidak mengesahkan alur invoice resmi → pembayaran → PAID, integrasi database, pengiriman WhatsApp, atau deployment produksi.
- Browser yang diuji Chromium desktop dan emulasi Pixel 7, bukan perangkat fisik/Safari/iOS. Skenario panjang 30 item; bukan jaminan jumlah teks/baris tak terbatas.
- Riwayat lintas perangkat menunggu migrasi database 251 dan deploy aplikasi baru. Indikator gagal simpan harus ditangani sebelum meninggalkan formulir. Riwayat penawaran cepat terpisah dari quotation resmi.
- Contoh keluaran fiktif yang ditinjau disimpan di `output/pdf/quick-estimate-qa/`; hasil mentah lokal berada di `/private/tmp/aclean-estimate-qa/`.
