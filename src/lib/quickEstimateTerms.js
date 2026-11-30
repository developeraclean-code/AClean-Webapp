// Teks awal estimasi. Semua preset tetap dapat diubah pada kotak catatan
// masing-masing mode sebelum dokumen diunduh.
export const QUICK_ESTIMATE_TERMS = Object.freeze([
  "Ketentuan & catatan bongkar pasang AClean",
  "- **Sifat estimasi & penawaran final:** Dokumen ini merupakan estimasi awal dan bukan penawaran final. Harga pasti ditetapkan setelah teknisi melakukan survei/pengecekan langsung di lokasi berdasarkan kondisi aktual, jarak pipa, jalur kabel, akses kerja, dan ketinggian pemasangan.",
  "- **Cakupan harga & Pekerjaan perapian:** Harga hanya mencakup jasa dan material instalasi sesuai kesepakatan; unit AC tidak termasuk. AClean **tidak melayani atau melakukan perapian tembok, plafon, plesteran, acian, pengecatan ulang, maupun perapian konstruksi/finishing dalam bentuk apa pun** setelah pekerjaan selesai. Untuk hasil perapian yang maksimal dan rapi, pengerjaan lanjutan tersebut sebaiknya diserahkan kepada tim sipil atau tukang khusus di bidangnya.",
  "- **Pemakaian material aktual:** Panjang pipa, kabel, dan material pendukung mengikuti kebutuhan aktual di lapangan. Acuan harga estimasi di penawaran ini disesuaikan / ditambah, atau ditiadakan apabila menggunakan instalasi *existing*. Penagihan akhir dihitung berdasarkan pemakaian aktual yang terpasang/digunakan.",
  "- **Kondisi unit & instalasi existing:** Pemakaian ulang pipa, kabel, braket, atau komponen *existing* milik pelanggan berada di luar jaminan kondisi awal. AClean tidak bertanggung jawab atas kebocoran, mampet, atau kerusakan yang berasal dari instalasi lama maupun kondisi bawaan unit AC sebelum atau saat proses bongkar pasang.",
  "- **Kesiapan lokasi & akses kerja:** Pelanggan wajib memastikan akses lokasi, izin lingkungan/pengelola gedung, serta titik pemasangan aman dan tersedia saat jadwal pengerjaan. Kendala akses, ketinggian di luar standar, atau penundaan sepihak di lokasi dapat memengaruhi jadwal maupun biaya tambahan.",
  "- **Garansi instalasi (30 hari):** AClean memberikan garansi jasa instalasi selama **30 hari** sejak tanggal pekerjaan selesai, terbatas pada kebocoran sambungan/pekerjaan instalasi yang dikerjakan oleh tim AClean. Garansi tidak berlaku apabila terjadi perubahan/pembongkaran oleh pihak lain, kerusakan unit AC, masalah kelistrikan/tegangan, kebocoran instalasi *existing*, atau kelalaian pemakaian.",
  "- **Pembatalan & batas tanggung jawab:** Pembatalan setelah teknisi berangkat/tiba di lokasi atau setelah material disiapkan dapat dikenakan biaya kunjungan/operasional. AClean tidak bertanggung jawab atas kerugian tidak langsung, gangguan operasional, atau kerusakan lanjutan akibat kondisi aset lama di luar ruang lingkup pekerjaan.",
]);

export const QUICK_ESTIMATE_TERM_TITLES = Object.freeze({
  new: "Ketentuan & catatan pasang AC baru AClean",
  move: "Ketentuan & catatan bongkar pasang AClean",
  mixed: "Ketentuan & catatan bongkar & pasang terpisah AClean",
  pipe: "Ketentuan & catatan ganti instalasi pipa AClean",
});

export function quickEstimateTermsFor(mode, workType) {
  const title = mode === "pipe" ? QUICK_ESTIMATE_TERM_TITLES.pipe
    : QUICK_ESTIMATE_TERM_TITLES[workType] || QUICK_ESTIMATE_TERM_TITLES.move;
  return [title, ...QUICK_ESTIMATE_TERMS.slice(1)];
}

