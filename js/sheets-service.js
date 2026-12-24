/**
 * Google Spreadsheet Sync & Parsing Service — AQILA STOREPWK
 * Mendukung 3 sumber langsung:
 * 1. Google Apps Script Web App URL (/exec) -> Read + Write (Update Stok, Link Foto 1-6, Catat Order)
 * 2. Google Spreadsheet ID / URL publik ("Anyone with link can view") via Google Visualization gviz/tq JSON
 * 3. Google Sheets Published CSV URL
 */

export function parseMoney(val) {
  if (typeof val === "number") return Number.isFinite(val) ? Math.round(val) : 0;
  const str = String(val ?? "").trim();
  if (!str || str === "-" || /^rp\s*-$/i.test(str)) return 0;
  // Format di sheet: "Rp 79,000" atau "Rp 84,150*" atau "79000"
  const clean = str.replace(/\*/g, "").replace(/rp/gi, "").trim();
  // Jika memakai koma sebagai pemisah ribuan (e.g. 79,000) vs desimal
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(clean)) {
    return Math.round(parseFloat(clean.replace(/,/g, "")) || 0);
  }
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(clean)) {
    return Math.round(parseFloat(clean.replace(/\./g, "").replace(",", ".")) || 0);
  }
  const num = parseFloat(clean.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(num) ? Math.round(num) : 0;
}

export function parseDiscount(val) {
  if (typeof val === "number") {
    if (!Number.isFinite(val)) return 0;
    return val > 0 && val <= 1 ? Math.round(val * 10000) / 100 : Math.round(val * 100) / 100;
  }
  const str = String(val ?? "").replace("%", "").replace(",", ".").trim();
  const num = parseFloat(str);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

export function parseStock(val) {
  if (typeof val === "number") return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
  const digits = String(val ?? "").replace(/[^0-9-]/g, "");
  const num = parseInt(digits, 10);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

export function extractSpreadsheetId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(raw) && !raw.startsWith("http")) return raw;
  return "";
}

export function isValidImageUrl(url) {
  const s = String(url || "").trim();
  return /^https?:\/\/.+/i.test(s) || /^data:image\//i.test(s) || s.startsWith("./");
}

/**
 * Ekstrak nama base produk & label varian dari string seperti "ACRYLIC ZAKAT 1.0, BLU, L"
 */
export function splitProductAndVariant(fullName) {
  const clean = String(fullName || "").trim();
  const parts = clean.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length <= 1) {
    return { baseName: clean, variantLabel: "Standar", colorCode: "", sizeCode: "" };
  }
  const baseName = parts[0];
  const rest = parts.slice(1);
  return {
    baseName,
    variantLabel: rest.join(" • "),
    colorCode: rest[0] || "",
    sizeCode: rest.slice(1).join(" ") || ""
  };
}

/**
 * Kelompokkan baris varian menjadi produk induk berdasarkan BARCODE_INDUK
 */
