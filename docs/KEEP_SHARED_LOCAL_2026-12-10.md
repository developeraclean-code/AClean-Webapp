# Keep bersama

Jalur aplikasi produksi memakai Keep bersama melalui Supabase. Status penerapan
VPS dan bukti verifikasinya dicatat pada bagian bertanggal di bawah. Preview
mandiri `preview/keep/` menggunakan penyimpanan browser, tanpa database produksi.

Pada aplikasi dengan klien Supabase, Keep membaca `keep_notes`, menyimpan via
`save_keep_note`, dan memuat ulang setiap 15 detik. Tabel dan riwayat memakai
RLS untuk Owner/Admin aktif, tanpa akses tulis langsung untuk authenticated.
RPC menggunakan versi dan id mutasi, serta mempertahankan lima versi server.
Draf yang belum tersimpan hanya di memori; tidak ditulis ke browser storage.
Patch 29 Desember mempertahankan draf saat komponen dilepas akibat pindah menu,
dipisahkan berdasarkan instance client dan akun. Konflik
menahan draf dan membutuhkan pengguna menyalin draf sebelum memilih versi server.
Jika jaringan putus, pengguna harus menunggu simpan sukses sebelum keluar.

Catatan preview browser yang sudah ada tidak diimpor otomatis. Jalur Planning
Keep masih pratinjau dan belum membuat order; integrasi Planning memerlukan
pengamanan hubungan sumber dan idempotensi tersendiri.

Bukti lokal: `scripts/test-keep-shared-db.mjs` menggunakan PGlite dan profil
fiktif; `src/lib/__tests__/keepSharedStore.test.js` menguji konflik serta retry.
Uji browser dua sesi menggunakan server tiruan dan tidak menyentuh produksi.
Sebelum rilis: verifikasi skema/RLS/grant dan nomor migrasi pada target aktual,
uji sesi Owner/Admin dan peran lain pada database terisolasi, uji konflik dan
pemulihan koneksi, lalu review prosedur migrasi dan deployment terpisah.

## Penerapan VPS — 10 Desember 2026

Migrasi lokal diberi nomor `262_shared_keep_notes.sql` setelah pemeriksaan
`origin/main` dan diterapkan pada `aclean-live-db` di namespace
`aclean-production` dalam satu transaksi. Backup produksi terakhir yang
teramati berhasil pukul 02.18 WIB pada tanggal yang sama. PostgREST diminta
memuat ulang skema. Verifikasi transaksi rollback dengan profil aktif nyata:
Owner membuat dan replay idempoten, Admin membaca dan menyimpan versi berikutnya,
riwayat tercatat, konflik versi dan tulis langsung ditolak, Finance tidak dapat
membaca atau menyimpan, dan `anon` tidak memiliki SELECT/EXECUTE. Fixture tidak
tersisa setelah rollback. Permintaan REST dengan kunci anon memberi HTTP 401
SQLSTATE 42501. Ini bukan pengujian browser menggunakan login staf nyata.

Pada checkpoint 10 Desember, lint, typecheck, build, pemeriksaan nomor migrasi,
1.974 tes Vitest dan tes RPC PGlite lulus pada kandidat rilis. Halaman Keep
mandiri masih preview lokal. Saat checkpoint itu, aplikasi membutuhkan rilis
build baru agar memakai penyimpanan bersama.
Impor catatan lama dan konfirmasi Planning dari Keep belum tersedia.

## Perbaikan draf lintas menu — 29 Desember 2026

Owner melaporkan ketikan kembali ke isi lama setelah kartu/menu ditutup dan
dibuka kembali. Health publik pukul 18.44 WIB healthy, build `78e32c9`; tampilan
browser Owner menunjukkan Keep bersama aktif. Akses SSH pada sesi ini timeout;
tidak ada mutasi atau migrasi database produksi.

Reproduksi pada komponen asli di browser terisolasi: autosave gagal, draf masih
ada di editor, lalu berpindah menu dan kembali. Implementasi lama membuat
`KeepSharedStore` baru dan memuat isi server, sehingga teks fiktif
"Draf yang belum tersimpan" berubah menjadi "Isi lama". Tes browser gagal
pada assertion teks tersebut sebelum patch; lulus setelah patch.

