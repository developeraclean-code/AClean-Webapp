# WhatsApp Workspace AClean

Buka tombol **WhatsApp** dari dashboard/sidebar (Owner/Admin, pengaturan `wa_monitor_enabled` aktif).

- Desktop: panel maksimal 1280 px, dengan daftar chat, percakapan, dan ringkasan pelanggan. Tombol ↗ memperbesar panel hingga memenuhi layar.
- Layar lebih kecil: ringkasan dapat dibuka melalui **Aksi pelanggan**. Di HP, tombol kembali menampilkan daftar chat.
- Cari nama, nomor, atau cuplikan pesan dari percakapan yang dimuat. Filter **Belum dibaca** dan **Baru** membantu memilah kontak.
- Nama utama inbox/header mengikuti daftar **Customer** berdasarkan kecocokan nomor, meskipun menu Customer belum dibuka. Nomor tujuan tetap terlihat; alias WhatsApp menjadi keterangan tambahan. Nama beberapa lokasi ditampilkan bersama sampai lokasi dipilih. Pencarian Customer hanya mengambil nomor dalam inbox saat panel dibuka atau di-refresh, tanpa polling tambahan. Jika gagal, tampil peringatan dan pembuatan customer/jadwal ditahan sampai verifikasi berhasil.
- Daftar inbox memuat maksimal **200 percakapan terbaru**. Batas yang sama dipakai saat bootstrap, polling latar belakang, dan refresh panel; pembaruan tidak memangkas kembali ke 100. Polling panel tetap 60 detik ketika terlihat.
- Nomor profil **Teknisi/Helper aktif** memakai nama terdaftar di inbox/header, dengan label **Teknisi terdaftar** atau **Helper terdaftar**, dapat dicari berdasarkan nama, dan tidak masuk filter **Baru**. Lookup `user_profiles` hanya membaca `id,name,phone,role` melalui sesi Owner/Admin dan RLS, sekali saat panel dibuka/manual refresh; tidak menambah kontak ke `lab_team_directory`/`team_directory_safe`. Pencocokan memakai nomor lengkap ternormalisasi. Staf diprioritaskan pada judul, sementara pilihan lokasi Customer eksplisit tetap dihormati. Nomor tujuan dan konteks invoice/order tetap memakai data pelanggan yang sudah ada. Kegagalan lookup staf ditampilkan dengan tombol coba lagi.
- Riwayat dimulai dari 100 pesan terbaru; **Muat pesan sebelumnya** menambah riwayat. Percakapan aktif diperbarui setiap 15 detik saat tab terlihat.
- Draf terpisah per nomor selama sesi panel. Balasan cepat menambahkan teks ke draf; pesan baru dikirim lewat **Kirim** atau Enter di desktop. Shift+Enter membuat baris baru. Di HP, Enter selalu membuat baris baru.
- Jika nomor memiliki beberapa lokasi pelanggan, pilih lokasi sebelum membuat jadwal/reorder atau melihat tagihan.
- **Buat jadwal** dan **Reorder** membuka pop-up planning di atas percakapan. Pilih tanggal, Team opsional, serta jam mulai–selesai; klik **Simpan planning** untuk membuat job. Default status **PENDING**; pelanggan dapat ditandai terkonfirmasi tanpa menunggu anggota tim. Setelah disimpan, **Lihat di Jadwal** membuka kalender mingguan per Team pada minggu pekerjaan. Tidak ada dispatch otomatis. Rincian alur, roster harian, dan reschedule: [Jadwal Team](TEAM_SCHEDULING.md).
- Panel pembayaran menampilkan sisa invoice UNPAID, OVERDUE, dan PARTIAL_PAID. Draf pengingat memakai sisa tagihan, bukan nominal awal. Bukti pembayaran dapat diverifikasi melalui tab **Verifikasi bayar**.

## Papan Catatan dan Planning Order — perubahan lokal 2 Desember 2026

Menu **Papan Catatan** untuk Owner/Admin menampilkan buku jadwal Senin–Sabtu. Catatan
per tim disimpan bersama melalui RPC `save_schedule_note_block`; draf browser
menjadi cadangan saat backend tidak tersedia. Tombol **Catat jadwal** pada panel
WhatsApp membawa permintaan ke buku tersebut tanpa membuat order atau mengirim
pesan.

