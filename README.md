# Pemesanan otomatis Shopee (pembeli)

Skrip Python yang membuka produk di Shopee lewat browser, menekan **Beli Sekarang**, mengatur jumlah, lalu berhenti di halaman checkout (uji coba) atau menekan **Buat Pesanan**. Pembayaran selalu kamu lakukan sendiri.

Shopee tidak menyediakan API untuk pembeli, jadi skrip ini mengendalikan browser dengan akun yang kamu login sendiri.

## Pasang

```bash
cd "/Users/masman/Documents/Default Project"
python3 -m pip install -r requirements.txt
python3 -m playwright install chromium
```

## Pakai

1. Isi `pesanan.json`:
   - `url_produk`: tautan produk dari Shopee.
   - `jumlah`: banyak barang.
   - `harga_maks`: batas harga, misalnya `150000`. Kalau harga di atas itu, pesanan dibatalkan. `null` berarti tidak diperiksa.
   - `waktu_mulai`: untuk flash sale, misalnya `"2026-12-18 20:00:00"` (waktu setempat komputer). `null` berarti langsung.
   - `konfirmasi_pesanan`: `false` berhenti di checkout (uji coba), `true` benar-benar membuat pesanan.
   - `maks_percobaan`: berapa kali mengulang kalau tombol beli tidak bisa diklik.

2. Login sekali (sesi login disimpan di folder `.shopee-profile`):

   ```bash
   python3 shopee_order.py --login
   ```

3. Uji coba dulu. Skrip berhenti di halaman checkout dan menyimpan screenshot di folder `screenshots`:

   ```bash
   python3 shopee_order.py
   ```

4. Kalau uji cobanya sudah benar, jalankan sungguhan:

   ```bash
   python3 shopee_order.py --pesan
   ```

Opsi lain: `--sekarang` mengabaikan `waktu_mulai`, `--url` dan `--jumlah` menimpa konfigurasi, `--headless` berjalan tanpa jendela browser.

## Memakai Chrome biasa

Secara bawaan skrip sekarang memakai Google Chrome yang terpasang di komputer (`"browser": "chrome"` di `pesanan.json`), karena Chrome lebih jarang dicurigai Shopee daripada browser bawaan Playwright. Chrome dibuka dengan folder profil tersendiri, jadi akun dan tab di Chrome biasamu tidak ikut terbuka. Untuk kembali ke browser bawaan Playwright, ubah nilainya menjadi `"playwright"`.

## Memakai lebih dari satu akun

Login selalu kamu lakukan sendiri di jendela browser, jadi masukkan akun mana pun yang kamu mau. Agar sesi tiap akun tidak bercampur, beri nama profil yang berbeda:

```bash
python3 shopee_order.py --login --profil akun-kedua
python3 shopee_order.py --profil akun-kedua
```

Sesi disimpan di folder `.shopee-profile-akun-kedua`. Nama profil juga bisa diisi di `pesanan.json` pada `"profil"`. Untuk berpindah akun, jalankan lagi `--login` dengan nama profil lain. Hapus folder profilnya kalau ingin logout.

## Yang perlu kamu tahu

- **Belum diuji sampai checkout.** Saat saya mencoba, Shopee memblokir browser otomatis ke halaman verifikasi (`/verify/traffic`) bahkan sebelum login, jadi langkah dari tombol **Beli Sekarang** ke checkout belum pernah saya lihat berjalan. Teks tombol dan susunan halaman Shopee juga sering berubah. Kalau skrip berhenti, buka screenshot di folder `screenshots` dan sesuaikan pola teks di bagian atas `shopee_order.py`.
- **Jangan pakai `--headless`.** Browser tanpa jendela tetap diblokir Shopee saat saya mencoba, dan captcha hanya bisa diselesaikan di jendela browser.
- **Jumlah barang hanya dicek lewat kotak angka.** Kalau tombol plus dan minus di panel Shopee tidak memakai kotak angka, gunakan `jumlah: 1`.
- **Captcha bisa muncul kapan saja,** terutama saat login baru atau flash sale.
- **Ongkir, alamat, dan voucher diambil dari pengaturan akunmu** di halaman checkout. Periksa di mode uji coba sebelum memesan sungguhan.
- **Melanggar ketentuan Shopee yang berpotensi memicu pembatasan akun.** Automasi pembelian tidak didukung Shopee, jadi gunakan dengan risiko sendiri.
- Pesanan yang dibuat belum dibayar. Bayar lewat aplikasi atau tab **Pesanan Saya**.