export function groupVariantsToProducts(rawItems) {
  const groupMap = new Map();

  for (const row of rawItems) {
    const nama = String(row.nama_produk || "").trim();
    const barcodeVarian = String(row.barcode_varian || "").trim();
    const barcodeInduk = String(row.barcode_induk || barcodeVarian || nama).trim();
    if (!nama && !barcodeVarian) continue;

    const bandrol = parseMoney(row.harga_bandrol);
    const diskon = parseDiscount(row.persentase_diskon);
    let hargaJual = parseMoney(row.harga_jual);
    if (hargaJual <= 0 && bandrol > 0) {
      hargaJual = diskon > 0 ? Math.round(bandrol * (1 - diskon / 100)) : bandrol;
    }
    const stok = parseStock(row.stok);
    const images = Array.isArray(row.gambar)
      ? row.gambar.map((u) => String(u || "").trim()).filter(isValidImageUrl)
      : [row.gambar_1, row.gambar_2, row.gambar_3, row.gambar_4, row.gambar_5, row.gambar_6]
          .map((u) => String(u || "").trim())
          .filter(isValidImageUrl);

    const parsedName = splitProductAndVariant(nama);

    const variant = {
      no: String(row.no || ""),
      barcode_induk: barcodeInduk,
      barcode_varian: barcodeVarian || barcodeInduk,
      nama_produk: nama,
      variant_label: parsedName.variantLabel,
      color_code: parsedName.colorCode,
      size_code: parsedName.sizeCode,
      kategori: String(row.kategori || "LAINNYA").trim().toUpperCase(),
      satuan: String(row.satuan || "Pcs").trim(),
      harga_bandrol: bandrol,
      persentase_diskon: diskon,
      harga_jual: hargaJual,
      stok,
      gambar: images
    };

    if (!groupMap.has(barcodeInduk)) {
      groupMap.set(barcodeInduk, {
        barcode_induk: barcodeInduk,
        base_name: parsedName.baseName || nama,
        kategori: variant.kategori,
        satuan: variant.satuan,
        variants: [],
        images: [],
        total_stok: 0,
        min_price: Infinity,
        max_price: 0,
        max_bandrol: 0,
        max_diskon: 0
      });
    }

    const grp = groupMap.get(barcodeInduk);
    grp.variants.push(variant);
    grp.total_stok += stok;
    if (hargaJual > 0) {
      grp.min_price = Math.min(grp.min_price, hargaJual);
      grp.max_price = Math.max(grp.max_price, hargaJual);
    }
    grp.max_bandrol = Math.max(grp.max_bandrol, bandrol);
    grp.max_diskon = Math.max(grp.max_diskon, diskon);

    // Kumpulkan galeri unik hingga 6+ foto dari seluruh varian induk ini
    for (const img of images) {
      if (!grp.images.includes(img)) grp.images.push(img);
    }
  }

  const products = [];
  for (const grp of groupMap.values()) {
    if (grp.min_price === Infinity) grp.min_price = 0;
    // Urutkan varian: yang ada stok lebih dulu
    grp.variants.sort((a, b) => (b.stok > 0 ? 1 : 0) - (a.stok > 0 ? 1 : 0) || b.stok - a.stok);
    products.push(grp);
  }

  return products;
}

/**
 * Parse respon Google Visualization API (gviz/tq)
 */
function parseGvizResponse(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Format respon Google Sheets gviz tidak valid.");
  const json = JSON.parse(text.slice(start, end + 1));
  if (json.status === "error") {
    throw new Error(json.errors?.[0]?.detailed_message || "Gagal membaca Google Sheet.");
  }
  const cols = (json.table?.cols || []).map((c) => String(c.label || "").trim().toUpperCase());
  const rows = json.table?.rows || [];

  const findCol = (name, fallback) => {
    const idx = cols.indexOf(name);
    return idx >= 0 ? idx : fallback;
  };

  // Jika baris pertama header belum terbaca sebagai label col, deteksi otomatis
  let startRow = 0;
  const firstRowStr = (rows[0]?.c || []).map((cell) => String(cell?.v ?? "").trim().toUpperCase());
  if (cols.every((c) => !c) && firstRowStr.includes("BARCODE_VARIAN")) {
    startRow = 1;
  }

  const getCell = (row, idx) => {
    const cell = row.c?.[idx];
    if (!cell) return "";
    return cell.v !== null && cell.v !== undefined ? cell.v : (cell.f || "");
  };

  const iNo = findCol("NO", 0);
  const iInduk = findCol("BARCODE_INDUK", 1);
  const iVarian = findCol("BARCODE_VARIAN", 2);
  const iNama = findCol("NAMA_PRODUK", 3);
  const iKat = findCol("KATEGORI", 4);
  const iSat = findCol("SATUAN", 5);
  const iBandrol = findCol("HARGA BANDROL", 6);
  const iDiskon = findCol("PERSENTASE DISKON", 7);
  const iJual = findCol("HARGA JUAL SETELAH DISKON", 8);
  const iStok = findCol("STOK PRODUK", 9);

  const items = [];
  for (let r = startRow; r < rows.length; r++) {
    const row = rows[r];
    if (!row || !row.c) continue;
    const barcodeVarian = String(getCell(row, iVarian) || "").trim();
    const namaProduk = String(getCell(row, iNama) || "").trim();
    if (!barcodeVarian && !namaProduk) continue;

    const gambar = [];
    for (let g = 10; g <= 15; g++) {
      const url = String(getCell(row, g) || "").trim();
      if (isValidImageUrl(url)) gambar.push(url);
    }

    items.push({
      no: String(getCell(row, iNo) || r + 1),
      barcode_induk: String(getCell(row, iInduk) || barcodeVarian).trim(),
      barcode_varian: barcodeVarian || String(getCell(row, iInduk) || "").trim(),
      nama_produk: namaProduk,
      kategori: String(getCell(row, iKat) || "LAINNYA").trim().toUpperCase(),
      satuan: String(getCell(row, iSat) || "Pcs").trim(),
      harga_bandrol: parseMoney(getCell(row, iBandrol)),
      persentase_diskon: parseDiscount(getCell(row, iDiskon)),
      harga_jual: parseMoney(getCell(row, iJual)),
      stok: parseStock(getCell(row, iStok)),
      gambar
    });
  }
  return items;
}

