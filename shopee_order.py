#!/usr/bin/env python3
"""Pemesanan otomatis di Shopee (sisi pembeli) dengan browser Playwright.

Alur: buka halaman produk -> klik "Beli Sekarang" -> atur jumlah ->
klik "Beli Sekarang" di panel -> halaman checkout -> (opsional) "Buat Pesanan".
Pembayaran selalu dilakukan sendiri; skrip ini tidak pernah membayar.
"""

import argparse
import json
import random
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from playwright.sync_api import sync_playwright
from playwright.sync_api import TimeoutError as PWTimeout

BASE_DIR = Path(__file__).resolve().parent
PROFILE_DIR = BASE_DIR / ".shopee-profile"
SHOT_DIR = BASE_DIR / "screenshots"

POLA_BELI = re.compile(r"(beli sekarang|buy now)", re.I)
POLA_CHECKOUT = re.compile(r"(check\s?-?out|checkout)", re.I)
POLA_PESAN = re.compile(r"(buat pesanan|place order)", re.I)
POLA_HARGA = re.compile(r"^\s*Rp\s*([\d.]+)\s*$")
POLA_BAYAR = re.compile(r"(menunggu pembayaran|waiting for payment|lakukan pembayaran)", re.I)
POLA_BAHASA = re.compile(r"^\s*bahasa indonesia\s*$", re.I)


