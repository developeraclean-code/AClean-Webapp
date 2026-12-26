# Pemindahan stok DSP — 26 Desember 2026

Atas instruksi Owner, stok DSP gudang project dipindahkan melalui transaksi
database ke inventory_units; delapan item sumber bersaldo nol dan diarsipkan,
disertai catatan dan ledger project. Master DSP 3PK MATDSP3PK dibuat dengan
harga beli Rp210.000/m dan harga jual Price List Rp320.000/m. Label unit baru
memuat kode belakang asal dan kata Project.

Migrasi 270 dan pemindahan empat roll DSP 1PK dari SKU022 ke MATQZAQ dijalankan
bersama di VPS dan COMMIT terkonfirmasi. Roll asal tetap diarsipkan dengan
stok dan riwayatnya; unit tujuan aktif mempertahankan label dan saldo yang sama:
1201 7 m, 1202 15 m, A1 2 m dan A2 3 m. Trigger 270 menolak perubahan stok,
penggantian identitas atau pemulihan arsip yang ditandai pindah; percobaan
koreksi terhadap arsip mengembalikan error dan transaksi dibatalkan, bukan
otomatis dialihkan ke unit baru. Uji lokal serta percobaan perubahan dalam
subtransaksi produksi lulus. Hasil baca ulang 21.46 WIB: Hoda 1PK 184,4 m;
DSP 1PK 45 m, 2PK 19 m, 3PK 4 m; saldo masing-masing DSP sama dengan jumlah
unit aktif dan stok DSP project aktif nol.

Atas instruksi Owner berikutnya, roll `Roll 2PK DSP - 1202` 11 m dipindahkan
dalam satu transaksi dari SKU023 ke MATTBBC, dengan roll asal diarsipkan dan
riwayat tetap melekat. Uji subtransaksi membuktikan pengaman 270 menolak
perubahan stok pada arsip. Baca ulang 21.49 WIB: Hoda 2PK 101 m dan DSP 2PK
30 m; keduanya sama dengan jumlah unit aktif. DSP 1PK tetap 45 m, 3PK 4 m.

Migrasi diterapkan langsung melalui psql; database sebelumnya tidak memiliki
ledger `supabase_migrations.schema_migrations`, dan pencatatan ledger pada
langkah ini belum diverifikasi. Browser webapp belum diuji.
