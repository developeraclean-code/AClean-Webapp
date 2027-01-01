# Kontrak Tim & Performa dan SLA — 31 Desember 2026

Perubahan ini disiapkan lokal, belum di-deploy. Data produksi diperiksa dengan
akun Owner melalui Data API VPS (`sb.aclean.id`), bukan Supabase managed lama.
Tidak ada migrasi, koreksi bonus, pelunasan, atau mutasi bisnis produksi.

## Periode, keanggotaan dan sumber

- Performa dan SLA memakai satu pemilih bulan kalender, berdasarkan `orders.date`.
  Semua kolom teknisi/helper 1–3 dan `assigned_members` diperiksa dengan nama
  trim/case-insensitive; satu ID order dihitung sekali pada masing-masing anggota.
- Job batal dan jadwal ulang ditampilkan terpisah dari KPI. Anggota nonaktif tidak
  masuk peringkat/SLA aktif; rincian historinya tetap dapat dipilih.
- Job harian/bulanan adalah penugasan order/kunjungan, bukan jumlah invoice atau
  unit AC. Total penugasan antaranggota tidak sama dengan jumlah job unik.
- Rekap mingguan adalah tujuh tanggal inklusif sampai hari ini, atau akhir bulan
  jika melihat bulan lampau. Bulanan tidak memakai 30 hari bergulir.
- `src/data/teamPerformance.js` membaca order periode dengan paginasi 500 baris,
  lalu laporan berdasarkan ID job dan invoice berdasarkan ID/link job dalam batch
  100. Laporan yang baru masuk bulan berikutnya tetap mengikuti bulan job.
  Sumber ini tidak memakai cache bootstrap 500 order / invoice terbaru.
- Gagal membaca salah satu sumber menyembunyikan KPI parsial sampai Refresh
  berhasil. Hasil permintaan lama tidak boleh menimpa bulan yang baru dipilih.

## SLA

- Kohort: job bulan terpilih dengan jadwal sudah berakhir pada waktu pemeriksaan.
  Job masa depan tidak menurunkan completion/SLA; belum ada kohort berarti skor
  kosong, bukan skor nol atau skor default.
- Completion memakai `ORDER_DONE_STATUSES`, dengan penyebut job yang sudah lewat
  jadwal. Jumlah selesai bulanan tetap ditampilkan terpisah.
- Tepat waktu: laporan masuk paling lambat 24 jam setelah akhir jadwal, atau jam
  mulai jika jam akhir tidak tersedia. Jam DB `HH:mm`/`HH:mm:ss` dibaca sebagai WIB;
  jadwal malam yang berakhir sebelum jam mulai berakhir pada tanggal berikutnya.
- Belum ada laporan setelah tenggat termasuk terlambat. Waktu yang tidak lengkap
  dikeluarkan dari sampel dan jumlahnya ditampilkan, bukan dianggap tepat waktu.
  Rata-rata jam hanya memakai laporan yang benar-benar memiliki timestamp.
- Komplain adalah rasio kunjungan layanan Complain pada tim yang ditugaskan;
  metrik ini **tidak membuktikan kesalahan teknisi pada pekerjaan asal**.
- Perbaikan gratis memakai flag `invoices.repair_gratis`, bukan total Rp0.
  Invoice aktif tertaut dihitung satu kali per anggota, termasuk helper. Invoice
  CANCELLED tidak masuk sampel.
- Skor mempertahankan bobot completion 40%, tepat waktu 30%, komplain 20%, gratis
  10%. Komponen komplain memakai `max(0,100-rasio*5)` dan gratis
  `max(0,100-rasio*4)`. Komponen tanpa sampel dikeluarkan dan bobot sisanya
  dinormalisasi. Skor adalah indikator operasional, bukan penentu bonus/gaji.

## Rekap bonus

- Job berbonus berarti ID job tercakup entri bonus aktif yang **sudah disimpan**.
  `daily_team_jobs` mencakup beberapa job dengan satu entri harian. Nominal bonus
  grup tidak disalin menjadi nominal bonus masing-masing job.
- Rekap memakai preview omzet harian yang sama dengan Komisi. Kandidat belum
  disimpan, invoice belum lunas, HPP/alokasi belum pasti, penanda lintas hari,
  dismissed dan VOID mempunyai alasan terpisah. Preview tidak menambah saldo.
- Grup yang sudah memiliki bonus material tetapi omzet/HPP belum pasti tetap
  ditampilkan untuk review. Tidak mengganti bonus material menjadi bonus harian
  dan tidak membayar otomatis.
- Aturan lintas hari per job dan bonus grup masih berbeda pada kode/RPC yang
  sudah ada. Ini memerlukan keputusan bisnis; perubahan ini hanya memperjelas
  perbedaan, tanpa mengubah eligibility tersimpan atau penanda order.

Verifikasi: unit/regresi periode, paginasi >1.000 baris, waktu WIB/lintas tengah
malam, anggota helper/tambahan, laporan bulan berikutnya, kondisi kosong/gagal,
serta dua skenario browser untuk rincian harian, pergantian bulan, SLA dan Refresh.
Pembaca baru juga berhasil membaca skema/data produksi secara baca-saja.
