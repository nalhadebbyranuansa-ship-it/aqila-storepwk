import { DEFAULT_CONFIG } from "./config.js";
import { SEED_CATALOG, SEED_META } from "../data/catalog-seed.js";
import {
  fetchFromGoogleSpreadsheet,
  groupVariantsToProducts,
  isValidImageUrl,
  recordOrderToSheet,
  searchVariantsRemote,
  updateVariantToSheet
} from "./sheets-service.js";
import {
  fetchDistricts,
  fetchProvinces,
  fetchRegencies,
  fetchVillages,
  JNT_ORIGIN
} from "./regions-service.js";

const CONFIG_KEY = "aqila_storepwk_config_v2";
const CART_KEY = "aqila_storepwk_cart_v1";
const CACHE_KEY = "aqila_storepwk_catalog_cache_v2";
const ADMIN_SESSION_KEY = "aqila_admin_unlocked_v1";
const ADMIN_PIN_SESSION_KEY = "aqila_admin_pin_v1";
const PAGE_SIZE = 24;

const $ = (id) => document.getElementById(id);

const state = {
  config: loadConfig(),
  rawVariants: [],
  allProducts: [],
  visibleProducts: [],
  filteredProducts: [],
  categories: [],
  selectedCategory: "SEMUA",
  searchQuery: "",
  sortBy: "featured",
  discountOnly: false,
  onlyAvailable: true,
  page: 1,
  cart: loadCart(),
  activeProduct: null,
  activeVariant: null,
  activeImageIndex: 0,
  editingVariant: null,
  syncTimer: null
};

function loadConfig() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}");
    const merged = {
      ...DEFAULT_CONFIG,
      minStockThreshold: 1,
      ...saved
    };
    if (!String(merged.GOOGLE_SHEET_ID || "").trim() && DEFAULT_CONFIG.GOOGLE_SHEET_ID) {
      merged.GOOGLE_SHEET_ID = DEFAULT_CONFIG.GOOGLE_SHEET_ID;
    }
    if (!String(merged.APPS_SCRIPT_URL || "").trim() && DEFAULT_CONFIG.APPS_SCRIPT_URL) {
      merged.APPS_SCRIPT_URL = DEFAULT_CONFIG.APPS_SCRIPT_URL;
    }
    return merged;
  } catch {
    return { ...DEFAULT_CONFIG, minStockThreshold: 1 };
  }
}

function saveConfig(next) {
  state.config = next;
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
}

function loadCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  updateCartBadge();
}

function formatRp(n) {
  return "Rp " + Math.round(Number(n) || 0).toLocaleString("id-ID");
}

function formatWaDisplay(num) {
  const clean = String(num || "").replace(/\D/g, "");
  if (clean.startsWith("62")) return "0" + clean.slice(2);
  return clean;
}

function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

let toastTimer = null;
function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 3400);
}

async function shareLink(title, text, url) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch {
      // user cancelled or fallback to clipboard
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast("Link berhasil disalin! Siap ditempel & dibagikan ke WhatsApp.");
  } catch {
    prompt("Salin link di bawah ini untuk dibagikan:", url);
  }
}

function getCustomerStoreUrl(productBarcodeInduk = "") {
  const url = new URL(window.location.href);
  url.searchParams.delete("admin");
  url.hash = "";
  if (productBarcodeInduk) {
    url.searchParams.set("produk", productBarcodeInduk);
  } else {
    url.searchParams.delete("produk");
  }
  return url.toString();
}