def log(pesan: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {pesan}", flush=True)


def jeda(bawah: float = 0.4, atas: float = 1.2) -> None:
    time.sleep(random.uniform(bawah, atas))


def screenshot(page, nama: str) -> Path:
    SHOT_DIR.mkdir(exist_ok=True)
    path = SHOT_DIR / f"{nama}-{datetime.now():%Y%m%d-%H%M%S}.png"
    try:
        page.screenshot(path=str(path), full_page=True)
    except Exception as exc:  # screenshot gagal tidak boleh menghentikan proses
        log(f"Tidak bisa menyimpan screenshot ({exc})")
    return path


def klik_teks(page, pola, deskripsi: str, timeout_ms: int = 20000) -> bool:
    """Klik elemen yang teksnya cocok. Mengembalikan True jika berhasil.

    Bila lebih dari satu yang cocok, yang paling akhir di halaman dipilih,
    karena panel "Beli Sekarang" biasanya berada di atas tombol halaman produk.
    """
    batas = time.time() + timeout_ms / 1000
    while time.time() < batas:
        pencarian = [page.get_by_role("button", name=pola), page.get_by_text(pola)]
        for hasil in pencarian:
            try:
                jumlah = hasil.count()
            except Exception:
                continue
            for i in range(jumlah - 1, -1, -1):
                el = hasil.nth(i)
                try:
                    if not el.is_visible():
                        continue
                    el.click(timeout=2500)
                    log(f"Klik {deskripsi}: berhasil")
                    return True
                except PWTimeout:
                    continue
                except Exception:
                    continue
        time.sleep(0.25)
    log(f"Klik {deskripsi}: tidak ditemukan setelah {timeout_ms // 1000}s")
    return False


def pilih_bahasa(page) -> None:
    """Kunjungan pertama menampilkan dialog "Pilih bahasa Anda"."""
    try:
        el = page.get_by_text(POLA_BAHASA).first
        if el.is_visible():
            el.click(timeout=2000)
            log('Memilih bahasa "Bahasa Indonesia"')
            jeda()
    except Exception:
        pass


def baca_harga(page) -> Optional[int]:
    """Harga utama produk: angka Rp pada elemen yang isinya hanya harga."""
    hasil = []
    for sel in ("[class*='price']", "[class*='Price']"):
        try:
            lokator = page.locator(sel)
            for i in range(min(lokator.count(), 60)):
                el = lokator.nth(i)
                try:
                    if not el.is_visible():
                        continue
                    cocok = POLA_HARGA.match(el.inner_text() or "")
                    if cocok:
                        hasil.append(int(cocok.group(1).replace(".", "")))
                except Exception:
                    continue
        except Exception:
            continue
    # harga normal coret selalu lebih tinggi dari harga yang berlaku
    return min(hasil) if hasil else None


def atur_jumlah(page, jumlah: int) -> bool:
    if jumlah == 1:
        return True
    kandidat = [page.get_by_role("spinbutton"), page.locator("input[type='number']")]
    for lokator in kandidat:
        try:
            n = lokator.count()
        except Exception:
            continue
        for i in range(n):
            el = lokator.nth(i)
            try:
                if not el.is_visible() or not el.is_editable():
                    continue
                el.fill(str(jumlah), timeout=2500)
                el.press("Enter", timeout=2500)
                jeda()
                if el.input_value().strip() == str(jumlah):
                    log(f"Jumlah diatur ke {jumlah}")
                    return True
            except Exception:
                continue
    return False


def tunggu_sampai(target: datetime) -> None:
    sisa = (target - datetime.now()).total_seconds()
    log(f"Menunggu sampai {target:%Y-%m-%d %H:%M:%S} (dalam {sisa / 60:.1f} menit)")
    # muat halaman produk lebih awal supaya browser siap saat waktu mulai
    while (target - datetime.now()).total_seconds() > 75:
        time.sleep(2)
    while (target - datetime.now()).total_seconds() > 0:
        time.sleep(0.05)


def periksa_blokir(page) -> None:
    if "/verify/" in page.url:
        raise RuntimeError(
            "Shopee mengarahkan ke halaman verifikasi anti-bot. Jalankan `python3 shopee_order.py --login`, "
            "selesaikan verifikasi di jendela browser, lalu ulangi tanpa --headless."
        )


def buka_produk(page, url: str, percobaan: int) -> None:
    log(f"Membuka halaman produk (percobaan {percobaan})")
    page.goto(url, wait_until="domcontentloaded", timeout=45000)
    jeda(1.5, 2.5)
    pilih_bahasa(page)
    periksa_blokir(page)


def login(page, domain: str, timeout_detik: int = 300, cek_blokir: bool = True) -> None:
    log("Membuka halaman login Shopee di browser. Login seperti biasa (OTP, QR, atau Google).")
    page.goto(f"https://{domain}/account/signin", wait_until="domcontentloaded", timeout=45000)
    pilih_bahasa(page)
    batas = time.time() + timeout_detik
    while time.time() < batas:
        if "signin" not in page.url:
            break
        time.sleep(1)
    else:
        if cek_blokir:
            raise RuntimeError(f"Login belum selesai setelah {timeout_detik // 60} menit.")
        log("Login belum terdeteksi. Sesi tetap disimpan kalau kamu sudah login.")
        return
    jeda(2, 3)
    if cek_blokir:
        periksa_blokir(page)
    log(f"Login terdeteksi (halaman sekarang: {page.url})")


def periksa_login_di_checkout(page) -> None:
    if "signin" in page.url:
        raise RuntimeError("Sesi login habis. Jalankan lagi dengan: python3 shopee_order.py --login")


def jalankan(cfg: dict, args) -> int:
    domain = cfg.get("domain", "shopee.co.id")
    url = args.url or cfg["url_produk"]
    jumlah = args.jumlah or int(cfg.get("jumlah", 1))
    harga_maks = cfg.get("harga_maks")
    konfirmasi = args.pesan or bool(cfg.get("konfirmasi_pesanan", False))
    maks_percobaan = int(cfg.get("maks_percobaan", 3))
    pakai_chrome = args.chrome or cfg.get("browser") == "chrome"
    log("Browser: Google Chrome" if pakai_chrome else "Browser: Chromium bawaan Playwright")

    if not konfirmasi:
        log("MODE UJI COBA: berhenti di halaman checkout, TIDAK membuat pesanan.")
        log("Untuk benar-benar memesan, set \"konfirmasi_pesanan\": true atau tambahkan --pesan.")
    else:
        log("MODE PESAN: skrip akan menekan \"Buat Pesanan\" (pembayaran tetap manual).")

    with sync_playwright() as p:
        konteks = p.chromium.launch_persistent_context(
            str(PROFILE_DIR),
            channel="chrome" if pakai_chrome else None,
            headless=args.headless,
            locale="id-ID",
            timezone_id="Asia/Jakarta",
            viewport={"width": 1366, "height": 850},
            args=["--disable-blink-features=AutomationControlled"],
        )
        page = konteks.pages[0] if konteks.pages else konteks.new_page()

        try:
            if args.login:
                if args.login_saja:
                    login(page, domain, timeout_detik=600, cek_blokir=False)
                    log("Login selesai. Browser akan ditutup sebentar lagi.")
                    return 0
                login(page, domain)
                input("Tekan Enter untuk melanjutkan pemesanan (Ctrl+C untuk batal)... ")

            target = None
            if cfg.get("waktu_mulai") and not args.sekarang:
                target = datetime.fromisoformat(cfg["waktu_mulai"])
                buka_produk(page, url, 0)
                tunggu_sampai(target)

            for percobaan in range(1, maks_percobaan + 1):
                if target is None or percobaan > 1:
                    buka_produk(page, url, percobaan)
                else:
                    page.reload(wait_until="domcontentloaded", timeout=30000)
                    log("Waktu mulai tercapai, halaman dimuat ulang")
                    pilih_bahasa(page)
                    periksa_blokir(page)

                if harga_maks:
                    harga = baca_harga(page)
                    if harga is None:
                        raise RuntimeError("Harga produk tidak terbaca, jadi batas harga tidak bisa diperiksa.")
                    log(f"Harga produk: Rp{harga:,}")
                    if harga > int(harga_maks):
                        raise RuntimeError(f"Harga melebihi batas Rp{int(harga_maks):,}. Dibatalkan.")

                if not klik_teks(page, POLA_BELI, "\"Beli Sekarang\"", timeout_ms=15000):
                    log("Tombol beli tidak bisa diklik (stok habis atau halaman berubah).")
                    continue

                jeda()
                if not atur_jumlah(page, jumlah):
                    screenshot(page, "jumlah-gagal")
                    raise RuntimeError(f"Jumlah {jumlah} tidak bisa diatur (mungkin stok kurang). Dibatalkan.")

                if not klik_teks(page, POLA_BELI, "\"Beli Sekarang\" di panel", timeout_ms=15000):
                    continue

                # tunggu pindah ke checkout atau keranjang
                batas = time.time() + 25
                while time.time() < batas and "checkout" not in page.url and "/cart" not in page.url:
                    periksa_login_di_checkout(page)
                    time.sleep(0.5)
                periksa_login_di_checkout(page)

                if "/cart" in page.url and "checkout" not in page.url:
                    log("Diarahkan ke keranjang, melanjutkan ke checkout")
                    if not klik_teks(page, POLA_CHECKOUT, "\"Check Out\"", timeout_ms=15000):
                        continue
                    batas = time.time() + 25
                    while time.time() < batas and "checkout" not in page.url:
                        time.sleep(0.5)

                if "checkout" not in page.url:
                    log("Tidak sampai ke halaman checkout, mencoba lagi.")
                    continue

                log("Sudah di halaman checkout")
                jeda(1.5, 2.5)
                if not klik_teks(page, POLA_PESAN, "\"Buat Pesanan\" (hanya dicek)", timeout_ms=15000):
                    continue

                if not konfirmasi:
                    path = screenshot(page, "checkout-uji-coba")
                    log(f"Uji coba selesai. Screenshot: {path}")
                    log("Pesan dibatalkan dengan sengaja (mode uji coba).")
                    return 0

                if not klik_teks(page, POLA_PESAN, "\"Buat Pesanan\""):
                    screenshot(page, "pesan-gagal")
                    raise RuntimeError("Tombol \"Buat Pesanan\" tidak bisa diklik.")

                batas = time.time() + 20
                while time.time() < batas:
                    if POLA_BAYAR.search(page.inner_text("body") or ""):
                        break
                    time.sleep(0.5)
                path = screenshot(page, "setelah-pesan")
                log(f"Selesai. Halaman sekarang: {page.url}")
                log(f"Screenshot: {path}")
                log("Periksa tab \"Pesanan Saya\" di Shopee, lalu lakukan pembayaran.")
                return 0

            raise RuntimeError(f"Gagal setelah {maks_percobaan} percobaan.")
        except Exception as exc:
            try:
                path = screenshot(page, "error")
                log(f"Screenshot error: {path}")
            except Exception:
                pass
            log(f"BERHENTI: {exc}")
            return 1
        finally:
            if not args.headless:
                log("Browser dibiarkan terbuka 60 detik agar bisa diperiksa (Ctrl+C untuk menutup).")
                try:
                    time.sleep(60)
                except KeyboardInterrupt:
                    pass
            konteks.close()


class FormatBantuan(argparse.ArgumentDefaultsHelpFormatter):
    def format_usage(self) -> str:
        return super().format_usage().replace("usage:", "penggunaan:")


class Pengurai(argparse.ArgumentParser):
    """Argparse dengan kata-kata berbahasa Indonesia."""

    def format_usage(self) -> str:
        return super().format_usage().replace("usage:", "penggunaan:")


def login_manual(domain: str) -> None:
    """Buka Chrome biasa tanpa otomatisasi apa pun, hanya untuk login."""
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["open", "-na", "Google Chrome", "--args",
         f"--user-data-dir={PROFILE_DIR}", f"https://{domain}/account/signin"],
        check=True,
    )
    log("Chrome sudah dibuka tanpa otomatisasi.")
    log("Login di jendela itu, lalu keluar dari Chrome dengan Cmd+Q (jangan hanya menutup tabnya).")
    log("Setelah itu jalankan lagi tanpa --login-manual, dan skrip akan memakai sesi login tadi.")