Setelah pratinjau diperiksa, **Konfirmasi & ON** memakai RPC
`confirm_schedule_note_jobs_flexible` untuk membuat job tim yang masih OFF
berstatus PENDING dalam satu transaksi, tanpa dispatch WhatsApp. Nama, nomor,
alamat, jam mulai dan selesai, layanan, unit, tim, dan teknisi wajib diperiksa.
Pratinjau hanya membaca dan mengoreksi draf; order dibuat setelah tombol
konfirmasi ditekan. Job lain dalam tim yang sudah ON tetap tertaut ke ordernya.
Versi catatan diperiksa dalam transaksi agar pratinjau lama tidak membuat order
ganda atau memakai teks yang berubah.
Pilihan tim dibaca dari `team_presets`, termasuk tim yang belum memiliki order,
serta slot historis yang masih muncul pada order yang dimuat.

Perubahan lokal 1 Desember: kartu Team 1, Team 2, dan seterusnya menampilkan
teknisi default dari `team_presets`. Pratinjau job mengisi teknisi tersebut
berdasarkan slot tim; koreksi manual pada popup tetap tersimpan untuk job itu.
Saat slot diganti di popup, teknisi mengikuti preset slot yang baru. Nama ini
adalah isian awal; penugasan sebenarnya masih dapat dirapikan di Planning Order.
Tim tanpa teknisi preset ditandai agar dilengkapi sebelum konfirmasi. Kode
ini sudah berada di `main` pada checkpoint 2 Desember; itu belum menjadi bukti
perilaku produksi.

Simulasi lokal catatan 30 November 2026: parser menerima `jam 8.40` dan jam
siang singkat dalam urutan harian (`jam 2` → 14.00), melewatkan istirahat,
mempertahankan instruksi lengkap di catatan order, dan menahan konfirmasi bila
layanan tanpa petunjuk jelas atau jumlah unit belum disebut. `Service`/`servis`
biasa memakai Cleaning sebagai awal; Complain, pemasangan, Repair, dan
Maintenance dipilih bila keterangannya jelas. Nama anggota tambahan dalam
judul tim ikut disimpan di catatan order; hanya satu teknisi utama berasal dari
Team Preset. Penugasan anggota lain harus dirapikan di Planning Order. Contoh
pelanggan dan nomor untuk simulasi ada di `nov30.local.json` yang diabaikan Git;
file tersebut tidak menjadi bagian rilis.

Pemeriksaan metadata baca-saja VPS pada 1 Desember menemukan tabel catatan,
RPC autosave, RPC konfirmasi, serta kolom tautan Planning Order sudah tersedia;
tabel berisi empat grup. Pemeriksaan ini tidak membaca isi catatan atau membuat
order. Migrasi `250_shared_weekly_schedule_notes.sql` dan
`253_schedule_note_planning_confirmation.sql` disertakan untuk mereproduksi
skema pada lingkungan lain; migrasi 253 juga aman terhadap kolom yang sudah ada.
Kode menu/sinkronisasi masuk GitHub `main` pada `ca278461d8783c8dc84b5b7369f126c5943d609e`.
Pada 1 Desember, `/api/health` produksi melaporkan build `ca27846`; tampilan
akun Owner/Admin yang sudah login belum diaudit ulang secara independen.

Iterasi lokal 1 Desember menambah tombol **Pratinjau tim** di samping sakelar
ON/OFF per tim. Koreksi di popup langsung muncul di **Hasil pratinjau** kartu;
setelah autosave berhasil, koreksi disimpan di `review_rows` dan dapat dibaca
Owner/Admin lain. Catatan bebas asli tetap utuh. Jika catatan bebas untuk job
yang sama diubah, pratinjau dihitung ulang dari teks baru. Perubahan bersamaan
antar-admin meminta pilihan versi, bukan menimpa diam-diam.

