// Konfigurasi default AQILA STOREPWK
// Pengaturan juga bisa diubah langsung dari tombol "⚙ Pengaturan Sheet" di website (disimpan di localStorage).
export const DEFAULT_CONFIG = {
  STORE_NAME: "AQILA STOREPWK",
  STORE_TAGLINE: "Gear & Lifestyle Pilihan • Stok Langsung Dari Google Spreadsheet",
  WHATSAPP_NUMBER: "6287779956060", // Format internasional (087779956060 -> 6287779956060)
  // Cara 1 (Read-Only Live): Masukkan ID Google Spreadsheet atau URL Google Sheet publik ("Anyone with link can view")
  // Contoh URL: https://docs.google.com/spreadsheets/d/SPREADSHEET_ID/edit
  GOOGLE_SHEET_ID: "",
  GOOGLE_SHEET_NAME: "Sheet1",
  // Cara 2 (Read + Write Update Stok & Link Foto langsung + Catat Pesanan WA):
  // Tempel URL Web App Google Apps Script (/exec) hasil deploy dari folder google-apps-script/Code.gs
  APPS_SCRIPT_URL: "",
  // Potong stok otomatis di spreadsheet saat pembeli klik checkout WhatsApp (butuh APPS_SCRIPT_URL)
  AUTO_DEDUCT_STOCK_ON_ORDER: false,
  // Interval auto-refresh stok & link foto dari Google Spreadsheet (dalam detik, 0 = manual)
  AUTO_SYNC_SECONDS: 120
};