/**
 * Parse CSV publik dari Google Sheets ("Publish to web -> CSV")
 */
function parseCsvRows(csvText) {
  const lines = [];
  let row = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (ch === '"') {
      if (inQuotes && next === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      row.push(cur);
      cur = "";
    } else if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && next === "\n") i++;
      row.push(cur);
      if (row.some((c) => c.trim() !== "")) lines.push(row);
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    lines.push(row);
  }
  if (lines.length < 2) return [];

  const headers = lines[0].map((h) => h.trim().toUpperCase());
  const col = (name, fb) => {
    const idx = headers.indexOf(name);
    return idx >= 0 ? idx : fb;
  };

  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i];
    const bv = String(r[col("BARCODE_VARIAN", 2)] || "").trim();
    const np = String(r[col("NAMA_PRODUK", 3)] || "").trim();
    if (!bv && !np) continue;
    const gambar = [];
    for (let g = 10; g <= 15; g++) {
      const u = String(r[g] || "").trim();
      if (isValidImageUrl(u)) gambar.push(u);
    }
    out.push({
      no: String(r[col("NO", 0)] || i),
      barcode_induk: String(r[col("BARCODE_INDUK", 1)] || bv).trim(),
      barcode_varian: bv || String(r[col("BARCODE_INDUK", 1)] || "").trim(),
      nama_produk: np,
      kategori: String(r[col("KATEGORI", 4)] || "LAINNYA").trim().toUpperCase(),
      satuan: String(r[col("SATUAN", 5)] || "Pcs").trim(),
      harga_bandrol: parseMoney(r[col("HARGA BANDROL", 6)]),
      persentase_diskon: parseDiscount(r[col("PERSENTASE DISKON", 7)]),
      harga_jual: parseMoney(r[col("HARGA JUAL SETELAH DISKON", 8)]),
      stok: parseStock(r[col("STOK PRODUK", 9)]),
      gambar
    });
  }
  return out;
}

/**
 * Ambil katalog terbaru dari Google Spreadsheet sesuai konfigurasi aktif
 */
