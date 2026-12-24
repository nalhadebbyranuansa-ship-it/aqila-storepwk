# AQILA STOREPWK — Toko Online Terhubung Google Spreadsheet & WhatsApp

Toko online modern untuk **AQILA STOREPWK** dengan database produk langsung dari **Google Spreadsheet** (kompatibel 100% dengan struktur kolom `DATA_PRODUK_TOKO_ONLINE_AQILASTOREPWK.xlsx`) dan pemesanan terhubung langsung ke **WhatsApp (`0877-7995-6060`)**.

---

## Fitur Utama

1. **Sinkronisasi Langsung Google Spreadsheet (`Sheet1` A..P):**
   - Mendukung baca langsung via **Google Spreadsheet Link/ID** (*Anyone with the link → Viewer*), **Published CSV URL**, maupun **Google Apps Script Web App (`/exec`)**.
   - **Aturan Stok Otomatis:** Produk & varian dengan **stok kosong (`0`) otomatis disembunyikan** dari etalase pembeli, sedangkan produk dengan stok tersedia tampil otomatis.
   - Mendukung hingga **6 link foto produk (`GAMBAR_1` s/d `GAMBAR_6`)** yang langsung diambil dari kolom Google Spreadsheet.

2. **Update Stok & Link Foto dari Google Spreadsheet atau Panel Web Admin:**
   - Ubah stok (`STOK PRODUK`) atau ganti URL gambar (`GAMBAR_1..GAMBAR_6`) langsung di Google Spreadsheet → klik **🔄 Sync Stok & Foto** (atau otomatis sync sesuai interval).
   - Tersedia tab **⚙ Sheet & Admin → 2. Edit Stok & Link Foto** untuk memperbarui stok, harga/diskon, serta 6 link foto dengan preview instan langsung ke Google Spreadsheet (jika menggunakan Apps Script `Code.gs`).

3. **Order & Checkout Terhubung ke WhatsApp:**
   - Pembeli dapat memilih varian warna/ukuran (`BARCODE_VARIAN`), melihat sisa stok live, menambah ke keranjang, atau klik **💬 Beli via WhatsApp** langsung.
   - Pesan WhatsApp otomatis rapi berisi nomor order, nama barang, barcode varian, qty, harga, total bayar, dan data penerima.
   - Jika Apps Script `Code.gs` terpasang, setiap pesanan juga otomatis tercatat ke sheet `PESANAN_ONLINE`.

---

## Cara Menghubungkan ke Google Spreadsheet Anda

### Langkah 1: Upload / Buka File Excel di Google Drive
1. Upload `DATA_PRODUK_TOKO_ONLINE_AQILASTOREPWK.xlsx` ke Google Drive.
2. Buka dengan **Google Sheets**, lalu simpan sebagai Google Spreadsheet (*File → Save as Google Sheets*).

### Langkah 2A: Koneksi Cepat (Tampilkan Stok & Link Foto Live)
1. Klik **Share (Bagikan)** di pojok kanan atas Google Spreadsheet → ubah akses menjadi **Anyone with the link → Viewer**.
2. Salin URL Spreadsheet tersebut.
3. Buka toko online Anda → klik **⚙ Sheet & Admin** → tempel URL Spreadsheet ke kolom **Link atau ID Google Spreadsheet** → klik **💾 Simpan & Sinkronkan Sekarang**.

### Langkah 2B: Koneksi Lengkap 2-Arah (Bisa Edit Stok, Link Foto & Catat Order WA)
1. Di Google Spreadsheet Anda, buka **Extensions (Ekstensi) → Apps Script**.
2. Salin seluruh isi file `google-apps-script/Code.gs`, tempel ke editor Apps Script, lalu simpan (**Ctrl + S**).
3. Klik **Deploy → New deployment → Web app**:
   - **Execute as:** Me
   - **Who has access:** Anyone
4. Salin **Web App URL (`/exec`)** lalu tempel di menu **⚙ Sheet & Admin** (atau di `js/config.js` agar aktif permanen untuk semua pengunjung).

---

## Cara Deploy Gratis ke Internet (Netlify / Cloudflare Pages / GitHub Pages)

1. Sebelum upload untuk umum, isi `WHATSAPP_NUMBER`, `GOOGLE_SHEET_ID` atau `APPS_SCRIPT_URL` di file `js/config.js` supaya semua pengunjung langsung melihat stok live dari Google Spreadsheet Anda.
2. Drag & drop seluruh folder **`aqila-storepwk`** ke [app.netlify.com/drop](https://app.netlify.com/drop) atau Cloudflare Pages.