Tim baru OFF; klik ON membuka pratinjau, lalu ON baru menyala setelah
konfirmasi membuat order PENDING. Tombol **OFF job ini** di pratinjau atau
**Hapus** pada job asal Papan Catatan di Planning Order memanggil
`withdraw_schedule_note_job`: hanya job tersebut dibatalkan, ditampilkan OFF,
dan dapat dikoreksi lalu di-ON lagi dengan ID order baru. Sakelar tim OFF
memanggil `withdraw_schedule_note_team_flexible` untuk membatalkan semua job
tim dalam satu transaksi. OFF hanya diizinkan untuk order PENDING tanpa
dispatch, laporan, invoice, proyek, atau order turunan. Pembatalan tercatat
sebagai status CANCELLED; baris order tidak dihapus secara fisik. Penghapusan
fisik order yang masih tertaut diblokir di database. Job ON lain tetap ON
ketika satu job di-OFF. Baris catatan OFF dapat diubah dan baris baru dapat
ditambah meski sebagian tim ON; teks baris job ON, termasuk jamnya, harus
di-OFF dahulu sebelum diubah. Nama tim dapat diubah, tetapi tanggal/tim yang
memiliki job ON tidak dapat dihapus atau dipindah. Order yang sudah diproses
tetap dikelola dari Planning Order dan tidak dapat dikembalikan menjadi draf.
Order CONFIRMED historis tidak diubah oleh migrasi ini.
Pratinjau membaca Planning Order pada tanggal
tersebut saat pratinjau dibuka dan tepat sebelum konfirmasi. Kecocokan nomor WA,
tanggal, jam, layanan, dan unit menahan konfirmasi; order lain pada nomor WA dan
tanggal yang sama meminta tinjauan dan centang manual. Jika pembacaan gagal atau
melebihi 1.000 order pada satu tanggal, konfirmasi ditahan. Pemeriksaan ini
mengurangi duplikasi dari antarmuka, tetapi belum menjadi batasan unik database
lintas semua jalur pembuatan order. Preview aman dengan data simulasi berada di
`/preview/schedule-notes/index.html`. Migrasi 254 sudah ada di `main` pada
checkpoint 2 Desember. Perubahan per-job memakai migrasi forward-only
`256_schedule_note_individual_planning_links.sql`. Pada 3 Desember, Owner
melaporkan migrasi 255 dan 256 berhasil dijalankan di Supabase VPS; penerapan
dan perilaku aplikasi produksi belum diverifikasi secara independen. Migrasi 256
menambahkan tautan per job dan menonaktifkan RPC ON/OFF lama untuk klien yang
masih memakai versi aplikasi sebelumnya; klien itu perlu dimuat ulang setelah
rilis kode. Uji PGlite dan unit/build lokal belum menggantikan uji peran nyata
dan alur browser pada lingkungan yang sudah menerima rilis.

## Lima peningkatan operasional

### Tambahan ARA — lokal 7 Oktober 2026

Lihat [ARA_READINESS](ARA_READINESS.md). Setelah migrasi 196 dan deployment, **Draf ARA** tersedia per percakapan untuk Owner/Admin. Mode default `review` tidak mengirim otomatis; `auto_safe` hanya sapaan/terima kasih sederhana. Draf model, harga, booking, pembayaran dan komplain selalu diperiksa admin. Draf bukan riwayat pesan terkirim.

Seluruh keluaran customer ARA diberi `- Auto Reply by ARA -` tepat sekali di akhir, termasuk fallback dan draf lama yang disalin ke composer. Admin dapat mengenali balasan ARA, tetapi penanda ini bukan bukti pesan terkirim/dibaca atau pembayaran diverifikasi. Menyalin draf tidak mengirim; gunakan tombol Kirim. Balasan manual murni dan notifikasi cron tidak diberi penanda ARA otomatis.