export async function fetchFromGoogleSpreadsheet(config, forceRefresh = false) {
  const proxyBase = String(config.PROXY_API_BASE || "").trim().replace(/\/+$/, "");
  const scriptUrl = String(config.APPS_SCRIPT_URL || "").trim();
  const sheetInput = String(config.GOOGLE_SHEET_ID || "").trim();
  const sheetName = String(config.GOOGLE_SHEET_NAME || "Sheet1").trim() || "Sheet1";
  let lastError = null;

  // Prioritas 1: Proxy API same-origin (/api/catalog) di Cloudflare Pages
  if (proxyBase && !scriptUrl && !sheetInput && window.location.protocol.startsWith("http")) {
    try {
      const endpoint = `${proxyBase}/catalog${forceRefresh ? `?refresh=1&_t=${Date.now()}` : ""}`;
      const res = await fetch(endpoint, { method: "GET" });
      if (res.ok) {
        const data = await res.json();
        if (data.ok && Array.isArray(data.items)) {
          return {
            source: "proxy-api",
            sourceLabel: "Proxy API Server (Live 2-Arah)",
            updatedAt: data.updatedAt || new Date().toISOString(),
            hiddenEmptyCount: data.hiddenEmptyCount,
            rawItems: data.items
          };
        }
        throw new Error(data.error || "Proxy API mengembalikan error");
      }
    } catch (err) {
      lastError = err;
    }
  }

  // Prioritas 2: Apps Script Web App (/exec) override manual dari panel admin
  if (scriptUrl) {
    try {
      const sep = scriptUrl.includes("?") ? "&" : "?";
      const endpoint = `${scriptUrl}${sep}action=getCatalog${forceRefresh ? "&refresh=1" : ""}&_t=${Date.now()}`;
      const res = await fetch(endpoint, { method: "GET" });
      if (!res.ok) throw new Error(`HTTP ${res.status} saat mengakses Apps Script`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "Apps Script mengembalikan error");
      return {
        source: "apps-script",
        sourceLabel: "Apps Script (Live 2-Arah)",
        updatedAt: data.updatedAt || new Date().toISOString(),
        hiddenEmptyCount: data.hiddenEmptyCount,
        rawItems: data.items || []
      };
    } catch (err) {
      lastError = err;
    }
  }

  // Prioritas 3: Published CSV URL langsung
  if (sheetInput && sheetInput.includes("output=csv")) {
    try {
      const res = await fetch(`${sheetInput}${sheetInput.includes("?") ? "&" : "?"}_t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} saat membaca CSV`);
      const csvText = await res.text();
      const rawItems = parseCsvRows(csvText);
      return {
        source: "google-csv",
        sourceLabel: "Database CSV (Live)",
        updatedAt: new Date().toISOString(),
        rawItems
      };
    } catch (err) {
      lastError = err;
    }
  }

  // Prioritas 4: Google Sheet ID atau URL standar -> gviz/tq endpoint
  const sheetId = extractSpreadsheetId(sheetInput);
  if (sheetId) {
    const filteredUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(sheetName)}&tq=${encodeURIComponent("select * where J > 0")}&_t=${Date.now()}`;
    let res = await fetch(filteredUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}. Pastikan akses Share diatur ke "Anyone with the link -> Viewer".`);
    let text = await res.text();
    let rawItems = parseGvizResponse(text);
    if (rawItems.length === 0) {
      const fullUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(sheetName)}&_t=${Date.now()}`;
      res = await fetch(fullUrl);
      if (res.ok) {
        text = await res.text();
        rawItems = parseGvizResponse(text);
      }
    }
    return {
      source: "google-gviz",
      sourceLabel: "Database Sheet Langsung (Live)",
      updatedAt: new Date().toISOString(),
      rawItems
    };
  }

  if (lastError) throw lastError;
  return null;
}

export async function searchVariantsRemote(config, query) {
  const scriptUrl = String(config.APPS_SCRIPT_URL || "").trim();
  const proxyBase = String(config.PROXY_API_BASE || "").trim().replace(/\/+$/, "");

  if (scriptUrl) {
    const sep = scriptUrl.includes("?") ? "&" : "?";
    const res = await fetch(`${scriptUrl}${sep}action=searchVariants&q=${encodeURIComponent(query || "")}&limit=25`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.ok ? (data.items || []) : null;
  }

  if (proxyBase && window.location.protocol.startsWith("http")) {
    const res = await fetch(`${proxyBase}/search?q=${encodeURIComponent(query || "")}&limit=25`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.ok ? (data.items || []) : null;
  }

  return null;
}

/**
 * Update stok / link foto / harga varian via Proxy API atau Apps Script override
 */
export async function updateVariantToSheet(config, payload) {
  const scriptUrl = String(config.APPS_SCRIPT_URL || "").trim();
  const proxyBase = String(config.PROXY_API_BASE || "").trim().replace(/\/+$/, "");

  if (scriptUrl) {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "updateVariant",
        ...payload
      })
    });
    if (!res.ok) throw new Error(`Gagal menghubungi server (HTTP ${res.status})`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Gagal menyimpan perubahan.");
    return data;
  }

  if (proxyBase && window.location.protocol.startsWith("http")) {
    const res = await fetch(`${proxyBase}/admin/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    if (!res.ok || !data.ok) throw new Error(data.error || `Gagal menyimpan (HTTP ${res.status})`);
    return data;
  }

  throw new Error("Proxy API atau URL Apps Script belum aktif.");
}

/**
 * Catat pesanan WhatsApp via Proxy API atau Apps Script override
 */
export async function recordOrderToSheet(config, orderPayload) {
  const scriptUrl = String(config.APPS_SCRIPT_URL || "").trim();
  const proxyBase = String(config.PROXY_API_BASE || "").trim().replace(/\/+$/, "");

  if (scriptUrl) {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: "createOrder",
        ...orderPayload
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  if (proxyBase && window.location.protocol.startsWith("http")) {
    const res = await fetch(`${proxyBase}/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(orderPayload)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  return { ok: false, skipped: true };
}
