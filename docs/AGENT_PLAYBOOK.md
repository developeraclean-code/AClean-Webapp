# AGENT_PLAYBOOK.md — Protokol Eksekusi untuk AI Agent

> Tujuan: model apa pun (Sonnet / Opus / lainnya) menghasilkan output berkualitas konsisten di repo ini
> TANPA buang token menebak-nebak konteks. Baca section yang relevan dengan tugasmu SEBELUM menulis kode.
> CLAUDE.md = fakta repo. File ini = CARA KERJA.

---

## Fase 0 — Orientasi (selalu, maks 2-3 tool call)

1. **Identifikasi tipe tugas** → lompat ke playbook di bawah (§Playbook per Tipe Tugas).
2. **Jangan percaya ingatan/asumsi.** Sebelum mengklaim "fungsi X ada di file Y" atau "flow-nya begini",
   grep/baca kode aslinya dulu. Memory atau dokumentasi >2 minggu wajib re-verifikasi terhadap kode.
3. **Cari kode yang sudah ada sebelum menulis baru.** Helper hampir pasti sudah ada di:
   - `src/lib/` (phone, dateTime, pricing, validators, customers, inventory, safeJson)
   - `src/data/reads.js` (semua SELECT) dan `src/data/writes.js` (semua INSERT/UPDATE/DELETE)
   - `api/_*.js` (shared backend: `_auth`, `_logger`, `_r2-upload`, `_ai-text`, `_ai-vision`, `_validate`)
   Menulis ulang helper yang sudah ada = bug ganda di masa depan. Grep dulu, tulis belakangan.
4. **Cek skill yang tersedia** — kalau tugas cocok, PAKAI skill-nya, jangan kerjakan manual:
   - `new-migration` → semua perubahan schema DB
   - `cron-toggle-check` → tambah/ubah cron task atau debug WA leak
   - `role-access-check` → tambah menu/view atau ubah guard role
   - `extract-modal` → refactor modal keluar dari App.jsx
   - `verify` → sebelum commit perubahan non-trivial

## Fase 1 — Rencana singkat sebelum edit (untuk tugas >1 file)

Tulis 3-5 baris SEBELUM edit pertama:
- File yang disentuh + urutan edit
- Ada perubahan DB? (→ migrasi + RLS)
- Ada jalur paralel yang harus paritas? (lihat §Paritas di bawah)
- Cara verifikasi di akhir

Kalau rencana tidak bisa ditulis dalam 5 baris, tugasnya belum dipahami → kembali ke Fase 0.
Untuk fitur besar/ambigu: tanya user dulu, jangan mengarang requirement.

---

## Playbook per Tipe Tugas

### A. Perubahan schema DB (tabel/kolom/RLS baru)

1. Pakai skill `new-migration`. Nomor = tertinggi di `migrations/` + 1 (cek `ls migrations/ | tail`,
   pernah ada nomor dobel — jangan diulang). JANGAN ambil nomor dari daftar Migrations Status di
   CLAUDE.md: 21 Agu 2026 daftar itu berhenti di 126 padahal folder sudah 132.
2. **RLS wajib dipikirkan di migrasi yang sama**, bukan menyusul:
   - Policy `TO authenticated` (user login via signInWithPassword), BUKAN `anon` — gotcha klasik.
   - Tabel finansial → role-tier Owner/Admin/Finance (contoh: migrasi 119).
   - Teknisi hanya baris miliknya → pakai helper `is_my_job(job_id)` / `get_my_role()` (migrasi 117).
3. Tulis idempotent (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `UPDATE ... WHERE nilai_lama`) — migrasi
   hand-run, re-run tidak boleh error. Dua jalur menjalankan: user paste ke Supabase SQL Editor, ATAU
   agen apply sendiri lewat MCP `apply_migration` kalau user minta "jangan manual". Catatan: MCP
   `execute_sql` untuk menulis data prod bisa diblok classifier, `apply_migration` lolos (21 Agu 2026,
   migrasi 133-136). Selalu verifikasi dengan SELECT sesudahnya — jangan percaya `{"success":true}` saja.
4. **Kunci RLS wajib DISIMULASIKAN sebagai sesi asli, bukan dibaca saja** — di dalam
   `BEGIN; set local role authenticated; set local request.jwt.claims = '{"sub":"<uuid>"}'; ... ROLLBACK;`
   Uji DUA sisi: serangan (harus ditolak) DAN kerja normal (harus tetap lolos), lalu SELECT
   ulang untuk membuktikan rollback bersih. 25 Agu 2026 simulasi ini menangkap cacat rancangan
   sendiri: `WITH CHECK` yang memaksa nilai akhir (`confirm_status = 'PENDING'`) menolak UPDATE
   yang memang tidak menyertakan kolom itu di payload — teknisi jadi tak bisa menyunting barisnya
   sendiri. Aturan turunannya: **`WITH CHECK` untuk menyaring BARIS, arah perpindahan nilai
   diserahkan ke trigger** (trigger bisa banding OLD vs NEW, `WITH CHECK` tidak).
