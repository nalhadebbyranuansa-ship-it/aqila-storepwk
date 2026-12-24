/**
 * Google Apps Script Backend — AQILA STOREPWK Online Store
 * Kompatibel langsung dengan struktur DATA_PRODUK_TOKO_ONLINE_AQILASTOREPWK.xlsx:
 * Kolom A..P:
 *  A: NO | B: BARCODE_INDUK | C: BARCODE_VARIAN | D: NAMA_PRODUK | E: KATEGORI | F: SATUAN
 *  G: HARGA BANDROL | H: PERSENTASE DISKON | I: HARGA JUAL SETELAH DISKON | J: STOK PRODUK
 *  K..P: GAMBAR_1 .. GAMBAR_6
 *
 * Cara Pasang:
 * 1. Buka Google Spreadsheet produk Anda -> Extensions (Ekstensi) -> Apps Script.
 * 2. Hapus kode lama, tempel seluruh kode ini, lalu simpan (Ctrl+S).
 * 3. Klik Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Salin Web App URL (/exec) dan tempel di Pengaturan Toko Online (atau di js/config.js).
 */

const PRODUCT_SHEET_NAMES = ["Sheet1", "DATA_PRODUK", "PRODUK", "MASTER_PRODUK"];
const ORDER_SHEET_NAME = "PESANAN_ONLINE";
const ADMIN_PIN = ""; // Opsional: isi PIN (misal "1234") jika ingin proteksi edit stok/foto dari web

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("🛒 AQILA STOREPWK")
    .addItem("Buat / Cek Sheet PESANAN_ONLINE", "ensureOrderSheet")
    .addItem("Refresh Cache Toko Online", "clearStoreCache")
    .addToUi();
}

function getProductSheet(ss) {
  for (let i = 0; i < PRODUCT_SHEET_NAMES.length; i++) {
    const sh = ss.getSheetByName(PRODUCT_SHEET_NAMES[i]);
    if (sh) return sh;
  }
  return ss.getSheets()[0];
}

function ensureOrderSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(ORDER_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(ORDER_SHEET_NAME);
    const headers = [
      "ID_PESANAN",
      "WAKTU",
      "NAMA_PEMBELI",
      "NO_WA",
      "ALAMAT_CATATAN",
      "ITEM_PESANAN",
      "TOTAL_QTY",
      "TOTAL_HARGA",
      "STATUS",
      "STOK_DIPOTONG"
    ];
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length)
      .setFontWeight("bold")
      .setBackground("#14191D")
      .setFontColor("#D4AF37");
    sh.setFrozenRows(1);
  }
  return sh;
}

function clearStoreCache() {
  const cache = CacheService.getScriptCache();
  cache.remove("aqila_catalog_v1");
  return true;
}

function parseMoney(val) {
  if (typeof val === "number") return isFinite(val) ? val : 0;
  const str = String(val || "").trim();
  if (!str || str === "-" || str === "Rp -") return 0;
  const cleaned = str.replace(/[^0-9.,-]/g, "").replace(/\./g, "").replace(/,/g, ".");
  const num = parseFloat(cleaned);
  return isFinite(num) ? Math.round(num) : 0;
}