1. **Tindak lanjut bersama.** Status, pengingat WIB, penanggung jawab, dan catatan internal tersimpan di database. Filter **Belum selesai** dan **Jatuh follow-up** membantu prioritas. Perubahan admin lain menolak penyimpanan versi lama sehingga catatan tidak tertimpa diam-diam. Pesan pelanggan yang masuk membuka kembali tindak lanjut berstatus selesai atau menunggu pelanggan.
2. **Slot jadwal.** Membaca order dan ketersediaan teknisi pada tanggal pilihan, memperhitungkan durasi, teknisi pendamping, ketidakhadiran, dan benturan waktu. Slot diperiksa ulang sebelum membuat draf penawaran atau membuka pop-up planning dengan Team, tanggal, dan jam terisi. Rekomendasi berbasis Team mengikuti preset dan roster tanggal pilihan. Pekerjaan tanpa tim tetap tercatat; ketersediaan anggota perlu diperiksa saat roster diisi atau diubah.
3. **Alokasi bukti bayar.** Pilih bukti, periksa nominal/metode, lalu pilih invoice dari nomor yang sama; nama lokasi selalu ditampilkan. Pembayaran parsial dan satu transfer untuk beberapa invoice didukung. Alokasi otomatis mendahulukan jatuh tempo. Konfirmasi mencatat pembayaran, memperbarui saldo/status, dan menyelesaikan suggestion dalam satu transaksi. Koreksi nominal memerlukan catatan. Retry memakai ID transaksi yang sama; perubahan formulir dikunci selama hasil transaksi belum diketahui.
4. **Pengiriman tercatat dan PDF.** Pesan, PDF invoice yang disetujui, dan laporan terverifikasi menggunakan catatan pengiriman di server. Status dibedakan menjadi sedang diproses, diterima gateway, gagal, dan belum pasti. Permintaan dengan ID yang sama tidak mengirim ulang. Timeout tidak memicu retry otomatis atau fallback attachment yang berisiko menggandakan pesan. Riwayat menampilkan waktu, pelaku, dokumen, dan hasil gateway.
5. **Servis berkala.** Rekomendasi berdasarkan pekerjaan Cleaning/Maintenance yang sudah COMPLETED/PAID, minimal 90 hari sebelumnya, tanpa order aktif pada lokasi tersebut. Draf reminder mempertahankan penanda pelanggan saat berpindah chat. Pengiriman manual dan cron berbagi cooldown 30 hari; status belum pasti juga menahan pengiriman berikutnya. Penanda kontak otomatis lama (`last_rating_request`) ikut dihormati.

Riwayat pengiriman yang masih `SENDING` atau `UNCERTAIN` perlu diperiksa terhadap gateway sebelum tindakan manual berikutnya. Tidak ada klaim bahwa pesan telah diterima perangkat atau dibaca pelanggan. Jika gateway menerima pesan tetapi penyimpanan hasil gagal, catatan tetap tertahan untuk pemeriksaan, tanpa mengirim ulang otomatis.

Identitas pelanggan dibaca langsung dari Customer untuk nomor dalam inbox dengan pagination; tidak bergantung pada batas 1.000 customer di menu. Pencocokan mendukung format nomor tersimpan `628…`, `+628…`, `08…`, dan `8…`, tanpa menebak dari nama atau potongan nomor. Nomor alternatif yang hanya tertulis di catatan belum ditautkan otomatis. Order, invoice, dan bukti bayar berasal dari data yang sudah dimuat aplikasi. Invoice menggunakan koleksi gabungan yang mencakup invoice outstanding. Ini bukan sinkronisasi seluruh riwayat WhatsApp Web. Pengiriman media baru, panggilan, dan tanda pesan dibaca penerima belum tersedia. Status pengiriman sukses berarti gateway menerima permintaan, bukan konfirmasi pesan telah dibaca.

## Pemeriksaan

### Preview lokal terpisah

```sh
npm run preview:wa
```

Buka **http://127.0.0.1:4174**. Server ini terpisah dari aplikasi utama, tidak membaca `.env.local`, tidak memerlukan login, dan tidak memakai koneksi Supabase/Fonnte. Seluruh data memakai memori browser. Jadwal/reorder membuka pop-up planning yang sama dengan aplikasi utama, dengan penyimpanan database tiruan. Klik **Simpan planning → Lihat di Jadwal** untuk melihat job pada kalender Team. Tombol **Planning Order** tetap membuka pengelolaan roster/form lama. Pembayaran dan riwayat pengiriman juga hanya mengubah data demo. Coba **Andi** untuk beberapa lokasi dan alokasi pembayaran, atau **Maya** untuk reminder servis. **Reset demo** mengembalikan data awal. Tutup panel untuk mengakses opsi simulasi pengiriman gagal.