function applyAdminVisibility() {
  const params = new URLSearchParams(window.location.search);
  const isAdminView = params.get("admin") === "1";
  $("btn-open-settings").classList.toggle("hidden", !isAdminView);
  $("sync-pill").classList.toggle("hidden", !isAdminView);
  $("btn-sync-now").classList.toggle("hidden", !isAdminView);
  $("last-sync-info").classList.toggle("hidden", !isAdminView);
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function getExpectedAdminHash() {
  return String(state.config.ADMIN_PASSWORD_HASH || DEFAULT_CONFIG.ADMIN_PASSWORD_HASH || "").trim().toLowerCase();
}

function isAdminUnlocked() {
  const expected = getExpectedAdminHash();
  if (!expected) return true;
  return sessionStorage.getItem(ADMIN_SESSION_KEY) === expected;
}

let pendingAdminTab = "connection";
function requestAdminAccess(initialTab = "connection") {
  if (isAdminUnlocked()) {
    openSettingsModal(initialTab);
    return;
  }
  pendingAdminTab = initialTab;
  $("admin-login-password").value = "";
  $("admin-login-password").type = "password";
  $("admin-login-error").classList.add("hidden");
  $("admin-login-modal").classList.remove("hidden");
  setTimeout(() => $("admin-login-password").focus(), 40);
}

function lockAdminSession() {
  sessionStorage.removeItem(ADMIN_SESSION_KEY);
  sessionStorage.removeItem(ADMIN_PIN_SESSION_KEY);
  $("adm-pin").value = "";
  $("settings-modal").classList.add("hidden");
  showToast("Panel Admin telah dikunci.");
}

function applyDeepLinkParams() {
  const params = new URLSearchParams(window.location.search);
  const kat = params.get("kategori");
  if (kat) {
    const matchCat = state.categories.find(([c]) => c.toUpperCase() === kat.toUpperCase());
    if (matchCat) {
      state.selectedCategory = matchCat[0];
      renderCategoryChips();
      applyFilters();
    }
  }
  const prodId = params.get("produk");
  if (prodId) {
    const target = state.visibleProducts.find((p) => p.barcode_induk === prodId)
      || state.allProducts.find((p) => p.barcode_induk === prodId);
    if (target) openProductModal(target);
  }
}

function updateBrandLinks() {
  const wa = String(state.config.WHATSAPP_NUMBER || "6287779956060").replace(/\D/g, "");
  $("ui-store-name").textContent = state.config.STORE_NAME || "AQILA STOREPWK";
  $("ui-store-tagline").textContent = DEFAULT_CONFIG.STORE_TAGLINE;
  $("hero-wa-link").href = `https://wa.me/${wa}?text=${encodeURIComponent("Halo Admin AQILA STOREPWK, saya ingin bertanya tentang produk yang ready.")}`;
  $("footer-wa-link").href = `https://wa.me/${wa}`;
  $("footer-wa-link").textContent = formatWaDisplay(wa);
}

function setSyncPill(mode, text) {
  const pill = $("sync-pill");
  pill.classList.remove("is-live", "is-syncing");
  if (mode === "live") pill.classList.add("is-live");
  if (mode === "syncing") pill.classList.add("is-syncing");
  $("sync-status-text").textContent = text;
}

function getMinStockThreshold() {
  const threshold = Number(state.config.minStockThreshold);
  return Number.isFinite(threshold) && threshold >= 1 ? threshold : 1;
}

function rebuildCatalog(rawItems, sourceLabel, updatedAt, hiddenOverride = null) {
  state.rawVariants = rawItems;
  state.allProducts = groupVariantsToProducts(rawItems);

  const minThreshold = getMinStockThreshold();

  // Aturan otomatis:
  // - Produk/varian dengan stok 0 (atau di bawah ambang batas) otomatis disembunyikan dari etalase pembeli
  // - Produk dengan stok tersedia otomatis tampil
  const availableProducts = [];
  let hiddenEmptyProducts = 0;
  let readyVariantCount = 0;

  for (const prod of state.allProducts) {
    const readyVariants = prod.variants.filter((v) => v.stok >= minThreshold);
    if (readyVariants.length > 0) {
      const readyTotalStock = readyVariants.reduce((sum, v) => sum + v.stok, 0);
      const readyMinPrice = Math.min(...readyVariants.map((v) => v.harga_jual || v.harga_bandrol || 0));
      const readyMaxPrice = Math.max(...readyVariants.map((v) => v.harga_jual || v.harga_bandrol || 0));
      const readyImages = [];
      for (const v of readyVariants) {
        for (const img of v.gambar) {
          if (!readyImages.includes(img)) readyImages.push(img);
        }
      }
      if (readyImages.length === 0) readyImages.push(...prod.images);

      readyVariantCount += readyVariants.length;
      availableProducts.push({
        ...prod,
        readyVariants,
        ready_total_stok: readyTotalStock,
        ready_min_price: readyMinPrice,
        ready_max_price: readyMaxPrice,
        display_images: readyImages
      });
    } else {
      hiddenEmptyProducts++;
    }
  }

  state.visibleProducts = availableProducts;

  // Hitung kategori hanya dari produk yang tampil
  const catCounts = new Map();
  for (const p of availableProducts) {
    catCounts.set(p.kategori, (catCounts.get(p.kategori) || 0) + 1);
  }
  state.categories = Array.from(catCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const timeStr = updatedAt
    ? new Date(updatedAt).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
    : "-";
  $("last-sync-info").textContent = `${sourceLabel} • Diperbarui ${timeStr}`;

  renderCategoryChips();
  applyFilters();
  renderAdminSearchResults();
}

async function loadCatalog(forceRefresh = false) {
  const isAdminView = new URLSearchParams(window.location.search).get("admin") === "1";
  setSyncPill("syncing", "Menyinkronkan...");
  const hasRemote = Boolean(
    String(state.config.APPS_SCRIPT_URL || "").trim() ||
    String(state.config.GOOGLE_SHEET_ID || "").trim()
  );

  if (hasRemote) {
    try {
      const remote = await fetchFromGoogleSpreadsheet(state.config, forceRefresh);
      if (remote) {
        const publicLabel = isAdminView ? remote.sourceLabel : "Katalog Stok Live";
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          savedAt: remote.updatedAt,
          sourceLabel: publicLabel,
          items: remote.rawItems
        }));
        rebuildCatalog(remote.rawItems, publicLabel, remote.updatedAt, remote.hiddenEmptyCount);
        setSyncPill("live", isAdminView ? "Google Sheet Live" : "Stok Live");
        if (forceRefresh) showToast("Stok & foto produk berhasil diperbarui.");
        return;
      }
    } catch (err) {
      if (isAdminView) showToast(`Gagal sync Google Sheet: ${err.message}`);
    }
  }

  // Fallback cache atau data bawaan
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached && Array.isArray(cached.items) && cached.items.length > 0 && hasRemote) {
      rebuildCatalog(cached.items, `${cached.sourceLabel} (Cache)`, cached.savedAt);
      setSyncPill("local", "Cache Offline");
      return;
    }
  } catch {
    // ignore invalid cache
  }

  rebuildCatalog(
    SEED_CATALOG,
    isAdminView ? "Database Bawaan" : "Katalog AQILA STOREPWK",
    new Date().toISOString(),
    SEED_META?.emptyVariants ?? null
  );
  setSyncPill("local", "Katalog Bawaan");
}

function renderCategoryChips() {
  const rail = $("category-rail");
  const allBtn = `<button type="button" class="cat-chip ${state.selectedCategory === "SEMUA" ? "is-active" : ""}" data-cat="SEMUA">Semua (${state.visibleProducts.length})</button>`;
  const chips = state.categories
    .map(([cat, count]) => `<button type="button" class="cat-chip ${state.selectedCategory === cat ? "is-active" : ""}" data-cat="${esc(cat)}">${esc(cat)} (${count})</button>`)
    .join("");
  rail.innerHTML = allBtn + chips;

  rail.querySelectorAll(".cat-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedCategory = btn.dataset.cat;
      state.page = 1;
      renderCategoryChips();
      applyFilters();
    });
  });
}

function applyFilters() {
  const q = state.searchQuery.trim().toLowerCase();
  const minThreshold = getMinStockThreshold();

  // Base list: jika toggle "Hanya Stok Ready" aktif (default selalu ON!), sembunyikan stok 0
  const baseList = state.onlyAvailable
    ? state.visibleProducts
    : state.allProducts.map((p) => ({
        ...p,
        readyVariants: p.variants.filter((v) => v.stok >= minThreshold).length > 0
          ? p.variants.filter((v) => v.stok >= minThreshold)
          : p.variants,
        ready_total_stok: p.total_stok,
        ready_min_price: p.min_price,
        ready_max_price: p.max_price,
        display_images: p.images
      }));

  let result = baseList.filter((p) => {
    if (state.selectedCategory !== "SEMUA" && p.kategori !== state.selectedCategory) return false;
    if (state.discountOnly && p.max_diskon <= 0) return false;
    if (!q) return true;
    if (p.base_name.toLowerCase().includes(q)) return true;
    if (p.kategori.toLowerCase().includes(q)) return true;
    if (p.barcode_induk.toLowerCase().includes(q)) return true;
    return p.variants.some(
      (v) =>
        v.nama_produk.toLowerCase().includes(q) ||
        v.barcode_varian.toLowerCase().includes(q)
    );
  });

  switch (state.sortBy) {
    case "discount-desc":
      result.sort((a, b) => b.max_diskon - a.max_diskon || b.ready_total_stok - a.ready_total_stok);
      break;
    case "price-asc":
      result.sort((a, b) => a.ready_min_price - b.ready_min_price);
      break;
    case "price-desc":
      result.sort((a, b) => b.ready_min_price - a.ready_min_price);
      break;
    case "name-asc":
      result.sort((a, b) => a.base_name.localeCompare(b.base_name));
      break;
    default:
      result.sort((a, b) => b.ready_total_stok - a.ready_total_stok || b.max_diskon - a.max_diskon);
      break;
  }

  state.filteredProducts = result;
  renderProductGrid();
}