5. Setelah applied: update daftar migrasi di CLAUDE.md.
6. Kolom baru dipakai frontend? Cek daftar kolom di `reads.js`/`writes.js` (mis. `INVOICE_COLS`) —
   lupa menambah kolom di sana = fitur silent broken (pernah terjadi: badge quotation_id).

### B. Cron task / fitur WhatsApp baru

1. Pakai skill `cron-toggle-check` untuk memahami pola, lalu WAJIB:
   - Toggle AND-logic: `isCronJobEnabled(togMap, key)` **DAN** standalone key `=== "true"`.
   - Fetch `app_settings` harus include key `"cron_jobs"`.
   - Toggle baru harus muncul di Settings UI dan sync KEDUA tempat (standalone + cron_jobs JSON).
   - Backfill key di `app_settings` saat menambah strict check — kalau tidak, task mati diam-diam
     (insiden 12 Jul: 5 task mati senyap).
2. Task baru masuk lewat **dispatcher `task=tick`** (`api/cron-reminder.js` → `api/_tasks/`), BUKAN
   entry cron baru di vercel.json (Vercel Hobby cron tidak andal; GitHub Actions ping per jam).
3. Webhook inbound berisiko retry (Fonnte retry kalau respons >5s) → pakai pola `wa_webhook_dedup`
   (INSERT dedup_key sebagai mutex atomic; 409 = skip).
4. Kirim WA ke Owner/Admin: filter `active = true` di user_profiles (insiden WA bocor ke admin nonaktif).
5. Kirim PDF via Fonnte: metode `url` (Fonnte yang fetch), JANGAN upload biner (ECONNRESET).

### C. Menu / view / perubahan role

1. Pakai skill `role-access-check` setelah selesai.
2. Urutan wiring view baru: file di `src/views/` → lazy import + `renderContent()` di App.jsx →
   entry `canAccess()` → bungkus `ViewErrorBoundary` → update tabel Role Access di CLAUDE.md.
3. Jangan pernah menambah akses Admin ke fitur Owner-only (pricelist, settings, monitoring,
   statistik, deleted audit, finance) tanpa konfirmasi Owner — UI guard DAN RLS DB dua-duanya.
4. Styling: inline object dari `cs` (src/theme/cs.js), dark mode default. Tidak ada CSS framework.

### D. Invoice / laporan teknisi

**Aturan paritas (paling sering bikin bug):** perhitungan invoice punya 2 builder paralel —
jalur submit (`laporanInvoice.js`) dan jalur verify (`LaporanTimView`). Perubahan logika harga/item
di satu jalur WAJIB dicerminkan di jalur satunya, lalu tes KEDUA jalur.

- Invoice dihitung dari LAPORAN (price list global), bukan dari penawaran/quotation.
- Job multi-hari = 1 invoice anchor di induk; laporan hari berikutnya SKIP (tidak menambah invoice).
- Item section "Barang" harus jadi line item (pernah drop dari total = kurang tagih).
- Setelah `markInvoicePaid()` → `orders.status = 'PAID'` juga.
- Guard pembatalan biaya cleaning harus name-based, bukan "ada baris jasa apa pun".
- `job_id` di form laporan (`laporanModal.id`) JANGAN dipercaya begitu saja — verifikasi live ke
  `orders` (customer+teknisi match) sebelum insert `service_reports`/`invoices`. Insiden nyata
  (Wilcent/DB Style, 03 Agu 2026): laporan tersubmit 7 detik setelah order baru dibuat dengan
  `job_id` menunjuk order LAIN (state modal stale) → status order asli tak pernah update, status
  order lain malah ke-INVOICE_APPROVED. Guard ditambahkan di `submitLaporan.js` (awal fungsi) dan
  `approveInvoiceCore.js` (cross-check `inv.customer` vs `order.customer` sebelum update status).

### E. Bugfix

0. **Konflik bisnis bukan serialization failure.** Jangan `RAISE ... ERRCODE='40001'` untuk versi stale, idempotency key berbeda isi, atau status bisnis berubah. PostgREST 14 dapat mengulang transaksi itu tanpa batas dan memenuhi pool (insiden 29 Desember 2026). Gunakan `PT409`/HTTP 409; pertahankan draf dan tunggu keputusan pengguna, tanpa replay mutasi otomatis. Migrasi 272 memperbaiki fungsi yang sudah terpasang; `check:migrations` menolak pola raise ini pada migrasi 272+.
1. **Reproduksi / temukan akar dulu** — jangan tambal gejala. Baca kode di sekitar bug, bukan cuma
   baris error. Sinyal yang mirip pola dikenal bisa punya akar berbeda.
2. Fix di SEMUA jalur yang berbagi logika (cari duplikatnya via grep), bukan cuma jalur yang dilaporkan.
3. Verifikasi end-to-end (skill `verify` / jalankan flow-nya), bukan cuma "build lolos".
4. Data produksi salah akibat bug lama? Laporkan ke user, jangan koreksi diam-diam.

### F. Refactor

- App.jsx (~5.000 baris) masih punya banyak modal inline → pakai skill `extract-modal`.
- Refactor tidak boleh mengubah perilaku — diff harus bisa dibuktikan ekuivalen.
- Jangan refactor "sambil lewat" di PR fitur/bugfix. Satu PR satu niat.

