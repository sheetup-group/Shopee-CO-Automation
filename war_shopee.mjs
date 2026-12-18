// War Shopee: pesan varian otomatis pada jam tertentu lewat Edge milikmu.
// Pembayaran selalu manual. Aksi "uji" berhenti sebelum Buat Pesanan.
//
// Pemakaian:
//   node war_shopee.mjs --login        login sekali di jendela Edge khusus
//   node war_shopee.mjs --uji          latihan sampai checkout, tanpa membuat pesanan
//   node war_shopee.mjs --pesan        benar-benar membuat pesanan pada jam mulai
//   node war_shopee.mjs --bersihkan    hapus produk latihan dari keranjang

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const DIR = path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const PORT = 9223;

const polaBeli = /beli sekarang|buy now/i;
const polaCheckout = /check\s?-?out|checkout/i;
const polaPesan = /buat pesanan|place order/i;

const jamWib = () => {
  const bagian = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date());
  const ambil = (tipe) => bagian.find(p => p.type === tipe)?.value || "00";
  return `${ambil("hour")}:${ambil("minute")}:${ambil("second")}`;
};
const catat = (pesan) => console.log(`[${jamWib()}] ${pesan}`);
const jeda = (ms) => new Promise(r => setTimeout(r, ms));
const sisaDetik = (target) => Math.round((target - Date.now()) / 1000);

// "2026-12-18 10:00" dibaca sebagai waktu Indonesia Barat.
function waktuWib(teks) {
  const [tanggal, jam = "00:00"] = String(teks).trim().split(" ");
  const [T, B, H] = tanggal.split("-").map(Number);
  const [J, M] = jam.split(":").map(Number);
  const bagian = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jakarta", timeZoneName: "shortOffset" })
    .formatToParts(new Date()).find(p => p.type === "timeZoneName").value;
  const selisih = Number(bagian.replace("GMT", "")) || 7;
  return Date.UTC(T, B - 1, H, J - selisih, M);
}

function jalurEdge(konfig) {
  if (konfig.jalurEdge) return konfig.jalurEdge;
  const kandidat = process.platform === "darwin"
    ? ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    : process.platform === "win32"
      ? ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"]
      : ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"];
  const ada = kandidat.find(p => existsSync(p));
  if (!ada) throw new Error("Microsoft Edge tidak ditemukan. Isi \"jalurEdge\" di konfigurasi.");
  return ada;
}