function renderProductGrid() {
  const grid = $("product-grid");
  const empty = $("empty-state");
  const total = state.filteredProducts.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (state.page > totalPages) state.page = totalPages;

  const start = (state.page - 1) * PAGE_SIZE;
  const slice = state.filteredProducts.slice(start, start + PAGE_SIZE);

  $("catalog-summary").textContent = `Menampilkan ${slice.length} dari ${total} produk (${state.selectedCategory === "SEMUA" ? "Semua Kategori" : state.selectedCategory})`;
  $("page-info").textContent = `Halaman ${state.page} dari ${totalPages}`;
  $("btn-prev-page").disabled = state.page <= 1;
  $("btn-next-page").disabled = state.page >= totalPages;

  if (slice.length === 0) {
    grid.innerHTML = "";
    empty.classList.remove("hidden");
    return;
  }

  empty.classList.add("hidden");
  grid.innerHTML = slice.map((prod) => {
    const thumb = prod.display_images[0] || "./assets/logo.jpg";
    const isFallback = !prod.display_images[0];
    const hasDiscount = prod.max_diskon > 0 && prod.max_bandrol > prod.ready_min_price;
    const stockClass = prod.ready_total_stok === 0 ? "is-empty" : prod.ready_total_stok <= 2 ? "is-low" : "";
    const stockLabel = prod.ready_total_stok === 0 ? "Stok Kosong" : `Stok ${prod.ready_total_stok} ${esc(prod.satuan)}`;

    const variantPills = prod.readyVariants.slice(0, 4).map((v) => {
      const label = v.size_code || v.color_code || v.variant_label;
      return `<span class="mini-pill ${v.stok === 0 ? "is-empty" : ""}">${esc(label)} (${v.stok})</span>`;
    }).join("");
    const extraVar = prod.readyVariants.length > 4 ? `<span class="mini-pill">+${prod.readyVariants.length - 4}</span>` : "";

    return `
      <article class="product-card" data-induk="${esc(prod.barcode_induk)}">
        <div class="card-media ${isFallback ? "is-fallback" : ""}" data-action="open-detail">
          <img src="${esc(thumb)}" alt="${esc(prod.base_name)}" loading="lazy" onerror="this.src='./assets/logo.jpg';this.parentElement.classList.add('is-fallback');" />
          <div class="badge-stack-tl">
            ${hasDiscount ? `<span class="badge badge-discount">-${Math.round(prod.max_diskon)}%</span>` : ""}
          </div>
          <span class="badge badge-stock ${stockClass}">${stockLabel}</span>
          ${prod.display_images.length > 1 ? `<span class="badge badge-gallery">📷 ${prod.display_images.length}</span>` : ""}
        </div>

        <div class="card-body">
          <div class="card-cat-row">
            <span class="card-cat">${esc(prod.kategori)}</span>
            <span class="card-sku">${esc(prod.barcode_induk)}</span>
          </div>

          <h3 class="card-title" data-action="open-detail">${esc(prod.base_name)}</h3>

          <div class="variant-pills-mini">${variantPills}${extraVar}</div>

          <div class="card-footer">
            <div>
              ${hasDiscount ? `<div class="price-old">${formatRp(prod.max_bandrol)}</div>` : ""}
              <div class="price-now">${formatRp(prod.ready_min_price)}</div>
            </div>
            <button type="button" class="btn btn-gold btn-sm" data-action="quick-pick">
              ${prod.readyVariants.length > 1 ? "Pilih Varian" : "+ Keranjang"}
            </button>
          </div>
        </div>
      </article>
    `;
  }).join("");

  grid.querySelectorAll(".product-card").forEach((card) => {
    const induk = card.dataset.induk;
    const prod = slice.find((p) => p.barcode_induk === induk);
    if (!prod) return;

    card.querySelectorAll('[data-action="open-detail"]').forEach((el) => {
      el.addEventListener("click", () => openProductModal(prod));
    });

    card.querySelector('[data-action="quick-pick"]').addEventListener("click", () => {
      if (prod.readyVariants.length === 1 && prod.readyVariants[0].stok > 0) {
        addToCart(prod.readyVariants[0], 1, prod);
      } else {
        openProductModal(prod);
      }
    });
  });
}

/* ---------- Product Detail Modal ---------- */
function openProductModal(prod) {
  state.activeProduct = prod;
  const variants = prod.readyVariants.length > 0 ? prod.readyVariants : prod.variants;
  state.activeVariant = variants.find((v) => v.stok > 0) || variants[0];
  state.activeImageIndex = 0;

  $("pm-category").textContent = `${prod.kategori} • INDUK ${prod.barcode_induk}`;
  $("pm-title").textContent = prod.base_name;
  $("pm-qty").value = 1;

  renderModalVariantState();
  $("product-modal").classList.remove("hidden");
}