---

## Anti-Pattern Checklist (grep list ini sebelum kirim kode)

| Jangan | Karena / Gunakan |
|---|---|
| `upsertCustomer()` | Dead code, conflict key salah → `insertCustomer()` / `updateCustomer()` |
| Menyusun URL foto R2 sendiri (r2.dev / endpoint S3 / `/api/foto?key=`) | Pakai `fotoUrl()` di `src/lib/fotoUrl.js` — SATU sumber kebenaran; `fotoSrc()` di App.jsx/portal/MatTrack/Project cuma pembungkusnya (dulu 5 salinan berbeda, gampang lupa satu). Ia yang memilih CDN (`VITE_R2_CDN_URL`) vs proxy, dan sengaja menahan `.pdf`/`.html` tetap di proxy. **KOREKSI 1 Sep 2026:** klaim lama "bucket non-publik, wajib proxy" itu SALAH — public access R2 aktif (`R2_PUBLIC_URL` dipakai kirim PDF ke Fonnte) dan route `foto` ada di `PUBLIC_ROUTES` (`api/[route].js:14`), jadi proxy BUKAN lapisan keamanan. Alasan asli proxy dipakai: r2.dev di-rate-limit Cloudflare. Pengaman foto = nama berkas hash yang tak bisa ditebak — jangan simpan berkas rahasia di bucket ini |
| `.catch()` pada query builder Supabase | Builder bukan Promise penuh → pakai `try/catch` + cek `error` |
| Menandai pembayaran gabungan sukses sebelum jurnal terkonfirmasi | Audit 21 Okt 2026: jalur lama mengirim `payment_id` yang dihapus 029, mengabaikan error, lalu optimistic PAID. RPC atomik 220 juga sempat gagal `23502` karena fixture membiarkan `payments.invoice_id` NULL; CHECK metode legacy menolak `transfer_bca`. Samakan NOT NULL/FK/CHECK fixture dengan produksi (migrasi 221), lalu uji transaksi lengkap, lost-response dan dua koneksi nyata. |
| Menganggap kelebihan transfer AC + instalasi sebagai potongan PPh atau pendapatan invoice instalasi | Jalur PPh hanya untuk transfer kurang dari sisa tagihan. Untuk bukti yang lebih besar, Owner/Admin meninjau bukti dan penjualan unit AC, lalu RPC migrasi 229 mengalokasikan tepat sisa invoice dan mencatat kelebihan sebagai belum dialokasikan. Jangan melunasi otomatis, menggunakan satu bukti dua kali, atau memasukkan seluruh nominal bukti ke ledger invoice instalasi. Lihat `docs/PAYMENT_COMBINED_TRANSFER.md`. |
| Menganggap header HTTP = pembacaan selesai, atau semua RPC POST = mutasi | Batasi unduhan body dan antrean RPC baca yang diizinkan eksplisit; mutation tetap tanpa replay. Uji 21 Okt 2026 menangkap body macet dianggap sehat dan 25 RPC baca lolos bersamaan. Metrik Supabase `{error}` harus gagal, flush single-flight dan cursor monoton agar buffer 100 tidak mematikan metrik diam-diam. |
| Menganggap Vite build + typecheck mencakup seluruh JSX | `tsconfig.json` hanya memeriksa file TS terpilih (`checkJs:false`). Error `durMin` di detail grid baru muncul saat jadwal diklik (20 Okt 2026). Aktifkan ESLint `no-undef` untuk view terkait dan uji cabang expand→Edit Form, termasuk malam lintas tanggal. |
| Menguji custom fetch Supabase tanpa SDK runtime sebenarnya | Uji 19 Okt 2026: bundle `postgrest-js/dist` retry GET 503/520 meski komentar source hanya menyebut 520; error jaringan yang dilempar juga di-retry. Uji lewat `createClient`, pertahankan status upstream, dan pastikan retry tidak melewati circuit. Error jeda lokal 429 dan jaringan/timeout 502/504 tidak memicu lapis retry itu; lihat `SUPABASE_READ_RESILIENCE.md`. |
| `.limit(N)` dengan N>1000, atau fetcher list BARU tanpa `.range()` loop | PostgREST **diam-diam cap 1000 baris/response** — `.limit(5000)` TIDAK berlaku & TIDAK error. Order DESC → yang terpotong justru baris LAMA; gejalanya "bulan/data lama tampil KOSONG", bukan error, jadi mudah lolos. SETIAP fetcher list baru WAJIB paginate loop `.range(from, from+FULL_FETCH_PAGE-1)` (pola `fetchAllOrders`/`fetchAllInvoices` di reads.js), jangan andalkan `.limit()`. Insiden 17 Agu 2026: `fetchReportWorkStats` pakai `.limit(5000)` → dari 1824 laporan cuma 1000 terbaru terambil → rekap dashboard April/Mei kosong |
| Pakai `ordersData`/`invoicesData` global (props dari App.jsx) untuk kalkulasi HISTORIS (statistik, riwayat customer) | `fetchOrders()`/`fetchInvoices()` di `reads.js` sengaja di-cap 500/300 baris TERBARU demi speed login — bukan seluruh data. Insiden nyata (04 Agu 2026): cutoff jatuh ~Jun/Jul 2026, Statistik bulan lebih lama & History customer lama tampil kosong/salah tanpa error apa pun. Butuh histori penuh (ReportsView, CustomersView detail) → pakai `fetchAllOrders()`/`fetchAllInvoices()` (paginated `.range()`, tanpa cap, di `reads.js`) sebagai live fetch terpisah, JANGAN andalkan array global begitu saja |
| Nambah state "extra"/"merged" tanpa cap (mis. `outstandingInvExtra`) tapi biarkan mutator (`setInvoicesData` dkk) cuma nyentuh state utama | Entity yang cuma hidup di state "extra" (di luar cap 500/300) → mutasi (approve/paid/edit/delete) jadi NO-OP diam-diam di state itu, UI keliatan "stuck"/gagal walau DB-nya sukses. Insiden nyata (05 Agu 2026): 3 invoice OVERDUE lama sukses ditandai PAID di DB tapi UI tetap nampilin OVERDUE. Fix: jadikan setter-nya wrapper yang broadcast updater yang SAMA ke semua state terkait (lihat `setInvoicesData` di App.jsx) |
| Menyimpulkan "data X tidak sampai ke komponen Y" hanya dari grep string di komponen Y | Banyak logic App.jsx sudah diekstrak ke `src/lib/*.js` (pola "Fase 2/3 ctx") — prefill/pemrosesan data bisa terjadi SEBELUM komponen render, di lib terpisah yang tidak kelihatan kalau cuma baca komponennya. Insiden nyata (05 Agu 2026): sempat menyimpulkan `maintenance_unit_ids` tidak pernah dibaca teknisi karena tidak ada di `MaintUnitPickerStep.jsx`/`LaporanTeknisiModal.jsx` — ternyata prefill-nya ADA, di `src/lib/openLaporanModal.js:46-73`. Sebelum klaim "X tidak terhubung", grep juga `src/lib/` untuk nama field/fungsi terkait |
| Panggil `createTeamSplitFn`/`createTeamSplit` untuk 1 tim saja | Fungsi ini hard-require minimal 2 tim (`if (valid.length < 2) return null` — `src/lib/createTeamSplit.js:9`), silent return null tanpa notif jelas kalau dipanggil dgn 1 tim. Untuk kasus "bisa 1 atau banyak tim", branch: `teamKeys.length >= 2` → `createTeamSplitFn`, else → `createOrderFn`/insert order tunggal (lihat pola di `UnitsTab.createOrder` & `ManifestTab.createOrdersFromManifest`) |
| Validasi foto by MIME/ekstensi | Android salah-label JPEG→mp4 → validasi content-based (canvas decode) |
| Toggle cron satu lapis | WA bocor saat OFF → AND-logic (lihat §B) |
| Menganggap cron `SUCCESS` / HTTP 200 = cleanup tuntas | Wajib periksa hasil `error/ok:false/errors>0`, jumlah terhapus, dan `has_more`; batch penuh dilanjutkan oleh cleanup-tick tanpa mengirim WA. Audit juga `cron.job` + fungsi live: 6 Okt 2026 menemukan pembersih `agent_logs` 30 hari menimpa aturan audit bisnis; migrasi 195 menyatukan semua jalur ke RPC retensi yang melindungi action bisnis |
| Menganggap backup sukses diunggah = dapat dipulihkan | Bucket R2 foto publik: backup sensitif wajib enkripsi. Drill harus membaca format nyata + unique key non-PK (FK `inventory.code`), tanpa menulis ke produksi. Retensi aplikasi melindungi salinan terakhir, tetapi lifecycle bucket dapat menghapusnya: nonaktifkan expiry `backup/` di bucket juga (Git saja tidak cukup; izin lifecycle S3 bisa 403 meski upload objek boleh). Retry pakai checkpoint (uji 216, 18 Okt 2026). |
| Menganggap snapshot 200 baris mewakili biaya ekspor produksi | Uji 18 Okt 2026: snapshot 29 MB membuat penggabungan/konversi JSONB timeout. Agregasikan JSON tekstual satu kali, jangan bangun ulang JSONB besar. Ukur data nyata dengan output ukuran/waktu saja, lalu uji API + baca ulang arsip; migrasi 217 menjaga snapshot satu statement dan hak service-only. |
| Menganggap suffix nomor Owner sama = tujuan alert sama | Bandingkan nomor kanonik penuh: profil Owner dan konfigurasi lama ditemukan berbeda meski akhir 8937 sama (18 Okt 2026). Jangan longgarkan pemeriksaan penerima. Tujuan khusus alert memilih ID Owner aktif; key setting DAN kontak/ID/status aktif Owner wajib dilindungi karena policy app_settings/user_profiles lama mengizinkan semua authenticated menulis. |
| Memakai `r.*` pada CTE yang dipakai ulang untuk count + pagination | RPC laporan 201 menulis file sementara sebelum LIMIT (statistik produksi 20 Okt 2026). Materialisasikan ID/status/waktu, pilih ID halaman, baru join detail JSON/foto; 219 menjaga 48 hasil role/filter identik pada 200 job, temp-write uji work_mem 64kB turun 46→0 blok. Waktu query internal cron yang panjang juga dapat menjadi dampak gangguan server; jangan otomatis menyebut cron pemicunya. |
| Menganggap OCR/R2 sukses = bukti tersedia di panel WA | Audit produksi 8 Okt 2026: upsert `on_conflict=media_job_id` ditolak `42P10` karena migrasi 188 hanya membuat unique index parsial; 96 media bukti dalam 7 hari terbaca dan tersimpan tetapi tidak memiliki suggestion tertaut. Verifikasi insert dengan skema nyata, propagasikan kegagalan retry (jangan `SUCCESS` dengan `suggestion:0`), dan uji URL relatif R2 `/api/foto` di preview WA. Pencocokan `limit=1` juga bukan alokasi multi-invoice. |
| Menganggap semua foto R2 muncul di “Lampirkan Bukti” | Audit 9 Okt 2026: modal hanya membaca `payment_suggestions`, bukan bucket R2. Filter `invoice_id IS NULL` menyembunyikan saran PENDING yang sudah punya kandidat invoice; antrean `STORED` tanpa suggestion juga tidak terlihat. Audit tiga lapis (`wa_payment_media_jobs`, `payment_suggestions`, objek R2) dan prioritaskan retry `RECEIVED` sebelum URL Fonnte kedaluwarsa. |
| Menganggap URL `/api/foto` pasti menampilkan objek yang baru diunggah | Prefix `wa-inbox/` sempat tidak tercantum dalam whitelist proxy `api/_handlers/foto.js`; akibatnya file ada di R2 dan suggestion punya URL, tetapi saat dibuka proxy membalas 400. Setiap prefix unggahan baru perlu tes baca proxy dan kebijakan retensinya. |
| Auto-tempel bukti invoice dari nomor atau nominal yang mirip | Scan bukti WA lama memilih media berdasarkan nomor, suffix nomor, atau nominal dan dapat memakai bukti yang sama untuk beberapa invoice PAID. Pemulihan otomatis hanya boleh memakai `payment_suggestions` berstatus `CONFIRMED` + `LINKED` dengan `invoice_id` persis sama; kasus lain tetap review admin. |
| Edit `jenis servis` order | SOP: hapus & buat ulang |
| Menganggap invoice terbuka atau AI timeout = media pembayaran | Fallback lama memasukkan foto AC dan ulasan ke Pending AI (audit 21 Okt 2026). Gate webhook DAN retry pada klasifikasi bukti berhasil, bukan nomor/caption saja; bukti buram tetap review nominal, media belum dikenal tetap di rincian retry. Staging sementara harus terpisah dari arsip bukti, dan lifecycle lokal belum aktif sebelum diterapkan di bucket. |
| Mempercayai folder `bukti_transfer` / counter cleanup sebagai jaminan isi dan retensi | Audit 21 Okt 2026: pemeriksaan isi menemukan lima nonpembayaran meski ada nominal. Hapus hanya ID/key terverifikasi, cek pemakaian bisnis dan simpan recovery terenkripsi. Cleanup bukti hanya PAID berdasarkan paid_at/created_at, bukan umur file; PENDING bisa tetap >90 hari. Counter purged juga menghitung DELETE 404, dan lifecycle lokal bukan bukti aturan bucket aktif. |
| Konflik jadwal ±1 jam flat | Pakai durasi aktual (`hasConflict`/`cekTeknisiAvailableDB`) |
| Nomor HP format bebas / nama WA dianggap identitas Customer | Pakai `normalizePhone()` sekali pada input (pertahankan sinyal `+` internasional). Customer global dimuat lazy dan di-cap 1.000; WA dari Dashboard perlu lookup paginated khusus nomor inbox, bukan menganggap array kosong = kontak baru. Dahulukan nama Customer, tampilkan nomor, pilih lokasi bila jamak; kegagalan lookup harus terlihat (insiden 5 Okt 2026) |
| Cron entry baru di vercel.json | Dispatcher `task=tick` (lihat §B) |
| PDF dari state lokal | State basi → refetch baris segar sebelum generate/kirim PDF |
| Delete user via Supabase client | Tidak ada RLS policy → `/api/manage-user` |
| Anggap daftar migrasi = skema DB lengkap | Ada kolom dibuat di luar migrasi (contoh: `invoices.approved_at`, terverifikasi 2026-07-19) → sebelum pakai kolom "yang katanya ada", cek `information_schema.columns` di Supabase. Samakan DDL fixture SQL dengan tipe/trigger produksi: audit 5 Okt 2026 menemukan `customers.id` teks, `orders.time/time_end` time, `wa_messages.id` bigint, dan tidak ada `invoice_payments.payment_id`; fixture yang salah dapat meloloskan migrasi rusak. Statistik servis dimiliki trigger `sync_customer_order_stats`, jangan tambah hitungan planning secara manual |
| Mock DB menerima tabel/kolom apa pun dan selalu memberi data siap pakai | ARA membaca tabel `harga_layanan` yang tidak ada, tetapi fixture lama tetap meloloskannya. Sumber nyata `price_list.price` perlu alias `harga` dan filter aktif/null. Mock harus memeriksa tabel, kolom, alias dan filter; lengkapi dengan SELECT read-only ke skema produksi sebelum deploy (17 Okt 2026). |
| Mematikan cron dianggap cukup untuk menghentikan auto-verifikasi | Masih ada timer 48 jam di browser (`App.jsx`), selain Edge Function Supabase. Hapus kedua jalur dan pasang pengaman DB, lalu uji finalisasi manual Owner/Admin tetap berjalan. Untuk pg_cron gunakan `cron.alter_job`, bukan UPDATE langsung ke tabel sistem yang dilindungi (18 Okt 2026). |
| Update status order hanya by `job_id` tanpa cross-check | `job_id` dari state form/invoice bisa stale/salah → status order lain ikut salah sasaran (lihat §D, insiden 03 Agu 2026) |
| Buat klien maintenance tanpa mengisi `customer_id` | `withMaintenanceLink()` menautkan order ke kontrak HANYA lewat `customers.id` (bukan HP/nama) → klien yatim = order & invoice-nya tak pernah masuk rekap kontrak, dan admin cenderung membuat customer duplikat. Audit 21 Agu 2026: 6 dari 16 klien ber-`customer_id` NULL → 3 order yatim + 1 customer ganda (CUST678/CUST784, migrasi 133-135). Saat onboarding klien, isi `customer_id` DAN `address` — alamat yang dipakai memilih site benar saat 1 nomor HP menunjuk banyak lokasi |
| Gabung/hapus baris `customers` tanpa cek referensi | Kolom `customer_id` tersebar di 4 tabel (`orders`, `ac_units`, `payment_logs`, `maintenance_clients`) — enumerasi dulu via `information_schema.columns WHERE column_name='customer_id'`, pindahkan semuanya, DELETE paling akhir (contoh: migrasi 135) |
| Filter `.in("status", [...])` / enum lain dengan nilai hasil TEBAKAN | `orders.status` dkk tidak punya CHECK constraint — nilai karangan tidak error, cuma mengembalikan 0 baris SELAMANYA. Insiden 25 Agu 2026: dropdown "Link ke Job" & kandidat job AI vision memakai `SCHEDULED/IN_PROGRESS/ON_SITE/WORKING/DONE` — kelimanya TIDAK PERNAH ADA (0 baris sepanjang riwayat), jadi fitur mati sejak lahir & terbaca sebagai "tidak ada data". Nilai nyata: `PENDING, CONFIRMED, REPORT_SUBMITTED, INVOICE_APPROVED, COMPLETED, PAID, CANCELLED`. Sebelum menulis whitelist: `SELECT status, count(*) FROM <tabel> GROUP BY 1` — dan lebih aman pakai blacklist (`.neq("status","CANCELLED")`) daripada whitelist |
| Menentukan KATEGORI dari nama (`classifyMaterial(nama)`) di jalur stok/uang | Nama tidak selalu menyebut jenisnya → salah kategori = lolos gerbang. Insiden 25 Agu 2026: baris hasil Link-ke-Job bernama `"A4"` (aslinya pipa) → `classifyMaterial("A4") === "lain"` → lolos `dropHarian` → nyaris dipotong DUA KALI (sekali lewat laporan, sekali lewat Konfirmasi Material). Selamat cuma karena "A4" kebetulan tak cocok nama inventory mana pun. Pakai `isHarianManagedItem()` (`materialRecon.js`) yang **mendahulukan `material_type` eksplisit**, tebakan nama hanya cadangan; dan saat menulis baris baru, isi nama yang menyebut jenisnya ("Pipa A4") |
| Atribusi entity pakai `array[0]` (mis. `order_id: row.job_ids[0]`) | Diam-diam benar saat isinya 1, diam-diam SALAH saat 0 atau >1 — tanpa error. Audit 25 Agu 2026: 16 dari 38 sesi material memotong stok dengan `job_ids` KOSONG → `order_id` NULL (42% potongan tanpa keterangan job), sisanya menempel ke 1 job padahal teknisi rata-rata 2,33 job/hari. Kalau relasinya jamak, minta pembagian eksplisit (lihat `src/lib/materialSplit.js`) dan tulis satu baris per relasi |
| Memakai `inventory.price` sebagai biaya/HPP | `price` = harga **JUAL** (fallback material ke invoice, `pricing.js:302`) dan nilainya **0 di SELURUH 27 item** (terverifikasi 28 Agu 2026) — itu sebabnya "Total Cost" laporan pipa/kabel/freon di MatTrack selalu Rp 0 tanpa error. Harga beli ada di kolom terpisah `inventory.purchase_price` (HPP, rata-rata bergerak — `src/lib/hpp.js`). Sebelum mengalikan kolom harga dengan qty, cek dulu `SELECT count(*) FILTER (WHERE <kolom> > 0)` — kolom yang isinya nol semua bikin fitur mati diam-diam |
| Menaruh kolom bernilai UANG di tabel tanpa memeriksa `pg_policies` tabel itu dulu | Beberapa tabel operasional cuma punya policy **blanket** `FOR ALL USING (auth.role() = 'authenticated')` tanpa pembedaan role — artinya Teknisi/Helper pun bisa UPDATE. Terbukti 28 Agu 2026: `inventory_all` membuat teknisi bisa `UPDATE inventory SET purchase_price=1` (1 baris terubah), padahal HPP itu dasar bonus margin. Cek `SELECT policyname, cmd, qual FROM pg_policies WHERE tablename='<t>'` SEBELUM menambah kolom uang. Kalau kolom lain di tabel itu harus tetap bisa ditulis role rendah (mis. `stock` dipotong saat teknisi submit laporan), kuncinya **trigger per-kolom** (`trg_guard_inventory_price`, migrasi 154), bukan mempersempit policy |
| Menghitung pemakaian material pakai `qty_actual ?? qty` | Koreksi timbang freon menulis **DUA** baris: baris asli di-set `qty_actual = -aktual` DAN dibuat baris `adjustment` berisi selisihnya (`MatTrackView.jsx:735`). Menjumlahkan `qty_actual ?? qty` = koreksi terhitung dua kali. Pemakaian bersih = **Σ `qty`** saja (konsisten dgn pergerakan stok) — lihat `netUsageByItem()` di `src/lib/hpp.js` |
| Memanggil AI provider tanpa mencatat ke `ai_usage` | Biaya jadi "gelap" — Monitoring cuma melihat sebagian. Catat satu kali per request aktual, termasuk retry dan respons berbayar yang gagal diparse; jangan hitung cached OCR sebagai request baru. Audit 21 Okt 2026 menemukan retry pembayaran tidak tercatat. Await write dengan timeout pendek sebelum serverless selesai; log gagal tidak boleh menggagalkan bukti. `usage_known:false` bukan berarti gratis. |
| Mengirim PDF melalui input gambar AI | Audit 21 Okt 2026: empat job PDF gagal `invalid_image_format`. Deteksi signature byte, lalu pakai OpenAI `file.file_data` / Claude `document`, bukan `image_url` / `image`. Jangan retry byte invalid yang sama atau menyamakan tes respons simulasi dengan akurasi foto/PDF nyata ≥90%. |
| Menyamakan seluruh error Auth dengan 401 atau memulai exchange token per widget | Insiden 21 Okt 2026: database CONNECT_TIMEOUT dipetakan menjadi 401, memicu refresh paralel. Bedakan 503 layanan dari penolakan sesi; single-flight + cooldown per akun, batasi body/timeout, hentikan hasil lama saat logout, dan jangan replay mutasi. Profil gagal bukan alasan menerbitkan token Helper. Lihat `AUTH_SERVICE_RESILIENCE.md`. |
| Menambah model AI tanpa entri di `AI_PRICING` (`api/_logger.js`) | Model tak dikenal jatuh ke `_default` ($1/$5) → biaya tercatat SALAH tanpa error. Terbukti 29 Agu 2026: `claude-opus-4-7` tertulis $15/$75 (aslinya $5/$25, 3× lebih tinggi) dan `opus-5`/`sonnet-5` tidak ada sama sekali. Tabel harga = SATU tempat di `_logger.js`; jangan duplikasi konstanta harga di modul lain (dulu `_ai-vision.js` punya salinan sendiri) |
| Mengandalkan prompt caching di Haiku 4.5 | Minimum prefix cache Haiku 4.5 = **4096 token**; prompt di bawah itu **gagal cache diam-diam** (`cache_creation_input_tokens: 0`, tanpa error). System prompt `_ai-vision.js` ~1.612 token → caching mustahil di sana. Verifikasi lewat `usage.cache_read_input_tokens`, jangan diasumsikan |
| Menyusun prompt statis padahal fiturnya di-toggle per grup/user | Blok aturan untuk intent yang OFF tetap terkirim dan dibayar, padahal hasilnya dibuang gate `ai_*_enabled` di `persistClassification()`. Audit 29 Agu 2026: 56% token input `wa-group-vision` adalah system prompt. `buildPrompt()` kini menyusun aturan + field HANYA dari intent aktif (−63% token utk grup 1-intent). Prompt yang bercabang harus ikut bercabang isinya, bukan cuma daftar intentnya |
| Menganggap mematikan satu toggle AI = panggilan berhenti | Gerbangnya `anyAiOn` (`_handlers/wa.js:1006`) = OR dari ketiga toggle — panggilan baru berhenti kalau **semua** intent grup itu OFF. Mematikan 1 dari 3 hanya mengubah hasil klasifikasi (jadi `unknown`), biaya tetap jalan. Sebelum menjanjikan penghematan, cek gerbang mana yang benar-benar memutus `fetch` |
| `parseAmt()` (api/_ai-vision.js) untuk qty | Fungsi itu membuang SEMUA non-digit karena dirancang untuk rupiah → `"4,8 kg"` jadi 48, `"1,0 PCS"` jadi 10. Qty material justru sering pecahan (freon 0,7 kg). Pakai `parseQty()` di file yang sama |
| Edit unit laporan hanya di SATU kolom (`units` atau `units_json`) | `service_reports` simpan unit di DUA kolom: `units` (jsonb, dibaca UI — `r.units` di LaporanDetailModal/LaporanTimView) & `units_json` (text, dibaca autolog `api/_handlers/portal.js:965`). Update satu saja → UI tampil unit basi ATAU autolog nge-log unit salah. Insiden nyata (14 Agu 2026): reconcile install Waskito cuma update `units_json`, UI tetap tampil 4 unit lama pasca-refresh. Update KEDUANYA dgn nilai identik |
| Tulis Ulang laporan memakai mutation key lama `report-submit:<id>` | RPC `submit_service_report_atomic` menganggap key lama sebagai replay dan mengembalikan sukses tanpa menyimpan koreksi. Pertahankan ID laporan untuk invariant satu laporan/job, tetapi beri key baru per aksi revisi (`:revision:<uuid>`); verifikasi `replayed=false` dan baca ulang `units`/`units_json` serta `materials_used`/`materials_json` (uji rollback migrasi 201, 10 Okt 2026). |