Perbaikan:

- Writer dengan draf pending/gagal dipertahankan di memori berdasarkan client
  Supabase dan akun. Store yang bersih saat menu dilepas tidak dipertahankan. Akun lain
  tidak menerima draf lokal tersebut; perubahan scope menyembunyikan UI lama
  sebelum memasang state akun baru.
- Saat menu dilepas, callback UI dan timer draf dilepas. Mutasi yang sudah
  dikirim boleh menyelesaikan responsnya; antrean ketikan berikutnya dijeda
  sampai akun yang sama kembali membuka Keep. Tidak ada retry konflik otomatis.
- Tombol Selesai, Tutup, backdrop kartu, dan penutupan editor hari segera
  memicu flush autosave. Menutup editor tidak dianggap sebagai bukti simpan sukses.
- Kegagalan dan pilihan pemulihan terlihat langsung di editor biasa maupun
  editor hari. Status membedakan pending dari gagal. Retry jaringan memakai
  mutation ID dan payload percobaan yang sama; guard PT409 tetap berlaku.
- Draf retained tetap dapat ditampilkan saat pembacaan server gagal. Warning
  reload/penutupan tab tetap aktif; patch ini **bukan** penyimpanan draf tahan
  refresh, tutup tab, atau restart browser. Isi memori yang sudah hilang dari
  sesi lama tidak bisa dipulihkan oleh patch; riwayat server dapat diperiksa
  pengguna melalui fitur Riwayat tanpa menimpa catatan otomatis.

Verifikasi memakai provider fiktif, tanpa login/data produksi. Skenario browser:
autosave sukses diterima perangkat lain dan tetap ada setelah menu dibuka ulang,
autosave gagal, flush sebelum debounce, simpan lambat disertai ketikan baru,
pembacaan gagal setelah navigasi, respons hilang setelah commit, dua perangkat
berkonflik, isolasi akun, antrean writer saat akun berganti, serta pemulihan
langsung di editor hari yang diperbesar. Tes ini masuk
workflow E2E dengan konfigurasi terisolasi `e2e/keep-sync.config.js`.

Lint, typecheck, 2.025 tes Vitest (190 file), pemeriksaan migrasi, pemeriksaan
diff, dan build produksi lokal lulus. Sembilan skenario browser lulus bersama
pada desktop dan ponsel (18 pemeriksaan); skenario sinkronisasi sukses antar-
perangkat diverifikasi terpisah pada kedua viewport (total 20 pemeriksaan).
Seluruhnya memakai provider fiktif, bukan data produksi.

Patch ini disiapkan untuk push ke `main` mengikuti alur Owner; deployment
Coolify dilakukan manual oleh Owner. Jangan menyatakan patch draf sudah live
sebelum build baru diverifikasi. Guard database migrasi 272 tidak diubah.

## Verifikasi deployment dan koreksi CI — 29 Desember 2026, 19.09 WIB

Health publik terverifikasi `healthy`, HTTP 200, build `6aaf215`, durasi 111 ms;
DB/Auth `ok`. Ini memperbarui status deployment patch draf di atas.

[Run E2E 52515907216](https://github.com/developeraclean-code/AClean-Webapp/actions/runs/52515907216)
untuk commit tersebut gagal pada dua tes navigasi ponsel yang masih mengklik
tab `📌 Keep`. Papan Catatan kini membuka Keep langsung, sehingga selektor lama
timeout. Enam belas tes pada langkah itu lulus; langkah Keep terisolasi dan
langkah E2E berikutnya belum dijalankan karena langkah sebelumnya gagal.
Workflow Quality dan langkah build aplikasi pada run E2E berhasil.

Koreksi tes menghapus klik tab yang sudah tidak tersedia sambil mempertahankan
assertion halaman, editor, simpan, dan navigasi lain. Provider fiktif Keep kini
mengembalikan waktu/aktor simpan, menyimpan hasil untuk polling, dan menegakkan
versi/idempotensi. Konfigurasi Vite memakai resolusi package agar tes dapat
dijalankan dari worktree dengan dependency pada direktori induk. Koreksi ini
hanya tes, konfigurasi tes, dan dokumentasi; tidak membutuhkan redeploy aplikasi.
