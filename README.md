# OTT Player Lite

Aplikasi web ringan untuk memutar playlist OTT berbasis M3U/M3U8. Link playlist disimpan di local storage browser.

## Fitur
- Input link playlist OTT
- List folder dan channel
- Player HLS berbasis browser
- Pencarian channel
- Input link EPG (XMLTV)
- Tampilan EPG untuk channel terpilih

## Cara Jalankan
1. Buka file [index.html](index.html) di browser.
2. Masukkan link playlist OTT.

## Deploy ke GitHub Pages
1. Push semua file ini ke repository GitHub.
2. Buka Settings > Pages.
3. Pilih branch `main` dan folder `/root`.
4. Simpan, lalu buka URL GitHub Pages yang diberikan.

## Catatan
Jika playlist atau EPG gagal dimuat, kemungkinan server tidak mengizinkan permintaan CORS dari browser. Aplikasi akan mencoba memuat lewat proxy publik sebagai fallback.

## Link Pendek
Link pendek seperti https://s.id/tvmu01 dapat digunakan. Jika server tidak mengizinkan CORS, aplikasi akan otomatis mencoba memuat via proxy.