function renderModalVariantState() {
  const prod = state.activeProduct;
  const v = state.activeVariant;
  if (!prod || !v) return;

  const imgs = v.gambar.length > 0 ? v.gambar : prod.display_images;
  const gallery = imgs.length > 0 ? imgs : ["./assets/logo.jpg"];
  if (state.activeImageIndex >= gallery.length) state.activeImageIndex = 0;

  $("pm-main-img").src = gallery[state.activeImageIndex];
  $("pm-thumbs").innerHTML = gallery.map((url, idx) => `
    <button type="button" class="thumb-btn ${idx === state.activeImageIndex ? "is-active" : ""}" data-idx="${idx}" aria-label="Foto ${idx + 1}">
      <img src="${esc(url)}" alt="Thumbnail ${idx + 1}" onerror="this.src='./assets/logo.jpg'" />
    </button>
  `).join("");

  $("pm-thumbs").querySelectorAll(".thumb-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeImageIndex = Number(btn.dataset.idx);
      renderModalVariantState();
    });
  });

  $("pm-sku").textContent = `BARCODE VARIAN: ${v.barcode_varian} • ${v.nama_produk}`;
  $("pm-price-now").textContent = formatRp(v.harga_jual);

  const hasDisc = v.persentase_diskon > 0 && v.harga_bandrol > v.harga_jual;
  $("pm-price-old").textContent = hasDisc ? formatRp(v.harga_bandrol) : "";
  $("pm-discount-badge").textContent = `-${Math.round(v.persentase_diskon)}%`;
  $("pm-discount-badge").classList.toggle("hidden", !hasDisc);

  if (v.stok > 0) {
    $("pm-stock-status").textContent = `✅ Tersedia ${v.stok} ${v.satuan} (Siap Kirim)`;
    $("pm-stock-status").style.color = "var(--success)";
  } else {
    $("pm-stock-status").textContent = "❌ Stok Kosong";
    $("pm-stock-status").style.color = "var(--danger)";
  }

  const variants = prod.readyVariants.length > 0 ? prod.readyVariants : prod.variants;
  $("pm-variant-list").innerHTML = variants.map((item) => `
    <button
      type="button"
      class="variant-btn ${item.barcode_varian === v.barcode_varian ? "is-selected" : ""}"
      data-bc="${esc(item.barcode_varian)}"
      ${item.stok <= 0 ? "disabled" : ""}
    >
      <div style="font-weight:700;font-size:0.84rem;">${esc(item.variant_label)}</div>
      <div style="font-size:0.75rem;color:var(--text-muted);display:flex;justify-content:space-between;margin-top:3px;">
        <span>${formatRp(item.harga_jual)}</span>
        <span>Stok: ${item.stok}</span>
      </div>
    </button>
  `).join("");

  $("pm-variant-list").querySelectorAll(".variant-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const picked = variants.find((x) => x.barcode_varian === btn.dataset.bc);
      if (picked) {
        state.activeVariant = picked;
        state.activeImageIndex = 0;
        $("pm-qty").value = 1;
        renderModalVariantState();
      }
    });
  });

  const maxQty = Math.max(1, v.stok);
  const curQty = Math.min(maxQty, Math.max(1, parseInt($("pm-qty").value, 10) || 1));
  $("pm-qty").value = curQty;
  $("pm-qty").max = maxQty;
  $("btn-pm-add-cart").disabled = v.stok <= 0;
  $("btn-pm-direct-wa").disabled = v.stok <= 0;
}

/* ---------- Cart & WhatsApp Checkout ---------- */
function updateCartBadge() {
  const count = state.cart.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  $("cart-count").textContent = count;
}

function addToCart(variant, qty, parentProduct) {
  if (!variant || variant.stok <= 0) {
    showToast("Maaf, stok varian ini sedang kosong.");
    return;
  }
  const existing = state.cart.find((c) => c.barcode_varian === variant.barcode_varian);
  const nextQty = (existing ? existing.qty : 0) + qty;
  if (nextQty > variant.stok) {
    showToast(`Stok tersedia hanya ${variant.stok} ${variant.satuan}.`);
    return;
  }

  const image = variant.gambar[0] || parentProduct?.display_images?.[0] || "./assets/logo.jpg";
  if (existing) {
    existing.qty = nextQty;
    existing.max_stok = variant.stok;
    existing.harga = variant.harga_jual;
  } else {
    state.cart.push({
      barcode_induk: variant.barcode_induk,
      barcode_varian: variant.barcode_varian,
      nama_produk: variant.nama_produk,
      kategori: variant.kategori,
      satuan: variant.satuan,
      harga_bandrol: variant.harga_bandrol,
      harga: variant.harga_jual,
      max_stok: variant.stok,
      qty,
      image
    });
  }
  saveCart();
  showToast(`Ditambahkan ke keranjang: ${variant.nama_produk}`);
}