def main() -> int:
    parser = Pengurai(
        description="Pesan produk di Shopee otomatis lewat browser.",
        formatter_class=FormatBantuan,
        add_help=False,
    )
    parser.add_argument("-h", "--help", action="help", help="Tampilkan bantuan ini dan keluar")
    parser._optionals.title = "Opsi"
    parser.add_argument("--config", default="pesanan.json", help="Berkas konfigurasi pesanan")
    parser.add_argument("--profil", help="Nama folder sesi login, misalnya: akun-kedua")
    parser.add_argument("--url", help="Menimpa url_produk dari konfigurasi")
    parser.add_argument("--jumlah", type=int, help="Menimpa jumlah dari konfigurasi")
    parser.add_argument("--chrome", action="store_true",
                        help="Pakai Google Chrome yang terpasang di komputer, bukan Chromium bawaan Playwright")
    parser.add_argument("--login-manual", action="store_true",
                        help="Hanya membuka Chrome biasa untuk login sendiri, tanpa otomatisasi")
    parser.add_argument("--login", action="store_true", help="Login dulu secara manual, lalu lanjut memesan")
    parser.add_argument("--login-saja", action="store_true",
                        help="Hanya login, tanpa melanjutkan pemesanan (pakai bersama --login)")
    parser.add_argument("--pesan", action="store_true", help="Benar-benar menekan \"Buat Pesanan\"")
    parser.add_argument("--sekarang", action="store_true", help="Abaikan waktu_mulai, langsung eksekusi")
    parser.add_argument("--headless", action="store_true", help="Jalankan tanpa jendela browser")
    args = parser.parse_args()

    config_path = Path(args.config)
    if not config_path.is_absolute():
        config_path = BASE_DIR / config_path
    if not config_path.exists():
        print(f"Berkas konfigurasi {config_path} tidak ditemukan.", file=sys.stderr)
        return 2
    with config_path.open(encoding="utf-8") as f:
        cfg = json.load(f)

    if not (args.url or cfg.get("url_produk")):
        print("url_produk belum diisi di konfigurasi.", file=sys.stderr)
        return 2

    # setiap nama profil punya folder sendiri, jadi login beberapa akun tidak bercampur
    profil = args.profil or cfg.get("profil")
    if profil:
        global PROFILE_DIR
        nama = "".join(c for c in str(profil) if c.isalnum() or c in "-_")
        if not nama:
            print("Nama profil tidak valid.", file=sys.stderr)
            return 2
        PROFILE_DIR = BASE_DIR / f".shopee-profile-{nama}"
        log(f"Menggunakan sesi login: {nama}")

    if args.login_manual:
        login_manual(cfg.get("domain", "shopee.co.id"))
        return 0

    return jalankan(cfg, args)


if __name__ == "__main__":
    sys.exit(main())