Edit `src/views/WaPanel.jsx` / `src/views/WaPanel.css`, kemudian refresh browser untuk melihat perubahan. Tekan Ctrl+C di terminal untuk menghentikan server. Port dapat diubah dengan `WA_PREVIEW_PORT=4175 npm run preview:wa`.

Jika Node dari nvm menampilkan `Bad CPU type in executable` pada Mac ini, gunakan Node universal yang tersedia:

```sh
/usr/local/bin/node scripts/preview-wa-workspace.mjs
```

### Pengujian otomatis

```sh
npm run build
npm run lint
npm test
npx playwright test -c e2e/wa-workspace.config.js
```

Suite browser terisolasi memakai fixture dan gateway tiruan; tidak memerlukan login atau mengirim pesan ke pelanggan. Mencakup pemilihan lokasi, reorder, respons terlambat, draf per nomor, konflik tindak lanjut, pemeriksaan ulang jadwal, retry pembayaran, PDF, cooldown reminder, hasil pengiriman belum pasti, dan tata letak HP.

Pengujian transaksi SQL terpisah memakai PostgreSQL/WASM (PGlite 0.5.8). Dependency ini dipasang di direktori sementara, tidak ditambahkan ke aplikasi:

```sh
npm install --prefix /private/tmp/aclean-wa-dbcheck --no-save @electric-sql/pglite@0.5.8
WA_PGLITE_MODULE=/private/tmp/aclean-wa-dbcheck/node_modules/@electric-sql/pglite/dist/index.js node scripts/test-wa-workspace-db.mjs
```

Script membangun schema pendukung minimal, memuat fungsi asli migrasi 170/171/173 serta migrasi 193, kemudian menguji transaksi, rollback, duplikasi bukti, batas saldo, pembatasan role/RLS, versi tindak lanjut, pencatatan dokumen, dan cooldown manual/cron. Script tidak membaca environment Supabase atau mengakses database produksi. Ini belum menguji race antar-koneksi pada Supabase sebenarnya.

Hasil verifikasi lokal setelah perbaikan identitas Customer, 6 Oktober 2026:

- 826 test dalam 90 file Vitest lulus, pada base yang sudah mencakup Mode Darurat.
- 26 test browser WhatsApp/Planning lulus, termasuk nama Customer tanpa membuka menu Customer, nomor tujuan kirim, beberapa lokasi, kegagalan/retry lookup, format nomor, tanpa polling Customer tambahan, desktop/HP, pop-up, roster, reschedule, konflik admin, grid sampai 19:00, navigasi lintas minggu, dan planning malam yang tetap terlihat di Planning Order.
- Lookup identitas melalui akun Owner/RLS produksi lulus: pada sampel 100 percakapan terbaru, 54 nomor cocok dengan 77 baris Customer/lokasi. Pemeriksaan read-only; tidak ada pesan dikirim atau data pelanggan diubah.
- 13 kelompok kontrak SQL WhatsApp dan 13 kelompok kontrak SQL planning lulus dengan PostgreSQL/WASM.
- Build produksi, lint `src`, typecheck, pemeriksaan sintaks backend, dan `git diff --check` lulus.
- Smoke test preview localhost lulus: navigasi reorder, kirim berhasil/gagal, slot jadwal, alokasi pembayaran, reset; tanpa error JavaScript atau permintaan jaringan eksternal.
- Pemeriksaan nomor migrasi tidak menemukan duplikasi baru; gap lama 024 dan 091 masih dilaporkan.

## Penerapan ke lingkungan nyata

### Provider WABLAS

Sebelum mengaktifkan WABLAS, siapkan `WABLAS_TOKEN`, `WABLAS_SECRET_KEY`, dan token acak `WABLAS_WEBHOOK_SECRET` di environment server; pasang URL callback yang sama pada pengaturan webhook dan tracking WABLAS. Jika URL media/redirect tidak berada di `*.wablas.com`, tambahkan nama host tepatnya ke `WABLAS_MEDIA_HOSTS`. Terapkan migrasi `235_wablas_provider_parity.sql` setelah 233/234. Setelah deploy, uji koneksi, satu pesan teks, satu PDF, webhook masuk pribadi/grup, status callback, media, serta pergantian provider. WABLAS mengembalikan status antrean awal; itu bukan bukti pesan sudah delivered/read. Pengiriman dengan hasil tidak pasti tidak diulang otomatis agar tidak menghasilkan pesan ganda. Catatan ini menjelaskan implementasi lokal dan tidak menyatakan migrasi atau deploy produksi telah dilakukan.

