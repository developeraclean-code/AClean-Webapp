# Perapian tampilan menu AClean — 27 Desember 2026

Perubahan tampilan yang ditinjau melalui galeri 30 menu disetujui Owner untuk dipush ke `main` pada 27 Desember 2026. Deployment Coolify dilakukan manual oleh Owner. Cakupan rilis adalah penataan menu, filter, tab, warna, dan layout responsif yang dijelaskan di bawah; tidak mencakup perombakan seluruh modal.

Galeri hasil build: http://127.0.0.1:4180/ . Preview memakai komponen aplikasi yang sama, data sintetis, adapter Supabase khusus preview, dan penanganan fetch lokal. Aksi bisnis pada adapter ditolak. Konfigurasi ini terpisah dari build aplikasi biasa.

## Preview per menu

| Menu | Preview lokal | Perubahan |
|---|---|---|
| Dashboard | [Buka](http://127.0.0.1:4180/?menu=dashboard) | Navigasi Ringkasan, Kinerja, Jadwal Harian, Tindak lanjut; judul bagian. |
| Finance | [Buka](http://127.0.0.1:4180/?menu=finance) | Kontrol dan tab senada; jalur gaji memakai navigasi baru; default prop bonus stabil. |
| Planning Order | [Buka](http://127.0.0.1:4180/?menu=wa-inbox) | Filter hari, tim, status, dan pencarian dalam satu panel. |
| Papan Catatan | [Buka](http://127.0.0.1:4180/?menu=schedule-notes) | Palet panel, border, dan teks diselaraskan; kelompok hari/tim dipertahankan. |
| Order Masuk | [Buka](http://127.0.0.1:4180/?menu=orders) | Dropdown status, layanan, tim, rentang tanggal, pencarian, reset; heading daftar. |
| Jadwal | [Buka](http://127.0.0.1:4180/?menu=schedule) | Dropdown teknisi untuk daftar; kontrol kalender tetap tersedia. |
| Invoice | [Buka](http://127.0.0.1:4180/?menu=invoice) | Panel pencarian/status/tanggal, pemeriksaan tambahan buka-tutup, heading daftar; tab responsif. |
| Customer | [Buka](http://127.0.0.1:4180/?menu=customers) | Panel pencarian dan keanggotaan; tab detail responsif; kelompok nomor/lokasi tetap. |
| Inventori | [Buka](http://127.0.0.1:4180/?menu=inventory) | Panel pencarian; kontrol dan tabel seragam; Harga Beli memakai kartu ponsel. |
| Price List | [Buka](http://127.0.0.1:4180/?menu=pricelist) | Panel pencarian dan layanan; tab utama responsif; kontrol senada. |
| Katalog WA | [Buka](http://127.0.0.1:4180/?menu=wa-catalog) | Warna panel dan teks diselaraskan; pola daftar/editor tetap. |
| Tim Teknisi | [Buka](http://127.0.0.1:4180/?menu=teknisi) | Tab utama responsif; gaji dikelompokkan Pembayaran Tim, Rekap, Konfigurasi. |
| Laporan Tim | [Buka](http://127.0.0.1:4180/?menu=laporantim) | Perapian sesi sebelumnya dipertahankan; ikut warna dan kontrol bersama. |
| Maintenance | [Buka](http://127.0.0.1:4180/?menu=maintenance) | 13 tab dikelompokkan Operasional, Riwayat & Analisis, Kontrak & Tagihan, Akses & Tautan. |
| Project | [Buka](http://127.0.0.1:4180/?menu=project) | Pemilih halaman dan tombol kembali di ponsel; grid ringkasan dan detail responsif; tabel dapat digeser. |
| ARA Chat | [Buka](http://127.0.0.1:4180/?menu=ara) | Header dapat membungkus di ponsel; kontrol, kontras, dan fokus senada. |
| Statistik | [Buka](http://127.0.0.1:4180/?menu=reports) | Navigasi Keuangan, Operasional, Piutang, Performa Tim; heading per bagian. |
| Deleted Audit | [Buka](http://127.0.0.1:4180/?menu=deletedaudit) | Panel filter audit; kontrol dan tabel responsif bersama. |
| Monitoring | [Buka](http://127.0.0.1:4180/?menu=monitoring) | Sembilan tab dikelompokkan Kesehatan, Otomasi & Komunikasi, AI, Rekonsiliasi & Audit. |
| Monitor WA | [Buka](http://127.0.0.1:4180/?menu=wa_groups) | Bar tab responsif dan kontrol seragam. |
| Pengaturan | [Buka](http://127.0.0.1:4180/?menu=settings) | Kategori dikelompokkan Perusahaan, Layanan & Otomasi, Administrasi. |
| Stok Material | [Buka](http://127.0.0.1:4180/?menu=mattrack) | Delapan tab dikelompokkan Stok, Proses Harian, Laporan Pemakaian. |
| Biaya | [Buka](http://127.0.0.1:4180/?menu=biaya) | Pola filter/ringkasan dipertahankan sebagai acuan; kontras dan kontrol diseragamkan. |
| Laporan Saya | [Buka](http://127.0.0.1:4180/?menu=myreport&role=Teknisi) | Filter antrean Perlu diisi, Perlu revisi, Sudah dikirim; hanya mempersempit laporan yang diizinkan. |
| Material Harian | [Buka](http://127.0.0.1:4180/?menu=matcheckout&role=Teknisi) | Kontras dan ukuran kontrol seragam; alur Pagi/Pulang dipertahankan. |
| Alat Saya | [Buka](http://127.0.0.1:4180/?menu=alatsaya&role=Teknisi) | Kontras, fokus, dan kontrol seragam pada daftar alat dan pemeriksaan tas. |
| Komisi Saya | [Buka](http://127.0.0.1:4180/?menu=komisi) | Panel filter status komisi dan tab responsif; PIN tetap di jalur yang sama. |
| Panduan | [Buka](http://127.0.0.1:4180/?menu=panduan&role=Teknisi) | Kontras dan kontrol referensi senada; isi panduan dipertahankan. |
| Kode Error | [Buka](http://127.0.0.1:4180/?menu=kodeerror) | Kontrol pencarian dan merek mengikuti gaya bersama; data referensi tetap. |
| Tata Tertib | [Buka](http://127.0.0.1:4180/?menu=tatatertib) | Kontras dan kontrol referensi/SOP mengikuti gaya bersama. |

## Source dan batas perubahan

- Komponen presentasi: `src/components/WorkspaceUI.jsx`, `src/theme/workspace.css`, dan warna `src/theme/cs.js`.
- Peta pengelompokan: `src/lib/menuLayout.js`; menerima daftar yang sudah difilter `canAccess()`. Guard `canAccess` identik dengan checkpoint sebelum pekerjaan.
- Sidebar desktop dan drawer ponsel dikelompokkan; daftar menu yang lolos hak akses tetap sama.
- `src/project/project-workspace.css` mengatur shell dan grid Project pada layar kecil.
- Perbaikan kecil yang ditemukan saat walkthrough: default `bonusCategories=[]` pada `GajiTab` membuat callback pembacaan bonus berubah setiap render ketika dibuka dari Finance. Default diganti konstanta kosong stabil. Tidak ada perubahan rumus gaji/komisi.
- Tidak ada migrasi, perubahan data produksi, atau perubahan role/RLS. Build aplikasi biasa tetap memakai konfigurasi produksinya; adapter data sintetis hanya diaktifkan oleh konfigurasi `preview/ui/vite.config.js`.

## Verifikasi

- Build aplikasi biasa dan build preview lulus. Lint, typecheck, dan 2.012 tes unit lulus.
- Walkthrough preview 30 menu pada desktop 1440 px dan ponsel 390 px: hasil akhir di `deliverables/ui-refresh-2026-12-27/browser-check.json`.
- 62 pemeriksaan tab turunan pada ponsel lulus: Maintenance 13, Project 11, material 8, Monitoring 9, Pengaturan 5, Inventori 4, Invoice 4, Gaji lewat Tim Teknisi 4, Gaji lewat Finance 4. Bukti: `subtab-check.json`.
- Filter Order, Invoice, Quotation, Customer, Price List, Laporan Saya, reset, drawer ponsel, serta penolakan akses peran telah diperiksa: `interaction-check.json`.
- Screenshot per menu dan ukuran tersedia di `deliverables/ui-refresh-2026-12-27/screenshots/`.
- Ini verifikasi UI dengan fixture lokal, bukan validasi transaksi atau seluruh data produksi. Pemeriksaan 30 menu mencakup halaman awal; 62 tab yang disebutkan adalah cakupan tertentu, bukan seluruh kemungkinan tab, modal, atau kondisi data.
- Belum diperiksa menyeluruh: Financial Planning; SLA Tracking; Customer Internal/profil/riwayat/lokasi; Unit AC di Price List; tab tambahan Monitor WA dan Biaya; PPM Calendar/Dokumen Maintenance; seluruh modal tambah/edit/detail serta keadaan data panjang, kosong, dan gagal. Batas ini sudah dijelaskan kepada Owner sebelum persetujuan push.
- Backup source, manifest pemulihan, screenshot, dan JSON hasil browser disimpan lokal dan tidak termasuk paket kode rilis.

## Menjalankan kembali preview

Jalankan dari `.worktrees/main-terbaru`:

```sh
npm run build:ui
npm run preview:ui
```

Untuk mengedit dengan pembaruan langsung gunakan `npm run dev:ui` saat server preview pada port 4180 sudah ditutup. Uji otomatis: `npm run test:ui-preview`, `node scripts/check-ui-subtabs.mjs`, dan `node scripts/check-ui-interactions.mjs`.

## Pemulihan perubahan

Untuk pembatalan rilis yang sudah masuk Git, gunakan commit pembalik (`git revert`) terhadap commit UI yang hendak dibatalkan. Hindari reset atau force-push pada `main` bersama.

Checkpoint lokal sebelum perapian seluruh menu, beserta `scripts/revert-ui-refresh.py`, masih disimpan pada komputer pengerjaan dan tidak ikut commit/push. Checkpoint tersebut mempertahankan edit lokal sebelum pekerjaan, termasuk Laporan Tim dari sesi sebelumnya. Skrip memeriksa checksum dan berhenti jika menemukan edit lanjutan; jalur lokal ini bukan mekanisme rollback deployment Coolify.