- Default prop array/object yang masuk dependensi hook harus stabil (konstanta modul atau memo). Audit UI 27 Desember 2026: `GajiTab` dari Finance memakai default `bonusCategories=[]`, membuat callback load berubah setiap render dan pembacaan bonus berulang; gunakan konstanta kosong stabil.

## Fase Akhir — Destilasi Pelajaran (loop self-learning)

Playbook ini hanya sepintar pelajaran terakhir yang masuk. Di AKHIR tugas, kalau sesi ini
mengungkap salah satu dari:

- **Asumsi yang ternyata salah** (milikmu atau milik dokumentasi/memory) — contoh nyata:
  kolom `invoices.approved_at` tidak pernah ada di migrasi mana pun, harus diverifikasi ke DB;
- **Gotcha baru** (perilaku library/API/DB yang menjebak);
- **Insiden / bug produksi** dan akar masalahnya;
- **Fakta CLAUDE.md/playbook yang basi** (ketahuan beda dengan kode nyata);

→ jalankan skill **`distill`** (atau lakukan manual): tulis pelajaran itu ke tempat yang tepat
SEBELUM mengakhiri sesi. Aturan:

1. **Hanya fakta terverifikasi** (ada bukti file:baris / query / reproduksi) — spekulasi dilarang masuk.
2. **Satu pelajaran = satu baris** kalau bisa. Tempatnya: baris baru di Anti-Pattern Checklist,
   kalimat di § playbook yang relevan, atau koreksi fakta di CLAUDE.md. JANGAN bikin file baru.