export const QUICK_ESTIMATE_SPAREPART_TERMS = `SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN

1. Diagnosa & Sifat Treatment Pengerjaan
- Penggantian *sparepart* bersifat **treatment/upaya perbaikan** pada unit Indoor/Outdoor berdasarkan hasil diagnosa awal Tim AClean.
- Mengingat sistem pendingin saling terhubung, tidak tertutup kemungkinan ditemukan kerusakan komponen lain setelah komponen utama diganti/difungsikan kembali (*pre-existing damage* atau kerusakan tersembunyi).
- Apabila ditemukan komponen lain yang bermasalah, AClean akan mengajukan penawaran *sparepart* tambahan sesuai daftar harga yang berlaku tanpa ada kewajiban penggantian gratis.

2. **Ketentuan Pembayaran & Sifat Transaksi (Beli Putus)** Pembayaran yang kami terima dianggap sebagai persetujuan penuh atas kondisi berikut:
a. **Tanpa Retur (No Return):** *Sparepart* yang sudah dibeli/dipasang tidak dapat dikembalikan atau ditukar dengan uang (*non-refundable*).
b. **Ketentuan Garansi:** Untuk *sparepart* asli (Daikin, Panasonic, Gree, Sharp, Midea, dll.), **TIDAK ADA garansi sparepart** dalam bentuk apa pun (*beli putus* dari distributor). AClean hanya memberikan **Garansi Jasa Pemasangan selama 30 Hari** sejak tanggal penyerahan pekerjaan.
c. **Pembatalan Garansi Jasa:** Garansi Jasa 30 hari otomatis **GUGUR/BATAL** apabila terjadi intervensi/pembongkaran oleh pihak ketiga, kesalahan voltase/listrik rumah, faktor cuaca/bencana, kelebihan beban (*overload*), atau kerusakan pada komponen pendukung milik pelanggan yang tidak diganti oleh AClean.

3. Batasan Tanggung Jawab Kerusakan (*Limitation of Liability*)
- Pihak AClean **TIDAK BERTANGGUNG JAWAB** atas kerusakan pada *sparepart* baru yang dipicu oleh malfungsi komponen lama/pendukung lainnya di dalam sistem unit milik Pelanggan.
- Pihak AClean **TIDAK BERTANGGUNG JAWAB** atas kerugian turunan, kerugian operasional bisnis, penghentian aktivitas, maupun kerugian material/imaterial lain yang timbul akibat kegagalan fungsi unit setelah proses penyerahan.

4. Status Sparepart Bekas (Lama)
- *Sparepart* lama/bekas yang telah diganti akan diserahkan kembali kepada Pelanggan saat pekerjaan selesai. Apabila Pelanggan tidak meminta/menyimpan part bekas tersebut saat teknisi meninggalkan lokasi, maka part tersebut dianggap dihibahkan untuk dibuang/didaur ulang oleh AClean dan tidak dapat diminta kembali.`;

export const QUICK_ESTIMATE_OTHER_SERVICE_TERMS = `SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA

1. **Ruang Lingkup Pekerjaan:** Pekerjaan dilaksanakan sesuai deskripsi dan kesepakatan pada penawaran. Permintaan perubahan ruang lingkup atau pekerjaan tambahan di luar kesepakatan akan dikenakan biaya terpisah.
2. **Pembayaran:** Pembayaran dilakukan sesuai termin yang disepakati pada penawaran/invoice. Pekerjaan dimulai atau diserahkan setelah ketentuan pembayaran terpenuhi.
3. **Serah Terima & Komplain:** Pelanggan wajib memeriksa hasil pekerjaan saat serah terima. Klaim atau permintaan perbaikan atas hasil pekerjaan berlaku maksimal **3 hari kalender** setelah serah terima (kecuali diatur lain secara tertulis).
4. **Akses & Kesiapan Lokasi:** Pelanggan wajib menyediakan akses, izin, dan kondisi lokasi yang aman serta memadai agar pekerjaan dapat berjalan lancar. Keterlambatan akibat kendala akses atau kesiapan lokasi di luar kendali penyedia jasa dapat memengaruhi jadwal penyelesaian.
5. **Batasan Tanggung Jawab:** Penyedia jasa tidak bertanggung jawab atas kerugian tidak langsung, kerugian operasional, kehilangan data/keuntungan, maupun kerusakan akibat kelalaian penggunaan, kondisi aset lama milik pelanggan, atau pihak ketiga setelah pekerjaan selesai.
6. **Force Majeure:** Jadwal dan pelaksanaan pekerjaan dapat disesuaikan apabila terjadi keadaan di luar kendali wajar (bencana alam, gangguan jaringan/listrik luas, kebijakan pemerintah, atau kondisi darurat lainnya).`;

export const QUICK_ESTIMATE_CLEANING_TERMS = QUICK_ESTIMATE_OTHER_SERVICE_TERMS.replace(
  "SYARAT & KETENTUAN UMUM - KATEGORI JASA LAINNYA",
  "SYARAT & KETENTUAN SERVICE CLEANING AC PERUSAHAAN",
);

export function estimateTermLines(value) {
  return (Array.isArray(value) ? value : String(value || "").split(/\r?\n/))
    .map(line => String(line).trim()).filter(Boolean);
}

export function estimateTermParts(line) {
  const source = String(line || "").trim();
  const kind = /^SYARAT & KETENTUAN|^Ketentuan & catatan/i.test(source) ? "title"
    : /^\d+\./.test(source) ? "section"
      : /^[a-z]\./i.test(source) ? "subsection"
        : /^[-•]\s/.test(source) ? "bullet" : "paragraph";
  const text = kind === "bullet" ? source.replace(/^[-•]\s*/, "") : source;
  const spans = text.split(/(\*\*.+?\*\*|\*[^*]+\*)/g).filter(Boolean).map(part => ({
    text: (part.startsWith("**") && part.endsWith("**") ? part.slice(2, -2)
      : part.startsWith("*") && part.endsWith("*") ? part.slice(1, -1) : part).replace(/\*/g, ""),
    bold: part.startsWith("**") && part.endsWith("**"),
    italic: !part.startsWith("**") && part.startsWith("*") && part.endsWith("*"),
  })).filter(span => span.text);
  return { kind, spans };
}