function parseDiscount(val) {
  if (typeof val === "number") {
    if (!isFinite(val)) return 0;
    return val > 0 && val <= 1 ? Math.round(val * 10000) / 100 : Math.round(val * 100) / 100;
  }
  const str = String(val || "").replace("%", "").replace(",", ".").trim();
  const num = parseFloat(str);
  return isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function parseStock(val) {
  if (typeof val === "number") return isFinite(val) ? Math.max(0, Math.round(val)) : 0;
  const digits = String(val || "").replace(/[^0-9-]/g, "");
  const num = parseInt(digits, 10);
  return isFinite(num) ? Math.max(0, num) : 0;
}

function readCatalogRows(onlyReady) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getProductSheet(ss);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return { items: [], totalSheetVariants: 0, hiddenEmptyCount: 0 };

  const lastCol = Math.max(16, sh.getLastColumn());
  const values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map((h) => String(h || "").trim().toUpperCase());

  const idx = {
    no: headers.indexOf("NO"),
    induk: headers.indexOf("BARCODE_INDUK"),
    varian: headers.indexOf("BARCODE_VARIAN"),
    nama: headers.indexOf("NAMA_PRODUK"),
    kategori: headers.indexOf("KATEGORI"),
    satuan: headers.indexOf("SATUAN"),
    bandrol: headers.indexOf("HARGA BANDROL"),
    diskon: headers.indexOf("PERSENTASE DISKON"),
    jual: headers.indexOf("HARGA JUAL SETELAH DISKON"),
    stok: headers.indexOf("STOK PRODUK"),
    g1: headers.indexOf("GAMBAR_1"),
    g2: headers.indexOf("GAMBAR_2"),
    g3: headers.indexOf("GAMBAR_3"),
    g4: headers.indexOf("GAMBAR_4"),
    g5: headers.indexOf("GAMBAR_5"),
    g6: headers.indexOf("GAMBAR_6")
  };

  // Fallback posisi standar A..P jika header diubah sedikit
  const col = (key, fallback) => (idx[key] >= 0 ? idx[key] : fallback);
  const out = [];
  let totalSheetVariants = 0;
  let hiddenEmptyCount = 0;

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const barcodeVarian = String(row[col("varian", 2)] || "").trim();
    const namaProduk = String(row[col("nama", 3)] || "").trim();
    if (!barcodeVarian && !namaProduk) continue;

    totalSheetVariants++;
    const stok = parseStock(row[col("stok", 9)]);
    if (stok <= 0) {
      hiddenEmptyCount++;
      if (onlyReady) continue;
    }

    const bandrol = parseMoney(row[col("bandrol", 6)]);
    const diskon = parseDiscount(row[col("diskon", 7)]);
    let hargaJual = parseMoney(row[col("jual", 8)]);
    if (hargaJual <= 0 && bandrol > 0) {
      hargaJual = diskon > 0 ? Math.round(bandrol * (1 - diskon / 100)) : bandrol;
    }

    const images = [
      row[col("g1", 10)],
      row[col("g2", 11)],
      row[col("g3", 12)],
      row[col("g4", 13)],
      row[col("g5", 14)],
      row[col("g6", 15)]
    ]
      .map((u) => String(u || "").trim())
      .filter((u) => /^https?:\/\//i.test(u));

    out.push({
      rowNumber: r + 1,
      no: String(row[col("no", 0)] || r).trim(),
      barcode_induk: String(row[col("induk", 1)] || barcodeVarian).trim(),
      barcode_varian: barcodeVarian || String(row[col("induk", 1)] || "").trim(),
      nama_produk: namaProduk,
      kategori: String(row[col("kategori", 4)] || "LAINNYA").trim().toUpperCase(),
      satuan: String(row[col("satuan", 5)] || "Pcs").trim(),
      harga_bandrol: bandrol,
      persentase_diskon: diskon,
      harga_jual: hargaJual,
      stok: stok,
      gambar: images
    });
  }
  return { items: out, totalSheetVariants: totalSheetVariants, hiddenEmptyCount: hiddenEmptyCount };
}

