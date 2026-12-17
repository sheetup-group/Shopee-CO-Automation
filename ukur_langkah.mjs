// Pengukur waktu per langkah pemesanan Shopee lewat browse.
// Berhenti di halaman checkout: TIDAK menekan "Buat Pesanan".
// Pemakaian (di Code Mode): return await ukur(tools.browse, { url Produk });

const URL_PRODUK = "https://shopee.co.id/PocketCable-Pouch-Kotak-Penyimpanan-Kabel-Charger-Serbaguna-Pouch-Mini-Keychain-Mini-Bag-Travel-Organizer-Mini-Multifungsional-i.1930727676.42134456498";
const BATAS_CARI_MS = 25000;
const BATAS_PINDAH_MS = 12000;

export async function ukur(b, { url = URL_PRODUK, tab: tabAwal = null } = {}) {
  const hasil = { langkah: [], catatan: [], pesananDibuat: false, tabDibukaSendiri: false };
  let terakhir = Date.now();

  const catat = (nama) => {
    const sekarang = Date.now();
    hasil.langkah.push({ langkah: nama, detik: +((sekarang - terakhir) / 1000).toFixed(2) });
    terakhir = sekarang;
  };
  const baca = async (tab, cari) => {
    const s = await b.snapshot({ tab, mode: "aria", find: cari, context: 0 });
    return typeof s === "string" ? s : JSON.stringify(s);
  };
  // Cari ref sebuah tombol sampai batas waktu yang wajar (berdasarkan jam, bukan jumlah percobaan).
  const cariRef = async (tab, cari, pola) => {
    const batas = Date.now() + BATAS_CARI_MS;
    while (Date.now() < batas) {
      const cocok = (await baca(tab, cari)).match(pola);
      if (cocok) return cocok[1];
    }
    return null;
  };
  const tungguUrl = (tab, bagian) =>
    b.wait_for({ tab, url: bagian, timeout: BATAS_PINDAH_MS }).then(() => true, () => false);
  const klik = async (tab, ref, nama) => {
    if (!ref) throw new Error(`Tombol untuk "${nama}" tidak ditemukan`);
    await b.click({ tab, ref, timeout: 15000 });
  };

  let tab = tabAwal;
  try {
    // 1. Halaman produk
    if (tab) {
      await b.navigate({ tab, url, waitUntil: "settle", timeout: 45000 });
    } else {
      tab = (await b.navigate({ url, group: "Shopee", waitUntil: "settle", timeout: 45000 })).tab;
      hasil.tabDibukaSendiri = true;
    }
    hasil.tab = tab;
    catat("1 muat halaman produk");

    // 2. Warna hitam
    const hitam = await cariRef(tab, "/PocketCable Black/i", /button "PocketCable Black"[^\n]*\[ref=(a\d+)\]/);
    catat("2 cari tombol warna");
    await klik(tab, hitam, "warna hitam");
    catat("3 klik warna hitam");

    // 3. Beli sekarang -> keranjang
    const beli = await cariRef(tab, "/beli sekarang/i", /button "beli sekarang"[^\n]*\[ref=(a\d+)\]/);
    catat("4 cari tombol Beli Sekarang");
    await klik(tab, beli, "Beli Sekarang");
    catat("5 klik Beli Sekarang");
    if (!(await tungguUrl(tab, "/cart"))) hasil.catatan.push("Halaman keranjang tidak terbuka dalam batas waktu");
    catat("6 buka halaman keranjang");

    // 4. Check out -> checkout
    const checkOut = await cariRef(tab, "/^\\s*- button \"checkout\"/i", /button "checkout"[^\n]*\[ref=(a\d+)\]/);
    catat("7 keranjang siap");
    hasil.keranjang = (await baca(tab, "/Total \\(\\d+ produk\\)/i")).match(/button "(Total \(\d+ produk\): Rp[\d.]+)"/)?.[1] || null;
    await klik(tab, checkOut, "Check Out");
    catat("8 klik Check Out");
    if (!(await tungguUrl(tab, "/checkout"))) {
      // Tombol sudah tampak tetapi klik pertama belum berfungsi: catat, lalu coba sekali lagi.
      catat("9a klik pertama belum pindah halaman");
      await klik(tab, checkOut, "Check Out (ulang)");
      catat("9b klik Check Out ulang");
      if (!(await tungguUrl(tab, "/checkout"))) hasil.catatan.push("Halaman checkout tidak terbuka dalam batas waktu");
    }
    catat("9 buka halaman checkout");

    // 5. Checkout siap (berhenti di sini)
    await cariRef(tab, "/Buat Pesanan/i", /button "Buat Pesanan"/);
    catat("10 checkout siap");

    const isi = await b.eval({
      tab,
      expression: "(() => { const t = document.body.innerText.split('\\n').map(x => x.trim()).filter(Boolean); return t.filter(x => /Variasi|Hemat Kargo|Reguler|Instant|^Rp[\\d.]+$/.test(x)).slice(0, 6).join(' | '); })()",
    });
    hasil.isiCheckout = isi && isi.value;
    catat("11 periksa isi checkout");
  } catch (e) {
    hasil.gagal = String(e).slice(0, 200);
  } finally {
    // Catatan waktu selalu ikut dikembalikan, berhasil maupun gagal.
    hasil.totalDetik = +hasil.langkah.reduce((jumlah, l) => jumlah + l.detik, 0).toFixed(2);
  }
  return hasil;
}