function renderCartDrawer() {
  const list = $("cart-items-list");
  const empty = $("cart-empty-msg");
  const formWrap = $("checkout-form-wrap");

  if (state.cart.length === 0) {
    list.innerHTML = "";
    empty.classList.remove("hidden");
    formWrap.classList.add("hidden");
    $("cart-total-savings").textContent = "Rp 0";
    $("cart-total-price").textContent = "Rp 0";
    $("btn-checkout-wa").disabled = true;
    return;
  }

  empty.classList.add("hidden");
  formWrap.classList.remove("hidden");
  $("btn-checkout-wa").disabled = false;

  let total = 0;
  let savings = 0;

  list.innerHTML = state.cart.map((item, idx) => {
    const sub = item.harga * item.qty;
    total += sub;
    if (item.harga_bandrol > item.harga) {
      savings += (item.harga_bandrol - item.harga) * item.qty;
    }
    return `
      <div class="cart-item">
        <img src="${esc(item.image || "./assets/logo.jpg")}" alt="${esc(item.nama_produk)}" onerror="this.src='./assets/logo.jpg'" />
        <div>
          <div style="font-weight:700;font-size:0.86rem;line-height:1.25;">${esc(item.nama_produk)}</div>
          <div style="font-family:var(--font-mono);font-size:0.72rem;color:var(--text-muted);margin:3px 0;">SKU: ${esc(item.barcode_varian)}</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;">
            <span class="price-now" style="font-size:0.94rem;">${formatRp(sub)}</span>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="btn btn-ghost btn-sm" data-cart-minus="${idx}" aria-label="Kurangi">−</button>
              <span style="font-family:var(--font-mono);font-size:0.84rem;min-width:20px;text-align:center;">${item.qty}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-cart-plus="${idx}" aria-label="Tambah">+</button>
              <button type="button" class="btn btn-danger btn-sm" data-cart-del="${idx}" aria-label="Hapus">🗑</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join("");

  $("cart-total-savings").textContent = formatRp(savings);
  $("cart-total-price").textContent = formatRp(total);
  updateJntPreview();

  list.querySelectorAll("[data-cart-minus]").forEach((b) => {
    b.addEventListener("click", () => {
      const i = Number(b.dataset.cartMinus);
      if (state.cart[i].qty > 1) state.cart[i].qty--;
      else state.cart.splice(i, 1);
      saveCart();
      renderCartDrawer();
    });
  });

  list.querySelectorAll("[data-cart-plus]").forEach((b) => {
    b.addEventListener("click", () => {
      const i = Number(b.dataset.cartPlus);
      const it = state.cart[i];
      if (it.qty >= it.max_stok) {
        showToast(`Maksimal stok tersedia: ${it.max_stok}`);
        return;
      }
      it.qty++;
      saveCart();
      renderCartDrawer();
    });
  });

  list.querySelectorAll("[data-cart-del]").forEach((b) => {
    b.addEventListener("click", () => {
      state.cart.splice(Number(b.dataset.cartDel), 1);
      saveCart();
      renderCartDrawer();
    });
  });
}

function getSelectedOptionText(selectEl) {
  if (!selectEl || selectEl.selectedIndex < 0) return "";
  const opt = selectEl.options[selectEl.selectedIndex];
  return opt && opt.value ? opt.textContent.trim() : "";
}

function getSelectedRegionData() {
  const provinsi = getSelectedOptionText($("co-provinsi"));
  const kota = getSelectedOptionText($("co-kota"));
  const kecamatan = getSelectedOptionText($("co-kecamatan"));
  const kelurahan = getSelectedOptionText($("co-kelurahan"));
  return { provinsi, kota, kecamatan, kelurahan };
}

function updateJntPreview() {
  const totalQty = state.cart.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  const weightGr = Math.max(350, totalQty * 350);
  const weightEl = $("co-jnt-weight");
  if (weightEl) {
    weightEl.textContent = weightGr >= 1000
      ? `${(weightGr / 1000).toFixed(2).replace(/\.00$/, "")} kg (${weightGr} gr)`
      : `${weightGr} gr`;
  }

  const destEl = $("co-jnt-dest");
  if (destEl) {
    const r = getSelectedRegionData();
    const parts = [r.kelurahan, r.kecamatan, r.kota, r.provinsi].filter(Boolean);
    destEl.textContent = parts.length > 0 ? parts.join(", ") : "Pilih wilayah tujuan di atas";
  }
}

function setSelectOptions(selectEl, placeholder, items) {
  selectEl.innerHTML = `<option value="">${esc(placeholder)}</option>` +
    items.map((it) => `<option value="${esc(it.id)}">${esc(it.name)}</option>`).join("");
  selectEl.disabled = items.length === 0;
}

let regionsLoaded = false;
async function ensureProvincesLoaded() {
  if (regionsLoaded) return;
  const provEl = $("co-provinsi");
  try {
    const list = await fetchProvinces();
    setSelectOptions(provEl, "-- Pilih Provinsi --", list);
    regionsLoaded = true;
  } catch {
    provEl.innerHTML = '<option value="">Gagal memuat provinsi (refresh halaman)</option>';
  }
}

async function sendWhatsAppOrder(items, customer = null) {
  const waNumber = String(state.config.WHATSAPP_NUMBER || "6287779956060").replace(/\D/g, "");
  const orderId = "AQ-" + new Date().toISOString().slice(2, 10).replaceAll("-", "") + "-" + Math.floor(100 + Math.random() * 900);

  let total = 0;
  let totalQty = 0;
  const lines = items.map((it, idx) => {
    const sub = it.harga * it.qty;
    total += sub;
    totalQty += it.qty;
    return `${idx + 1}. *${it.nama_produk}*\n   • Kode: ${it.barcode_varian}\n   • Qty: ${it.qty} x ${formatRp(it.harga)} = *${formatRp(sub)}*`;
  }).join("\n\n");

  let message =
    `Halo Admin *${state.config.STORE_NAME || "AQILA STOREPWK"}* 👋\n` +
    `Saya ingin memesan produk berikut:\n\n` +
    `🧾 *No. Order:* ${orderId}\n\n` +
    `${lines}\n\n` +
    `📦 *Total Item:* ${totalQty} pcs\n` +
    `💰 *Total Produk:* *${formatRp(total)}*\n`;

  if (customer) {
    message +=
      `\n👤 *Data Pemesan:*\n` +
      `• Nama: ${customer.name}\n` +
      `• No. WA: ${customer.phone}\n` +
      `• Kel/Desa: ${customer.kelurahan}\n` +
      `• Kecamatan: ${customer.kecamatan}\n` +
      `• Kab/Kota: ${customer.kota}\n` +
      `• Provinsi: ${customer.provinsi}\n` +
      `• Detail Alamat: ${customer.address}\n` +
      `\n🚚 *Ekspedisi:* ${JNT_ORIGIN.kurir}\n` +
      `• Asal Kirim: ${JNT_ORIGIN.label}\n`;
  }

  message += `\nMohon info konfirmasi ketersediaan & total ongkir J&T Express + total pembayaran. Terima kasih!`;

  // Catat ke Google Sheet PESANAN_ONLINE jika Apps Script tersedia
  if (String(state.config.APPS_SCRIPT_URL || "").trim()) {
    try {
      await recordOrderToSheet(state.config, {
        orderId,
        customerName: customer?.name || "Order Langsung WA",
        customerPhone: customer?.phone || "-",
        customerNote: customer
          ? `${JNT_ORIGIN.kurir} | ${customer.address}, Kel. ${customer.kelurahan}, Kec. ${customer.kecamatan}, ${customer.kota}, ${customer.provinsi}`
          : "Direct WhatsApp Product Modal",
        deductStock: Boolean(state.config.AUTO_DEDUCT_STOCK_ON_ORDER),
        items
      });
    } catch {
      // Tetap lanjut buka WhatsApp walau pencatatan sheet gagal
    }
  }

  const waUrl = `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}`;
  window.open(waUrl, "_blank", "noopener");
  return waUrl;
}

/* ---------- Settings & Admin Stock/Photo Modal ---------- */
function openSettingsModal(initialTab = "connection") {
  $("cfg-wa-number").value = state.config.WHATSAPP_NUMBER || "6287779956060";
  $("cfg-sheet-id").value = state.config.GOOGLE_SHEET_ID || "";
  $("cfg-sheet-name").value = state.config.GOOGLE_SHEET_NAME || "Sheet1";
  $("cfg-script-url").value = state.config.APPS_SCRIPT_URL || "";
  $("cfg-min-stock").value = String(getMinStockThreshold());
  $("cfg-sync-sec").value = String(state.config.AUTO_SYNC_SECONDS ?? 120);
  $("cfg-auto-deduct").checked = Boolean(state.config.AUTO_DEDUCT_STOCK_ON_ORDER);
  if (!$("adm-pin").value) {
    $("adm-pin").value = sessionStorage.getItem(ADMIN_PIN_SESSION_KEY) || "";
  }

  switchSettingsTab(initialTab);
  renderAdminSearchResults();
  $("settings-modal").classList.remove("hidden");
}

function switchSettingsTab(tab) {
  const isConn = tab === "connection";
  $("tab-panel-connection").classList.toggle("hidden", !isConn);
  $("tab-panel-admin-edit").classList.toggle("hidden", isConn);
  $("tab-btn-connection").className = isConn ? "btn btn-gold btn-sm" : "btn btn-ghost btn-sm";
  $("tab-btn-admin-edit").className = !isConn ? "btn btn-gold btn-sm" : "btn btn-ghost btn-sm";
}

let adminSearchTimer = null;
async function renderAdminSearchResults() {
  const container = $("adm-search-results");
  if (!container) return;
  const q = ($("adm-search").value || "").trim();
  const qLower = q.toLowerCase();

  let matches = state.rawVariants
    .filter((v) => !qLower || v.nama_produk.toLowerCase().includes(qLower) || v.barcode_varian.toLowerCase().includes(qLower) || v.barcode_induk.toLowerCase().includes(qLower))
    .slice(0, 20);

  if (String(state.config.APPS_SCRIPT_URL || "").trim() && q.length >= 2) {
    clearTimeout(adminSearchTimer);
    adminSearchTimer = setTimeout(async () => {
      try {
        const remoteMatches = await searchVariantsRemote(state.config, q);
        if (remoteMatches && remoteMatches.length > 0) {
          drawAdminResults(container, remoteMatches);
        }
      } catch {
        // fallback ke hasil lokal
      }
    }, 280);
  }

  drawAdminResults(container, matches);
}

function drawAdminResults(container, matches) {

  container.innerHTML = matches.map((v) => `
    <button type="button" class="variant-btn" data-adm-bc="${esc(v.barcode_varian)}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
      <div>
        <div style="font-weight:700;font-size:0.84rem;">${esc(v.nama_produk)}</div>
        <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--text-muted);">${esc(v.barcode_varian)} • ${esc(v.kategori)}</div>
      </div>
      <div style="text-align:right;white-space:nowrap;">
        <div style="font-weight:700;color:${v.stok > 0 ? "var(--success)" : "var(--danger)"};font-size:0.82rem;">Stok: ${v.stok}</div>
        <div style="font-size:0.74rem;color:var(--text-muted);">📷 ${v.gambar?.length || 0} foto</div>
      </div>
    </button>
  `).join("");

  container.querySelectorAll("[data-adm-bc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = matches.find((v) => v.barcode_varian === btn.dataset.admBc)
        || state.rawVariants.find((v) => v.barcode_varian === btn.dataset.admBc);
      if (target) populateAdminEditForm(target);
    });
  });
}

function populateAdminEditForm(variant) {
  state.editingVariant = variant;
  $("adm-edit-form").classList.remove("hidden");
  $("adm-form-title").textContent = variant.nama_produk;
  $("adm-form-sku").textContent = `BARCODE_INDUK: ${variant.barcode_induk} | BARCODE_VARIAN: ${variant.barcode_varian}`;
  $("adm-stok").value = variant.stok;
  $("adm-bandrol").value = variant.harga_bandrol;
  $("adm-diskon").value = variant.persentase_diskon;
  $("adm-jual").value = variant.harga_jual;

  const photoContainer = $("adm-photo-inputs");
  const imgs = Array.isArray(variant.gambar) ? variant.gambar : [];
  photoContainer.innerHTML = [0, 1, 2, 3, 4, 5].map((i) => {
    const val = imgs[i] || "";
    const preview = isValidImageUrl(val) ? val : "./assets/logo.jpg";
    return `
      <div class="photo-row-preview">
        <img id="adm-img-prev-${i}" src="${esc(preview)}" alt="Preview ${i + 1}" onerror="this.src='./assets/logo.jpg'" />
        <input id="adm-img-url-${i}" class="input" placeholder="Link GAMBAR_${i + 1} (https://...)" value="${esc(val)}" />
      </div>
    `;
  }).join("");

  for (let i = 0; i < 6; i++) {
    $(`adm-img-url-${i}`).addEventListener("input", (e) => {
      const u = e.target.value.trim();
      $(`adm-img-prev-${i}`).src = isValidImageUrl(u) ? u : "./assets/logo.jpg";
    });
  }
}

function setupAutoSync() {
  if (state.syncTimer) clearInterval(state.syncTimer);
  const sec = Number(state.config.AUTO_SYNC_SECONDS) || 0;
  const hasRemote = Boolean(
    String(state.config.APPS_SCRIPT_URL || "").trim() ||
    String(state.config.GOOGLE_SHEET_ID || "").trim()
  );
  if (sec >= 15 && hasRemote) {
    state.syncTimer = setInterval(() => loadCatalog(true), sec * 1000);
  }
}

function bindEvents() {
  $("search-input").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    state.page = 1;
    applyFilters();
  });

  $("sort-select").addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    state.page = 1;
    applyFilters();
  });

  $("btn-filter-discount").addEventListener("click", (e) => {
    state.discountOnly = !state.discountOnly;
    e.currentTarget.classList.toggle("is-active", state.discountOnly);
    e.currentTarget.setAttribute("aria-pressed", String(state.discountOnly));
    state.page = 1;
    applyFilters();
  });

  $("btn-min-stock-toggle").addEventListener("click", (e) => {
    state.onlyAvailable = !state.onlyAvailable;
    e.currentTarget.classList.toggle("is-active", state.onlyAvailable);
    e.currentTarget.setAttribute("aria-pressed", String(state.onlyAvailable));
    e.currentTarget.textContent = state.onlyAvailable ? "✅ Hanya Stok Ready" : "👁 Semua (Termasuk 0)";
    state.page = 1;
    applyFilters();
  });

  $("btn-reset-filter").addEventListener("click", () => {
    state.selectedCategory = "SEMUA";
    state.searchQuery = "";
    state.discountOnly = false;
    state.onlyAvailable = true;
    $("search-input").value = "";
    $("btn-filter-discount").classList.remove("is-active");
    $("btn-min-stock-toggle").classList.add("is-active");
    $("btn-min-stock-toggle").textContent = "✅ Hanya Stok Ready";
    state.page = 1;
    renderCategoryChips();
    applyFilters();
  });

  $("btn-prev-page").addEventListener("click", () => {
    if (state.page > 1) {
      state.page--;
      renderProductGrid();
      window.scrollTo({ top: 320, behavior: "smooth" });
    }
  });

  $("btn-next-page").addEventListener("click", () => {
    state.page++;
    renderProductGrid();
    window.scrollTo({ top: 320, behavior: "smooth" });
  });

  $("btn-sync-now").addEventListener("click", () => loadCatalog(true));

  // Product modal
  $("btn-close-product-modal").addEventListener("click", () => $("product-modal").classList.add("hidden"));
  $("product-modal").addEventListener("click", (e) => {
    if (e.target === $("product-modal")) $("product-modal").classList.add("hidden");
  });

  $("pm-qty-minus").addEventListener("click", () => {
    const q = Math.max(1, (parseInt($("pm-qty").value, 10) || 1) - 1);
    $("pm-qty").value = q;
  });
  $("pm-qty-plus").addEventListener("click", () => {
    const max = state.activeVariant?.stok || 1;
    const q = Math.min(max, (parseInt($("pm-qty").value, 10) || 1) + 1);
    $("pm-qty").value = q;
  });

  $("btn-pm-add-cart").addEventListener("click", () => {
    const qty = Math.max(1, parseInt($("pm-qty").value, 10) || 1);
    addToCart(state.activeVariant, qty, state.activeProduct);
    $("product-modal").classList.add("hidden");
  });

  $("btn-pm-direct-wa").addEventListener("click", async () => {
    const v = state.activeVariant;
    if (!v || v.stok <= 0) return;
    const qty = Math.min(v.stok, Math.max(1, parseInt($("pm-qty").value, 10) || 1));
    await sendWhatsAppOrder([{
      barcode_induk: v.barcode_induk,
      barcode_varian: v.barcode_varian,
      nama_produk: v.nama_produk,
      harga: v.harga_jual,
      qty
    }]);
  });

  $("btn-pm-share").addEventListener("click", () => {
    const prod = state.activeProduct;
    if (!prod) return;
    const shareUrl = getCustomerStoreUrl(prod.barcode_induk);
    shareLink(prod.base_name, `Cek ${prod.base_name} di AQILA STOREPWK`, shareUrl);
  });

  $("btn-share-store").addEventListener("click", () => {
    const shareUrl = getCustomerStoreUrl();
    shareLink("AQILA STOREPWK — Toko Online Resmi", "Belanja produk ready AQILA STOREPWK & pesan via WhatsApp:", shareUrl);
  });

  // Cart drawer & Cascade Wilayah Indonesia + Cek Ongkir J&T Express
  $("btn-open-cart").addEventListener("click", () => {
    renderCartDrawer();
    ensureProvincesLoaded();
    $("cart-drawer").classList.remove("hidden");
  });
  $("btn-close-cart").addEventListener("click", () => $("cart-drawer").classList.add("hidden"));
  $("cart-drawer").addEventListener("click", (e) => {
    if (e.target === $("cart-drawer")) $("cart-drawer").classList.add("hidden");
  });

  $("co-provinsi").addEventListener("change", async (e) => {
    const provId = e.target.value;
    setSelectOptions($("co-kota"), provId ? "Memuat Kab/Kota..." : "Pilih Provinsi terlebih dahulu", []);
    setSelectOptions($("co-kecamatan"), "Pilih Kab/Kota terlebih dahulu", []);
    setSelectOptions($("co-kelurahan"), "Pilih Kecamatan terlebih dahulu", []);
    updateJntPreview();
    if (!provId) return;
    try {
      const regs = await fetchRegencies(provId);
      setSelectOptions($("co-kota"), "-- Pilih Kabupaten / Kota --", regs);
    } catch {
      setSelectOptions($("co-kota"), "Gagal memuat Kab/Kota", []);
    }
  });

  $("co-kota").addEventListener("change", async (e) => {
    const regId = e.target.value;
    setSelectOptions($("co-kecamatan"), regId ? "Memuat Kecamatan..." : "Pilih Kab/Kota terlebih dahulu", []);
    setSelectOptions($("co-kelurahan"), "Pilih Kecamatan terlebih dahulu", []);
    updateJntPreview();
    if (!regId) return;
    try {
      const dists = await fetchDistricts(regId);
      setSelectOptions($("co-kecamatan"), "-- Pilih Kecamatan --", dists);
    } catch {
      setSelectOptions($("co-kecamatan"), "Gagal memuat Kecamatan", []);
    }
  });

  $("co-kecamatan").addEventListener("change", async (e) => {
    const distId = e.target.value;
    setSelectOptions($("co-kelurahan"), distId ? "Memuat Kel/Desa..." : "Pilih Kecamatan terlebih dahulu", []);
    updateJntPreview();
    if (!distId) return;
    try {
      const vils = await fetchVillages(distId);
      setSelectOptions($("co-kelurahan"), "-- Pilih Kelurahan / Desa --", vils);
    } catch {
      setSelectOptions($("co-kelurahan"), "Gagal memuat Kel/Desa", []);
    }
  });

  $("co-kelurahan").addEventListener("change", updateJntPreview);

  $("btn-cek-ongkir-jnt").addEventListener("click", async () => {
    const reg = getSelectedRegionData();
    const destLabel = [reg.kecamatan, reg.kota, reg.provinsi].filter(Boolean).join(", ");
    const clipText = destLabel
      ? `Asal: ${JNT_ORIGIN.kecamatan}, ${JNT_ORIGIN.kabupaten} | Tujuan: ${destLabel}`
      : `Asal: ${JNT_ORIGIN.kecamatan}, ${JNT_ORIGIN.kabupaten}`;
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(clipText);
      showToast("Info Asal (Purwakarta) & Tujuan disalin. Membuka web J&T Express...");
    } catch {
      showToast("Membuka halaman Cek Ongkir resmi J&T Express...");
    }
    window.open(JNT_ORIGIN.ratesUrl, "_blank", "noopener");
  });

  $("btn-clear-cart").addEventListener("click", () => {
    state.cart = [];
    saveCart();
    renderCartDrawer();
  });

  $("btn-checkout-wa").addEventListener("click", async () => {
    if (state.cart.length === 0) return;
    const name = $("co-name").value.trim();
    const phone = $("co-phone").value.trim();
    const region = getSelectedRegionData();
    const address = $("co-address").value.trim();

    if (!name || !phone) {
      showToast("Mohon isi Nama Penerima dan No. WhatsApp terlebih dahulu.");
      $("co-name").focus();
      return;
    }
    if (!region.provinsi || !region.kota || !region.kecamatan || !region.kelurahan) {
      showToast("Mohon pilih Provinsi, Kab/Kota, Kecamatan, dan Kel/Desa tujuan.");
      return;
    }
    if (!address) {
      showToast("Mohon isi Detail Alamat pengiriman (jalan, no. rumah, patokan).");
      $("co-address").focus();
      return;
    }

    await sendWhatsAppOrder(state.cart, {
      name,
      phone,
      ...region,
      address
    });
    showToast("Mengarahkan ke WhatsApp Admin...");
  });

  // Settings & Admin (terproteksi password)
  $("btn-open-settings").addEventListener("click", () => requestAdminAccess("connection"));
  $("btn-footer-admin").addEventListener("click", () => requestAdminAccess("connection"));
  $("btn-lock-admin").addEventListener("click", lockAdminSession);
  $("btn-close-settings").addEventListener("click", () => $("settings-modal").classList.add("hidden"));

  $("btn-close-admin-login").addEventListener("click", () => $("admin-login-modal").classList.add("hidden"));
  $("admin-login-modal").addEventListener("click", (e) => {
    if (e.target === $("admin-login-modal")) $("admin-login-modal").classList.add("hidden");
  });
  $("btn-toggle-pw").addEventListener("click", () => {
    const inp = $("admin-login-password");
    inp.type = inp.type === "password" ? "text" : "password";
  });
  $("admin-login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = $("admin-login-password").value;
    try {
      const hash = await sha256Hex(entered);
      const expected = getExpectedAdminHash();
      if (hash === expected) {
        sessionStorage.setItem(ADMIN_SESSION_KEY, expected);
        sessionStorage.setItem(ADMIN_PIN_SESSION_KEY, entered);
        $("admin-login-error").classList.add("hidden");
        $("admin-login-modal").classList.add("hidden");
        if (!$("adm-pin").value) $("adm-pin").value = entered;
        openSettingsModal(pendingAdminTab);
        showToast("Berhasil masuk Panel Admin.");
      } else {
        $("admin-login-error").classList.remove("hidden");
        $("admin-login-password").select();
      }
    } catch {
      showToast("Browser tidak mendukung verifikasi WebCrypto.");
    }
  });
  $("settings-modal").addEventListener("click", (e) => {
    if (e.target === $("settings-modal")) $("settings-modal").classList.add("hidden");
  });

  $("tab-btn-connection").addEventListener("click", () => switchSettingsTab("connection"));
  $("tab-btn-admin-edit").addEventListener("click", () => switchSettingsTab("admin"));

  $("btn-save-config").addEventListener("click", async () => {
    const next = {
      ...state.config,
      WHATSAPP_NUMBER: $("cfg-wa-number").value.trim() || "6287779956060",
      GOOGLE_SHEET_ID: $("cfg-sheet-id").value.trim(),
      GOOGLE_SHEET_NAME: $("cfg-sheet-name").value.trim() || "Sheet1",
      APPS_SCRIPT_URL: $("cfg-script-url").value.trim(),
      minStockThreshold: Number($("cfg-min-stock").value) || 1,
      AUTO_SYNC_SECONDS: Math.max(0, Number($("cfg-sync-sec").value) || 0),
      AUTO_DEDUCT_STOCK_ON_ORDER: $("cfg-auto-deduct").checked
    };
    saveConfig(next);
    updateBrandLinks();
    setupAutoSync();
    await loadCatalog(true);
    showToast("Pengaturan tersimpan & katalog diperbarui.");
  });

  $("btn-test-connection").addEventListener("click", async () => {
    const statusEl = $("cfg-test-status");
    statusEl.classList.remove("hidden");
    statusEl.textContent = "⏳ Menguji koneksi ke Google Spreadsheet...";
    const draftCfg = {
      ...state.config,
      GOOGLE_SHEET_ID: $("cfg-sheet-id").value.trim(),
      GOOGLE_SHEET_NAME: $("cfg-sheet-name").value.trim() || "Sheet1",
      APPS_SCRIPT_URL: $("cfg-script-url").value.trim()
    };
    try {
      const res = await fetchFromGoogleSpreadsheet(draftCfg, true);
      if (!res) {
        statusEl.textContent = "ℹ Belum ada Link Sheet atau URL Apps Script yang diisi. Saat ini memakai database Excel bawaan.";
        return;
      }
      const readyCount = res.rawItems.filter((x) => Number(x.stok) > 0).length;
      statusEl.textContent = `✅ Terhubung (${res.sourceLabel})! Ditemukan ${res.rawItems.length} baris varian (${readyCount} varian stok ready). Klik Simpan & Sinkronkan Sekarang untuk menerapkan.`;
    } catch (err) {
      statusEl.textContent = `❌ Gagal terhubung: ${err.message}`;
    }
  });

  $("btn-reset-config").addEventListener("click", async () => {
    localStorage.removeItem(CONFIG_KEY);
    localStorage.removeItem(CACHE_KEY);
    state.config = { ...DEFAULT_CONFIG, minStockThreshold: 1 };
    updateBrandLinks();
    openSettingsModal("connection");
    await loadCatalog(false);
    showToast("Pengaturan dikembalikan ke default.");
  });

  const recalcSellingPrice = () => {
    const bandrol = Math.max(0, Number($("adm-bandrol").value) || 0);
    const disc = Math.min(100, Math.max(0, Number($("adm-diskon").value) || 0));
    if (bandrol > 0) {
      $("adm-jual").value = Math.round(bandrol * (1 - disc / 100));
    }
  };
  $("adm-bandrol").addEventListener("input", recalcSellingPrice);
  $("adm-diskon").addEventListener("input", recalcSellingPrice);

  $("adm-search").addEventListener("input", renderAdminSearchResults);

  $("adm-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = state.editingVariant;
    if (!v) return;

    const gambar = [];
    for (let i = 0; i < 6; i++) {
      const u = $(`adm-img-url-${i}`).value.trim();
      if (u) gambar.push(u);
    }

    const updatedPayload = {
      barcode_induk: v.barcode_induk,
      barcode_varian: v.barcode_varian,
      nama_produk: v.nama_produk,
      kategori: v.kategori,
      satuan: v.satuan,
      stok: Math.max(0, parseInt($("adm-stok").value, 10) || 0),
      harga_bandrol: Math.max(0, Number($("adm-bandrol").value) || 0),
      persentase_diskon: Math.max(0, Number($("adm-diskon").value) || 0),
      harga_jual: Math.max(0, Number($("adm-jual").value) || 0),
      gambar,
      pin: $("adm-pin").value.trim()
    };

    try {
      if (String(state.config.APPS_SCRIPT_URL || "").trim()) {
        await updateVariantToSheet(state.config, updatedPayload);
        showToast("Berhasil disimpan langsung ke Google Spreadsheet!");
      } else {
        showToast("Tersimpan di preview lokal (Isi URL Apps Script agar tersimpan ke Google Sheet).");
      }

      // Perbarui langsung di state agar efek stok 0 / link foto terlihat instan!
      const idx = state.rawVariants.findIndex((x) => x.barcode_varian === v.barcode_varian);
      if (idx >= 0) {
        state.rawVariants[idx] = { ...state.rawVariants[idx], ...updatedPayload };
      } else {
        state.rawVariants.push(updatedPayload);
      }
      rebuildCatalog(state.rawVariants, "Diperbarui dari Panel Admin", new Date().toISOString());
    } catch (err) {
      showToast(`Gagal simpan ke Sheet: ${err.message}`);
    }
  });

  // Esc menutup modal
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      $("product-modal").classList.add("hidden");
      $("cart-drawer").classList.add("hidden");
      $("settings-modal").classList.add("hidden");
      $("admin-login-modal").classList.add("hidden");
    }
  });
}

async function init() {
  applyAdminVisibility();
  updateBrandLinks();
  updateCartBadge();
  bindEvents();
  await loadCatalog(false);
  applyDeepLinkParams();
  if (new URLSearchParams(window.location.search).get("admin") === "1") {
    requestAdminAccess("connection");
  }
  setupAutoSync();
}

init();