function bukaEdge(konfig) {
  const namaProfil = konfig.profil || ".war-profile";
  const profil = path.join(DIR, namaProfil);
  const anak = spawn(jalurEdge(konfig), [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profil}`,
    "--no-first-run",
    "--no-default-browser-check",
    `--window-size=${konfig.lebarJendela || 1500},${konfig.tinggiJendela || 900}`,
  ], { detached: true, stdio: "ignore" });
  anak.unref();
  catat(`Edge dibuka dengan profil khusus: ${namaProfil}`);
}

async function sambungkan() {
  for (let i = 0; i < 20; i++) {
    try { return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); }
    catch { await jeda(500); }
  }
  throw new Error("Tidak bisa tersambung ke Edge di port " + PORT);
}

async function login(page, domain) {
  catat("Login di jendela Edge yang terbuka. Selesaikan verifikasi kalau diminta.");
  await page.goto(`https://${domain}/account/signin`, { waitUntil: "domcontentloaded", timeout: 45000 });
  const batas = Date.now() + 600000;
  const belumLogin = async () => {
    if (/signin|login|verify/i.test(new URL(page.url()).pathname)) return true;
    const teks = await page.locator("body").innerText({ timeout: 5000 }).catch(() => "Log in dengan");
    return /log in dengan|\bLog In\b|Dengan nomor HP\/email/.test(teks);
  };
  while (Date.now() < batas) {
    if (!(await belumLogin())) break;
    await jeda(1000);
  }
  if (await belumLogin()) throw new Error("Login belum selesai setelah 10 menit.");
  catat("Login terdeteksi.");
}

const bacaTeks = async (page) => (await page.locator("body").innerText({ timeout: 15000 })).replace(/\u00a0/g, " ");

async function cariKlik(page, pola, nama, batasMs = 20000) {
  const batas = Date.now() + batasMs;
  while (Date.now() < batas) {
    const kandidat = [
      page.getByRole("button", { name: pola }),
      page.getByText(pola),
    ];
    for (const hasil of kandidat) {
      const jumlah = await hasil.count();
      for (let i = jumlah - 1; i >= 0; i--) {
        const el = hasil.nth(i);
        try {
          if (!(await el.isVisible())) continue;
          await el.click({ timeout: 3000 });
          return true;
        } catch { /* coba kandidat berikutnya */ }
      }
    }
    await jeda(250);
  }
  throw new Error(`Tombol "${nama}" tidak bisa diklik dalam ${Math.round(batasMs / 1000)} detik`);
}

// Klik varian sampai Shopee benar-benar menandainya terpilih. Klik kedua pada
// varian yang sudah terpilih akan membatalkannya, jadi status dicek dulu.
async function pilihVarian(page, varian, batasMs = 20000) {
  const tombol = page.locator(`button[aria-label="${varian}"]`).first();
  const terpilih = async () => /\bselection-box-selected\b/.test(await tombol.getAttribute("class", { timeout: 1000 }).catch(() => "") || "");
  const batas = Date.now() + batasMs;
  while (Date.now() < batas) {
    if (await terpilih()) return;
    await tombol.click({ timeout: 2000 }).catch(() => {});
    for (let i = 0; i < 6; i++) {
      if (await terpilih()) return;
      await jeda(200);
    }
  }
  throw new Error(`Varian "${varian}" tidak bisa dipilih dalam ${Math.round(batasMs / 1000)} detik (mungkin stok habis)`);
}

// Buat Pesanan diklik paling banyak sekali. Kesiapan tombol dicek dulu dengan
// klik percobaan (trial, tidak benar-benar mengklik). Begitu klik sungguhan
// dicoba, error apa pun ditandai sudahDiklik supaya pesanan tidak diulang.
async function klikBuatPesanan(page, status, batasMs = 20000) {
  const batas = Date.now() + batasMs;
  while (Date.now() < batas) {
    for (const hasil of [page.getByRole("button", { name: polaPesan }), page.getByText(polaPesan)]) {
      for (let i = (await hasil.count()) - 1; i >= 0; i--) {
        const el = hasil.nth(i);
        try {
          if (!(await el.isVisible())) continue;
          await el.click({ trial: true, timeout: 3000 });
        } catch { continue; }
        status.sudahDiklik = true;
        await el.click({ timeout: 10000 });
        return;
      }
    }
    await jeda(250);
  }
  throw new Error(`Tombol "Buat Pesanan" tidak bisa diklik dalam ${Math.round(batasMs / 1000)} detik`);
}

// Kotak jumlah Shopee punya tombol Increase/Decrease dan input angka (type text).
async function aturJumlah(page, jumlah) {
  const inc = page.locator("button[aria-label='Increase']").first();
  const dec = page.locator("button[aria-label='Decrease']").first();
  const baca = async () => {
    const nilai = await inc.evaluate((el) => {
      const kotak = el.parentElement;
      const input = kotak && kotak.querySelector("input");
      return input ? input.value : null;
    }, null, { timeout: 2000 }).catch(() => null);
    return nilai === null ? null : Number(nilai) || 0;
  };
  // Tunggu tombol Increase aktif (baru aktif setelah varian dipilih).
  for (let i = 0; i < 20; i++) {
    if (await inc.isVisible().catch(() => false) && !(await inc.isDisabled().catch(() => true))) break;
    await jeda(150);
  }
  if (!(await inc.isVisible().catch(() => false))) {
    catat(`Jumlah ${jumlah} tidak bisa diatur: kotak jumlah tidak ditemukan, tetap 1`);
    return 1;
  }
  let kini = await baca();
  if (kini === null) { catat(`Jumlah ${jumlah} tidak bisa dibaca, tetap 1`); return 1; }
  let macet = 0;
  const batasJumlah = Date.now() + 5000;
  while (kini < jumlah && Date.now() < batasJumlah && macet < 3) {
    if (await inc.isDisabled().catch(() => true)) break;
    await inc.click({ timeout: 1500 }).catch(() => {});
    await jeda(200);
    const baru = await baca();
    macet = baru === kini ? macet + 1 : 0;
    kini = baru === null ? kini : baru;
  }
  while (kini > jumlah && macet < 3) {
    if (await dec.isDisabled().catch(() => true)) break;
    await dec.click({ timeout: 1500 }).catch(() => {});
    await jeda(200);
    const baru = await baca();
    macet = baru === kini ? macet + 1 : 0;
    kini = baru === null ? kini : baru;
  }
  if (kini !== jumlah) catat(`Jumlah ${jumlah} tidak diterima, dipakai ${kini}`);
  return kini;
}

async function muatProduk(page, url, catatWaktu) {
  const mulai = Date.now();
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  catatWaktu("muat halaman produk", (Date.now() - mulai) / 1000);
  await jeda(1500);
}

async function pilihVarianDanJumlah(page, item) {
  await pilihVarian(page, item.varian);
  return await aturJumlah(page, item.jumlah);
}

async function satuPesanan(page, url, item, konfig, nama, status) {
  const catatan = [];
  const waktu = (namaLangkah, detik) => { catatan.push([namaLangkah, +detik.toFixed(2)]); catat(`${nama}: ${namaLangkah} ${detik.toFixed(2)}s`); };
  const mulai = Date.now();
  const d = (namaLangkah) => waktu(namaLangkah, (Date.now() - mulai) / 1000);

  await muatProduk(page, url, waktu); d("1 muat halaman produk");
  let jumlah = await pilihVarianDanJumlah(page, item); d(`2 pilih ${item.varian} + jumlah ${item.jumlah}`);
  // Shopee kadang me-render ulang halaman dan menghapus pilihan varian,
  // jadi varian dan jumlah dipasang lagi kalau ter-reset selama menunggu.
  // Sebelum jam buka, tombolnya bertuliskan "Dapat Dibeli Pada ...": halaman
  // dimuat ulang berkala sampai tombol "Beli Sekarang" muncul.
  const tombolVarian = page.locator(`button[aria-label="${item.varian}"]`).first();
  const batasBeli = Date.now() + 30000;
  let sudahMuatUlang = 0;
  for (;;) {
    const kelas = (await tombolVarian.getAttribute("class", { timeout: 1000 }).catch(() => "")) || "";
    if (!/\bselection-box-selected\b/.test(kelas)) {
      catat(`${nama}: pilihan varian ter-reset, memilih ulang`);
      jumlah = await pilihVarianDanJumlah(page, item).catch(() => jumlah);
    }
    try { await cariKlik(page, polaBeli, "Beli Sekarang", 1500); break; }
    catch {
      if (Date.now() >= batasBeli) throw new Error('Tombol "Beli Sekarang" tidak bisa diklik dalam 30 detik');
      await page.keyboard.press("Escape").catch(() => {});
      const praJual = await page.getByText(/dapat dibeli pada/i).count().catch(() => 0);
      if (praJual > 0) {
        sudahMuatUlang++;
        catat(`${nama}: masih pra-jual, muat ulang halaman (${sudahMuatUlang})`);
        await jeda(400);
        await muatProduk(page, url, () => {});
        jumlah = await pilihVarianDanJumlah(page, item).catch(() => jumlah);
      }
    }
  }
  d("3 klik Beli Sekarang");
  if (jumlah !== item.jumlah) catat(`PERINGATAN: jumlah menjadi ${jumlah}, bukan ${item.jumlah}`);
  await page.waitForURL(/cart/, { timeout: 20000 }); d("4 buka halaman keranjang");
  await page.waitForFunction(() => /Total \(\d+ produk\)/.test(document.body.innerText), null, { timeout: 25000 }); d("5 isi keranjang siap");
  await cariKlik(page, polaCheckout, "Check Out"); d("6 klik Check Out");
  await page.waitForURL(/checkout/, { timeout: 20000 }); d("7 buka halaman checkout");
  await page.waitForFunction((v) => new RegExp(v, "i").test(document.body.innerText), item.varian, { timeout: 25000 }); d("8 isi checkout siap");

  // pastikan pembayaran Transfer Bank + SeaBank terpilih
  const tBank = page.getByRole("radio", { name: /transfer bank/i }).first();
  const sea = page.getByRole("radio", { name: /seabank/i }).first();
  for (const radio of [tBank, sea]) {
    if (!(await radio.isChecked().catch(() => false))) { await radio.click({ timeout: 5000 }).catch(() => {}); }
  }
  d("9 pastikan Transfer Bank SeaBank");
  const teks = await bacaTeks(page);
  const penerima = konfig.penerima || "Ainun Toyyibah";
  if (!teks.includes(penerima)) {
    const namaTampil = (teks.match(/\n([A-Z][a-zA-Z. ]{2,40})\n(?:\+62|08)\d{6,}/) || [])[1] || "(tidak terbaca)";
    const pesan = `Nama penerima di checkout adalah "${namaTampil}", bukan "${penerima}".`;
    if (konfig.aksi === "pesan") throw new Error(pesan + " Pesanan tidak dibuat.");
    catat(`${nama}: PERINGATAN ${pesan} Aman karena mode uji.`);
  }
  if (!/seabank/i.test(teks)) {
    const pesan = "SeaBank tidak ditemukan di halaman checkout.";
    if (konfig.aksi === "pesan") throw new Error(pesan + " Pesanan tidak dibuat. Cek metode pembayaran akun ini.");
    catat(`${nama}: PERINGATAN ${pesan} Aman karena mode uji.`);
  }
  if (!new RegExp(item.varian, "i").test(teks)) throw new Error("Varian tidak sesuai di checkout.");
  const total = (teks.match(/Total Pembayaran\s*\n\s*(Rp[\d.]+)/) || [])[1] || "(tidak terbaca)";
  d("10 periksa pengaturan");

  if (konfig.aksi !== "pesan") {
    catat(`${nama}: MODE ${konfig.aksi.toUpperCase()}, berhenti sebelum Buat Pesanan. Total ${total}`);
    return { dibuat: false, total, catatan };
  }

  await klikBuatPesanan(page, status); d("11 klik Buat Pesanan");
  await page.waitForURL(/pay\.shopee\.co\.id/, { timeout: 30000 }).catch(() => {}); d("12 halaman pembayaran terbuka");
  await page.waitForFunction(() => /\d{4} \d{4} \d{4}/.test(document.body.innerText.replace(/\u00a0/g, " ")), null, { timeout: 30000 }).catch(() => {}); d("13 nomor rekening siap");
  const teksBayar = (await bacaTeks(page)).split("\n").map(x => x.trim());
  const iTotal = teksBayar.indexOf("Total Pembayaran");
  const nomor = (teksBayar.find(x => /^\d{4}( \d{4}){3,}/.test(x)) || "").trim();
  const jatuhTempo = (teksBayar.find(x => /^Jatuh tempo/.test(x)) || "").trim();
  if (!nomor) throw new Error("Nomor rekening tidak terbaca. Cek halaman pembayaran secara manual.");
  return { dibuat: true, total, nomor, bank: "SeaBank", jatuhTempo, catatan };
}

async function bersihkanKeranjang(page, item) {
  await page.goto("https://shopee.co.id/cart", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await page.waitForFunction(() => /Keranjang belanja Anda kosong|Variasi:/i.test(document.body.innerText), null, { timeout: 20000 }).catch(() => {});
  const teks = await bacaTeks(page);
  if (/Keranjang belanja Anda kosong/i.test(teks)) return "keranjang sudah kosong";
  if (!new RegExp(item.varian, "i").test(teks)) return "dilewati: keranjang bukan berisi varian yang diuji";
  const masihAda = async () => {
    const t = await bacaTeks(page);
    return !/Keranjang belanja Anda kosong/i.test(t) && new RegExp(item.varian, "i").test(t);
  };
  const tungguHilang = async () => {
    for (let i = 0; i < 16; i++) {
      if (!(await masihAda())) return true;
      await jeda(500);
    }
    return false;
  };
  const tombolHapus = page.locator("button").filter({ hasText: /^hapus$/i });
  const n = await tombolHapus.count();
  for (let i = 0; i < n; i++) {
    const el = tombolHapus.nth(i);
    if (!(await el.isVisible().catch(() => false))) continue;
    await el.click({ timeout: 5000 }).catch(() => {});
    await jeda(700);
    if (!(await masihAda())) return "keranjang dikosongkan";
    // kalau Shopee menampilkan kotak konfirmasi "Yakin ingin menghapus ...?"
    const iya = page.locator("button").filter({ hasText: /^iya$/i }).first();
    if (await iya.isVisible().catch(() => false)) {
      await iya.click({ timeout: 5000 }).catch(() => {});
      if (await tungguHilang()) return "keranjang dikosongkan";
    }
  }
  return "keranjang TIDAK berhasil dikosongkan, hapus manual di jendela Edge";
}

async function jalankan(konfig) {
  mkdirSync(path.join(DIR, "screenshots"), { recursive: true });
  bukaEdge(konfig);
  const browser = await sambungkan();
  const konteks = browser.contexts()[0] || await browser.newContext({ locale: "id-ID", timezoneId: "Asia/Jakarta" });
  const page = konteks.pages()[0] || await konteks.newPage();
  page.setDefaultTimeout(25000);

  if (konfig.aksi === "login") { await login(page, konfig.domain || "shopee.co.id"); await jeda(3000); return; }

  const target = waktuWib(konfig.mulai);
  const sisa = sisaDetik(target);
  if (sisa > 0) {
    catat(`Menunggu pukul ${konfig.mulai} WIB (${Math.round(sisa / 60)} menit lagi)`);
    if (sisa > 75) {
      await muatProduk(page, konfig.url, () => {});
      while (sisaDetik(target) > 72) await jeda(2000);
    }
    while (Date.now() < target) await jeda(50);
  }
  catat("MULAI. Memuat ulang halaman produk.");

  const hasil = [];
  // Mode "siap": sampai checkout pesanan pertama saja, lalu Buat Pesanan ditekan manusia.
  const daftar = konfig.aksi === "siap" ? konfig.pesan.slice(0, 1) : konfig.pesan;
  for (const [i, item] of daftar.entries()) {
    const nama = `Pesanan ${i + 1} (${item.varian})`;
    const status = { sudahDiklik: false };
    const peringatanKlik = () => catat(`${nama}: Buat Pesanan SUDAH DIKLIK tapi hasilnya tidak terbaca. TIDAK diulang. Cek Pesanan Saya secara manual.`);
    try {
      if (i > 0) await jeda(1500);
      const r = await satuPesanan(page, konfig.url, item, konfig, nama, status);
      hasil.push({ nama, ...r });
      if (r.dibuat) catat(`${nama} BERHASIL. Total ${r.total}, ${r.bank} ${r.nomor}, ${r.jatuhTempo}`);
      else catat(`${nama} berhenti di checkout (mode uji), total ${r.total}`);
    } catch (e) {
      catat(`${nama} GAGAL: ${String(e).slice(0, 200)}`);
      await page.screenshot({ path: path.join(DIR, "screenshots", `gagal-${i + 1}-${Date.now()}.png`) }).catch(() => {});
      if (status.sudahDiklik) peringatanKlik();
      else if (i === 0 && konfig.aksi === "pesan") {
        catat("Mengulang sekali untuk pesanan pertama selama 2 menit.");
        const batasUlang = Date.now() + 120000;
        while (Date.now() < batasUlang) {
          try { const r = await satuPesanan(page, konfig.url, item, konfig, nama + " (ulang)", status); hasil.push({ nama: nama + " (ulang)", ...r }); if (r.dibuat) { catat(`${nama} BERHASIL pada percobaan ulang`); break; } }
          catch {
            if (status.sudahDiklik) {
              peringatanKlik();
              await page.screenshot({ path: path.join(DIR, "screenshots", `gagal-${i + 1}-${Date.now()}.png`) }).catch(() => {});
              break;
            }
            await jeda(3000);
          }
        }
      }
    }
  }
  catat("=== RINGKASAN ===");
  for (const h of hasil) console.log(JSON.stringify(h, null, 2));
  if (konfig.aksi === "pesan") {
    catat("Semua pesanan belum dibayar. Bayar lewat aplikasi atau Pesanan Saya.");
    catat("Jendela Edge dibiarkan terbuka. Biarkan sampai kamu selesai memeriksanya.");
  } else {
    if (konfig.aksi === "siap") catat("Berhenti di checkout. Periksa pesanannya, lalu tekan Buat Pesanan sendiri kalau sudah yakin.");
    else catat(await bersihkanKeranjang(page, konfig.pesan[0]).catch(e => "bersih-bersih gagal: " + String(e).slice(0, 120)));
  }
}

const argumen = process.argv.slice(2);
function ambilOpsi(nama) {
  const i = argumen.indexOf(nama);
  if (i === -1) return undefined;
  const nilai = argumen[i + 1];
  argumen.splice(i, 2);
  return nilai;
}
const opsiMulai = ambilOpsi("--mulai");
const opsiUrl = ambilOpsi("--url");
const opsiVarian = ambilOpsi("--varian");
const opsiJumlah = ambilOpsi("--jumlah");
const opsiProfil = ambilOpsi("--profil");
const opsiPenerima = ambilOpsi("--penerima");
const berkasKonfig = path.join(DIR, "war_config.json");
if (!existsSync(berkasKonfig)) throw new Error("war_config.json tidak ditemukan di folder yang sama dengan skrip.");
const konfig = JSON.parse(readFileSync(berkasKonfig, "utf8"));
if (typeof opsiMulai !== "undefined") { konfig.mulai = opsiMulai; catat(`Jam mulai ditimpa lewat --mulai: ${konfig.mulai}`); }
if (typeof opsiUrl !== "undefined") { konfig.url = opsiUrl; catat(`URL ditimpa lewat --url: ${konfig.url}`); }
if (typeof opsiProfil !== "undefined") { konfig.profil = opsiProfil; catat(`Profil browser ditimpa lewat --profil: ${konfig.profil}`); }
if (typeof opsiPenerima !== "undefined") { konfig.penerima = opsiPenerima; catat(`Nama penerima ditimpa lewat --penerima: ${konfig.penerima}`); }
if (typeof opsiVarian !== "undefined") {
  const jumlah = Number(opsiJumlah) > 0 ? Number(opsiJumlah) : 1;
  konfig.pesan = [{ varian: opsiVarian, jumlah }];
  catat(`Pesanan ditimpa lewat --varian: ${opsiVarian} x ${jumlah}`);
} else if (typeof opsiJumlah !== "undefined") {
  for (const item of konfig.pesan) item.jumlah = Number(opsiJumlah);
  catat(`Jumlah ditimpa lewat --jumlah: ${opsiJumlah}`);
}
if (argumen.includes("--pesan")) konfig.aksi = "pesan";
if (argumen.includes("--uji")) konfig.aksi = "uji";
if (argumen.includes("--login")) konfig.aksi = "login";
if (argumen.includes("--siap")) konfig.aksi = "siap";
konfig.aksi = konfig.aksi || "uji";

jalankan(konfig).then(() => process.exit(0)).catch(e => { console.error("BERHENTI:", String(e).slice(0, 400)); process.exit(1); });