function searchVariantsInSheet(query, limit) {
  const q = String(query || "").trim().toLowerCase();
  const res = readCatalogRows(false);
  const matches = [];
  for (let i = 0; i < res.items.length; i++) {
    const it = res.items[i];
    if (
      !q ||
      it.nama_produk.toLowerCase().includes(q) ||
      it.barcode_varian.toLowerCase().includes(q) ||
      it.barcode_induk.toLowerCase().includes(q)
    ) {
      matches.push(it);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || "getCatalog";

    if (action === "ping") {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const sh = getProductSheet(ss);
      return jsonOut({
        ok: true,
        spreadsheetName: ss.getName(),
        sheetName: sh.getName(),
        totalRows: Math.max(0, sh.getLastRow() - 1),
        serverTime: new Date().toISOString()
      });
    }

    if (action === "searchVariants") {
      const q = params.q || "";
      const limit = Math.min(50, Math.max(5, parseInt(params.limit || "25", 10) || 25));
      return jsonOut({ ok: true, items: searchVariantsInSheet(q, limit) });
    }

    if (action === "getCatalog") {
      const force = params.refresh === "1" || params.refresh === "true";
      const onlyReady = params.includeEmpty !== "1";
      const cacheKey = onlyReady ? "aqila_catalog_ready_v1" : "aqila_catalog_all_v1";
      const cache = CacheService.getScriptCache();
      if (!force) {
        const cached = cache.get(cacheKey);
        if (cached) return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
      }
      const catalog = readCatalogRows(onlyReady);
      const payload = {
        ok: true,
        updatedAt: new Date().toISOString(),
        totalVariants: catalog.items.length,
        totalSheetVariants: catalog.totalSheetVariants,
        hiddenEmptyCount: catalog.hiddenEmptyCount,
        items: catalog.items
      };
      const serialized = JSON.stringify(payload);
      // CacheService limit ~100KB per key; cache jika muat, jika besar langsung return
      if (serialized.length < 95000) {
        cache.put(cacheKey, serialized, 60);
      }
      return ContentService.createTextOutput(serialized).setMimeType(ContentService.MimeType.JSON);
    }

    return jsonOut({ ok: false, error: "Action GET tidak dikenal: " + action });
  } catch (err) {
    return jsonOut({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    const action = body.action || "";

    if (action === "updateVariant" || action === "upsertVariant") {
      if (ADMIN_PIN && String(body.pin || "") !== ADMIN_PIN) {
        return jsonOut({ ok: false, error: "PIN Admin tidak valid." });
      }
      const result = upsertVariantInSheet(body);
      clearStoreCache();
      return jsonOut(result);
    }

    if (action === "createOrder") {
      const result = recordOrderAndOptionalStock(body);
      clearStoreCache();
      return jsonOut(result);
    }

    return jsonOut({ ok: false, error: "Action POST tidak dikenal: " + action });
  } catch (err) {
    return jsonOut({ ok: false, error: err.message || String(err) });
  } finally {
    lock.releaseLock();
  }
}

function upsertVariantInSheet(body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getProductSheet(ss);
  const lastRow = sh.getLastRow();
  const barcodeVarian = String(body.barcode_varian || "").trim();
  if (!barcodeVarian) {
    return { ok: false, error: "barcode_varian wajib diisi." };
  }

  let targetRow = -1;
  if (lastRow >= 2) {
    const barcodes = sh.getRange(2, 3, lastRow - 1, 1).getValues();
    for (let i = 0; i < barcodes.length; i++) {
      if (String(barcodes[i][0] || "").trim() === barcodeVarian) {
        targetRow = i + 2;
        break;
      }
    }
  }

  const images = Array.isArray(body.gambar) ? body.gambar : [];
  const g1 = String(images[0] || body.gambar_1 || "").trim();
  const g2 = String(images[1] || body.gambar_2 || "").trim();
  const g3 = String(images[2] || body.gambar_3 || "").trim();
  const g4 = String(images[3] || body.gambar_4 || "").trim();
  const g5 = String(images[4] || body.gambar_5 || "").trim();
  const g6 = String(images[5] || body.gambar_6 || "").trim();

  if (targetRow > 0) {
    const existing = sh.getRange(targetRow, 1, 1, 16).getValues()[0];
    if (body.nama_produk !== undefined) existing[3] = String(body.nama_produk).trim();
    if (body.kategori !== undefined) existing[4] = String(body.kategori).trim().toUpperCase();
    if (body.satuan !== undefined) existing[5] = String(body.satuan).trim();
    if (body.harga_bandrol !== undefined) existing[6] = Number(body.harga_bandrol) || 0;
    if (body.persentase_diskon !== undefined) existing[7] = (Number(body.persentase_diskon) || 0) / 100;
    if (body.harga_jual !== undefined) existing[8] = Number(body.harga_jual) || 0;
    if (body.stok !== undefined) existing[9] = Math.max(0, parseInt(body.stok, 10) || 0);

    if (body.updateImages !== false) {
      existing[10] = g1;
      existing[11] = g2;
      existing[12] = g3;
      existing[13] = g4;
      existing[14] = g5;
      existing[15] = g6;
    }

    sh.getRange(targetRow, 1, 1, 16).setValues([existing]);
    return { ok: true, mode: "updated", rowNumber: targetRow, barcode_varian: barcodeVarian };
  } else {
    const newRowNum = lastRow + 1;
    const bandrol = Number(body.harga_bandrol) || 0;
    const diskon = Number(body.persentase_diskon) || 0;
    const jual = Number(body.harga_jual) || (diskon > 0 ? Math.round(bandrol * (1 - diskon / 100)) : bandrol);
    const rowData = [
      String(newRowNum - 1),
      String(body.barcode_induk || barcodeVarian).trim(),
      barcodeVarian,
      String(body.nama_produk || "Produk Baru").trim(),
      String(body.kategori || "LAINNYA").trim().toUpperCase(),
      String(body.satuan || "Pcs").trim(),
      bandrol,
      diskon / 100,
      jual,
      Math.max(0, parseInt(body.stok, 10) || 0),
      g1, g2, g3, g4, g5, g6
    ];
    sh.getRange(newRowNum, 1, 1, 16).setValues([rowData]);
    return { ok: true, mode: "inserted", rowNumber: newRowNum, barcode_varian: barcodeVarian };
  }
}

function recordOrderAndOptionalStock(body) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const orderSheet = ensureOrderSheet();
  const items = Array.isArray(body.items) ? body.items : [];
  const deductStock = Boolean(body.deductStock);
  const orderId = String(body.orderId || ("AQ-" + Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyyMMdd-HHmmss")));

  let totalQty = 0;
  let totalPrice = 0;
  const itemSummary = items.map((it) => {
    const qty = Math.max(1, parseInt(it.qty, 10) || 1);
    const price = Number(it.harga) || 0;
    totalQty += qty;
    totalPrice += qty * price;
    return `${it.nama_produk} [${it.barcode_varian}] x${qty} @ Rp${price}`;
  }).join("\n");

  if (deductStock && items.length > 0) {
    const prodSheet = getProductSheet(ss);
    const lastRow = prodSheet.getLastRow();
    if (lastRow >= 2) {
      const range = prodSheet.getRange(2, 1, lastRow - 1, 10);
      const data = range.getValues();
      const qtyMap = {};
      items.forEach((it) => {
        const bc = String(it.barcode_varian || "").trim();
        if (bc) qtyMap[bc] = (qtyMap[bc] || 0) + (parseInt(it.qty, 10) || 0);
      });
      for (let i = 0; i < data.length; i++) {
        const bc = String(data[i][2] || "").trim();
        if (qtyMap[bc]) {
          const cur = parseStock(data[i][9]);
          data[i][9] = Math.max(0, cur - qtyMap[bc]);
        }
      }
      range.setValues(data);
    }
  }

  orderSheet.appendRow([
    orderId,
    new Date(),
    String(body.customerName || "-").trim(),
    String(body.customerPhone || "-").trim(),
    String(body.customerNote || "-").trim(),
    itemSummary,
    totalQty,
    totalPrice,
    deductStock ? "DIPROSES (STOK TERPOTONG)" : "MENUNGGU KONFIRMASI WA",
    deductStock ? "YA" : "TIDAK"
  ]);

  return { ok: true, orderId: orderId, stockDeducted: deductStock };
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