Migrasi **193 dan 194 sudah diterapkan pada produksi pada 5 Oktober 2026 (WIB)** dan dicatat dalam `supabase_migrations.schema_migrations`. Uji transaksi pada schema produksi sebelum/sesudah migrasi lulus dengan rollback: planning Owner/Admin, penolakan Teknisi/RLS, benturan slot, retry, reschedule, pembatalan, pembayaran parsial, serta finalisasi outbox dan audit dokumen. Tidak ada pesan Fonnte yang dikirim atau data uji yang dipertahankan. Frontend/backend dipublikasikan melalui commit rilis ini. Urutan untuk lingkungan lain:

1. Pastikan lingkungan tujuan sudah memiliki schema/fungsi sebelumnya, khususnya `record_invoice_wa_sent`, `record_report_card_wa_sent` (170/171), pembayaran atomik (173), tabel WhatsApp/payment suggestions, dan `customers.last_rating_request` (031).
2. Terapkan `migrations/193_whatsapp_workspace.sql` dan `migrations/194_team_schedule_planning.sql` melalui mekanisme migrasi AClean. Prasyarat migrasi 194 dan batas pengujian tercantum di [TEAM_SCHEDULING.md](TEAM_SCHEDULING.md). Migrasi menambah `wa_followups`, `wa_outbox`, `wa_payment_receipts`, RLS, RPC, dan trigger pembukaan kembali follow-up. Jangan menjalankannya dua kali secara manual.
3. Setelah migrasi berhasil, deploy backend, cron, dan frontend bersama. Route `/api/wa-workspace-send` memerlukan autentikasi Owner/Admin dan konfigurasi Supabase/Fonnte server yang sudah digunakan aplikasi. Jika penyimpanan pengiriman belum tersedia, cron melewati reminder terkait dan mencatat kegagalan.
4. Di staging, uji akun Owner/Admin dan akun yang ditolak, satu nomor uji yang disetujui, PDF invoice/laporan, pembayaran parsial, dua admin bersamaan, serta reminder manual/cron. Pastikan status gateway dan audit database sesuai.

Schema produksi dan transaksi inti sudah diuji. Pengiriman Fonnte nyata, upload PDF, dan race lintas koneksi/jalur lama masih perlu uji terkontrol. Preview lokal tetap simulasi. Outbox memakai UUID permintaan dan menyimpan ID pesan bigint yang dibuat database; retry finalisasi tidak membuat pesan/audit ganda. Bukti bayar ditautkan ke ledger melalui catatan suggestion dan receipt alokasi, tanpa mengandalkan kolom `invoice_payments.payment_id` yang tidak ada.

## Perubahan lokal 12 November 2026 — nama staf dan inbox 200

Implementasi di atas lulus 1.736 tes Vitest, 42 tes browser terisolasi, lint,
typecheck, build, dan pemeriksaan nomor migrasi. Tidak membutuhkan migrasi baru.
Skema/RLS produksi diperiksa read-only; simulasi Owner/Admin masing-masing dapat
membaca 16 profil lapangan aktif. Ini belum login browser staf nyata atau rilis
produksi. Pada tahap implementasi awal tidak ada commit, push, deploy, perubahan
konfigurasi VPS, atau mutasi bisnis. Status persiapan rilis berikutnya dicatat
di laporan kapasitas. Pengukuran kapasitas dan batas kesimpulannya ada di
[WA_WORKSPACE_CAPACITY_2026-11-12.md](WA_WORKSPACE_CAPACITY_2026-11-12.md).

Persiapan kandidat rilis berikutnya memakai `main` GitHub `960e98c` dan branch
`codex/wa-staff-inbox-200`; pengujian ulang menghasilkan 1.750 tes unit dan 42
tes browser lulus. Ini belum bukti deployment. Metadata sumber Coolify belum
bisa diverifikasi karena token API tersimpan menerima HTTP 401.