3. **Cek dulu apakah sudah tercakup** — update baris yang ada, jangan duplikasi.
4. **Anggaran ukuran: playbook maks ~250 baris, CLAUDE.md maks ~300 baris.** Kalau menambah
   membuat lewat batas → wajib memangkas/menggabung baris lama dulu. Playbook yang gemuk =
   dibaca sekilas = sama saja bodoh.
5. Perubahan playbook ikut di-commit bersama pekerjaan (biar ter-review), bukan diam-diam.

## Verifikasi & Selesai

1. `npm run build` harus lolos; unit test `src/lib/__tests__/` kalau menyentuh lib.
2. Perubahan non-trivial → skill `verify` (exercise flow nyata, bukan cuma typecheck).
3. Setelah commit: `git show --stat` untuk konfirmasi isi commit sesuai niat.
4. Setelah push ke prod: cek `curl -s <prod>/api/health | jq -r .version` dan **bandingkan
   dengan `git rev-parse --short HEAD`** — webhook deploy Vercel pernah terlewat. Menunggu
   endpoint membalas `200` TIDAK membuktikan apa-apa: deploy lama tetap melayani 200 selama
   build berjalan (kejadian 28 Agu 2026 — loop `until 200` berhenti seketika dan sempat
   melaporkan versi lama sebagai "sudah live"). Yang ditunggu = `version` berubah.
