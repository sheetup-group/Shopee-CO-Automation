# War Shopee: pesan varian otomatis pada jam tertentu

Skrip ini membuka Edge dengan profil khusus, memuat ulang halaman produk tepat pada jam yang ditentukan, memilih varian, mengatur jumlah, lalu membuat pesanan. Pembayaran tetap kamu lakukan sendiri.

## Yang perlu diketahui

- **Jalankan di mesin yang punya layar dan sesi login Shopee**, seperti Mac-mu. Shopee memblokir browser otomatis di mesin tanpa layar, seperti yang terjadi pada percobaan sebelumnya.
- **Belum teruji sampai Buat Pesanan dengan skrip ini.** Yang sudah diuji: skrip terhubung ke Edge, Shopee terbuka tanpa halaman verifikasi, dan alurnya sama dengan alur yang terbukti berhasil dua kali lewat `browse`. Latihan dengan `--uji` wajib dilakukan sebelum hari H.
- **Peluang 95% tidak bisa dijamin.** Hasilnya bergantung pada stok, pesaing, kecepatan Shopee, dan captcha yang mungkin muncul.
- **Captcha harus diselesaikan dengan tangan** di jendela Edge. Skrip tidak mengakalinya.

## Persiapan

```bash
cd "folder ini"
npm install
cp war_config.example.json war_config.json   # lalu isi nama penerima dan produknya
node war_shopee.mjs --login
```

`war_config.json` sengaja tidak diunggah ke GitHub, karena berisi nama penerima dan produk pribadimu.

Perintah `--login` membuka Edge dengan profil `.war-profile`. Login dengan akun Shopee-mu dan selesaikan verifikasi. Sesi ini tersimpan untuk pemakaian berikutnya.

## Latihan tanpa membuat pesanan

```bash
node war_shopee.mjs --uji
```

Skrip menunggu sampai jam `mulai` di konfigurasi, memuat ulang halaman, memilih varian, dan berhenti di halaman checkout. Isi keranjangnya dihapus otomatis setelahnya. Lihat screenshot di folder `screenshots` kalau ada yang gagal.

Periksa hasilnya, terutama: nama varian persis seperti di halaman, jumlah yang diterima Shopee, dan pengaturan pembayaran.

## Mencoba produk lain tanpa mengubah war_config.json

Tambahkan `--url`, `--varian`, dan `--jumlah` pada perintah `--uji`. Nilai ini hanya berlaku untuk jalanan itu dan tidak menulis ulang `war_config.json`. Isi `--varian` dengan label persis tombol varian di halaman, misalnya `HITAM TRANS` (huruf besar dan nama lengkapnya harus sama).

```bash
node war_shopee.mjs --uji --url "https://shopee.co.id/..." --varian "HITAM TRANS" --jumlah 1
```

Kalau tidak ada `--mulai`, skrip menunggu sampai jam di `war_config.json` (pukul 10.00). Tambahkan `--mulai "2026-12-18 03.15"` untuk menjalankannya sekarang.

## Hari H

1. Ubah `"aksi"` menjadi `"pesan"` di `war_config.json`.
2. Jalankan `node war_shopee.mjs --pesan` paling lambat pukul 09.50, atau lewat cron:

```cron
50 9 18 12 * cd "/folder ini" && /usr/local/bin/node war_shopee.mjs --pesan >> war.log 2>&1
```

3. Skrip menunggu sampai jam `mulai`, memuat ulang halaman, lalu membuat kedua pesanan berurutan.
4. Bayar kedua pesanannya lewat **Pesanan Saya** sebelum jatuh tempo.

## Konfigurasi (war_config.json)

| Kunci | Isi |
|---|---|
| `url` | Tautan produk yang dituju |
| `mulai` | `"2026-12-18 10:00"`, dibaca sebagai waktu Indonesia Barat |
| `penerima` | Nama penerima di alamat Shopee, dipakai untuk pemeriksaan sebelum pesanan dibuat |
| `pesan` | Daftar varian dan jumlah, sesuai urutan pemesanan |
| `aksi` | `"uji"` berhenti di checkout, `"pesan"` membuat pesanan sungguhan |
| `jalurEdge` | Opsional, kalau Edge tidak ada di lokasi standar |

## Kalau terjadi kegagalan

- **"Masih pra-jual, muat ulang halaman":** sebelum pukul 10.00 tombolnya bertuliskan "Dapat Dibeli Pada 18 Des 2026 10:00". Skrip memuat ulang halaman tiap beberapa detik sampai tombol "Beli Sekarang" muncul. Kalau ini berlanjut sampai pukul 10.01, periksa apakah jam Mac-mu tepat dan apakah produknya dijadwalkan ulang.
- **"Beli Sekarang tidak bisa diklik":** kemungkinan stok kosong, stok kurang, atau ada kotak promosi yang menutupi tombol. Skrip menunggu, menutup kotaknya dengan menekan Escape, lalu mengulang. Pesanan pertama diulang maksimal selama 2 menit.
- **"Jumlah tidak diterima":** Shopee membatasi jumlah beli per orang. Skrip memakai jumlah tertinggi yang diterima dan mencatat peringatannya.
- **Jumlah diatur lewat tombol + / −:** kotak jumlah Shopee bukan input angka biasa. Setelah varian dipilih, tombol Increase dipakai untuk menaikkan jumlah, jadi varian harus terpilih dulu sebelum jumlah bisa diatur.
- **Login habis:** jalankan `node war_shopee.mjs --login` lagi.
- **Halaman verifikasi:** selesaikan captchanya di jendela Edge, jangan menutup jendelanya.
- **"Halaman Tidak Tersedia" di `/verify/traffic/error`:** Shopee menganggap lalu lintas browser ini otomatis dan menolak permintaannya, biasanya tepat saat **Buat Pesanan**. Pesanan tidak dibuat. Jangan diulang berulang kali; hentikan dan pakai alur `browse` di Edge biasa.
- **"SeaBank tidak ditemukan di halaman checkout":** akun itu tidak punya pilihan Transfer Bank SeaBank di checkout. Pesanan tidak dibuat.

## Memakai akun Shopee lain

Skrip memakai folder profil `.war-profile` secara bawaan. Untuk akun lain, pakai folder profil terpisah supaya login akun pertama tidak tertimpa. Jangan pernah mengunggah folder `.war-profile*` ke GitHub.

```bash
# 1. Login akun kedua di jendela Edge profil baru (login manual sekali)
node war_shopee.mjs --login --profil .war-profile-2

# 2. Uji dulu sampai checkout (tidak membuat pesanan)
node war_shopee.mjs --uji --profil .war-profile-2 --penerima "Nama Penerima di Akun Itu"

# 3. Baru pesan
node war_shopee.mjs --pesan --profil .war-profile-2 --penerima "Nama Penerima di Akun Itu"
```

Yang wajib disiapkan di akun kedua:

1. **Alamat pengiriman** yang benar sudah tersimpan dan dijadikan alamat utama. Skrip memakai alamat utama akun itu, tidak memilih alamat.
2. **Nama penerima** alamat itu sama dengan isi `--penerima` (atau `penerima` di `war_config.json`). Kalau beda, skrip berhenti sebelum Buat Pesanan.
3. **Transfer Bank SeaBank** tersedia di checkout akun itu.
4. Login selesai dan tidak ada captcha tertunda sebelum menjalankan `--uji` atau `--pesan`.

Mengganti akun hanya memisahkan sesi login dan risiko pembatasan antar akun. IP, perangkat, dan cara skrip mengendalikan Edge tetap sama, jadi blokir `/verify/traffic/error` masih bisa muncul di akun kedua.