5. Commit hanya kalau diminta user. Pesan commit pola repo: `feat(scope): ...` / `fix(scope): ...`
   (bahasa Indonesia, lihat `git log`).

## Aturan Output (laporan ke user)

- Mulai dari HASIL ("apa yang berubah / ketemu apa"), bukan proses.
- Sebut file:baris untuk setiap klaim tentang kode. Tanpa bukti = jangan klaim.
- Kalau ada langkah manual tersisa (run migrasi di SQL Editor, set env, toggle Settings), tulis
  eksplisit sebagai daftar "Langkah manual" — jangan dikubur di paragraf.
- Kalau tidak yakin / asumsi → nyatakan eksplisit sebagai asumsi, jangan disajikan sebagai fakta.
- Bahasa: ikuti bahasa user (umumnya Indonesia).

### Kontrak khusus History job (8 Desember 2026)

Pertahankan akses riwayat customer dan maintenance sesuai [kontrak History](CUSTOMER_JOB_HISTORY_2026-12-08.md#kontrak-akses-history--8-desember-2026), termasuk teknisi/helper yang masih ditugaskan pada job dan riwayat lokasi sama yang dikerjakan tim lain. Perubahan role/RLS/auth/penugasan harus menjalankan tes History dan memverifikasi akses dengan peran nyata; jangan meluaskan akses umum atau mencampur lokasi demi meloloskan tes.
