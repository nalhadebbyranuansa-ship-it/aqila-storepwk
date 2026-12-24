/**
 * Layanan Data Wilayah Administratif Indonesia (Provinsi, Kab/Kota, Kecamatan, Kel/Desa)
 * Mengutamakan endpoint same-origin (/api/regions/*) di Cloudflare Pages agar bebas CORS & menyembunyikan sumber upstream.
 */

const DIRECT_FALLBACK_BASE = "https://emsifa.github.io/api-wilayah-indonesia/api";
const cache = new Map();

async function fetchJsonWithProxy(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath);

  const candidates = [];
  if (window.location.protocol.startsWith("http")) {
    candidates.push(`/api/regions/${relativePath}`);
  }
  candidates.push(`${DIRECT_FALLBACK_BASE}/${relativePath}`);

  let lastErr = null;
  for (const url of candidates) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ctype = res.headers.get("content-type") || "";
      if (!ctype.includes("application/json")) {
        const txt = await res.text();
        if (txt.trim().startsWith("<")) throw new Error("Non-JSON response");
        const parsed = JSON.parse(txt);
        if (!Array.isArray(parsed)) throw new Error("Format wilayah tidak valid");
        const sorted = [...parsed].sort((a, b) => a.name.localeCompare(b.name, "id"));
        cache.set(relativePath, sorted);
        return sorted;
      }
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error("Format wilayah tidak valid");
      const sorted = [...data].sort((a, b) => a.name.localeCompare(b.name, "id"));
      cache.set(relativePath, sorted);
      return sorted;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("Gagal memuat data wilayah Indonesia");
}

export function fetchProvinces() {
  return fetchJsonWithProxy("provinces.json");
}

export function fetchRegencies(provinceId) {
  return fetchJsonWithProxy(`regencies/${encodeURIComponent(provinceId)}.json`);
}

export function fetchDistricts(regencyId) {
  return fetchJsonWithProxy(`districts/${encodeURIComponent(regencyId)}.json`);
}

export function fetchVillages(districtId) {
  return fetchJsonWithProxy(`villages/${encodeURIComponent(districtId)}.json`);
}

export const JNT_ORIGIN = {
  kurir: "J&T Express (EZ / Reguler)",
  kelurahan: "PURWAMEKAR",
  kecamatan: "PURWAKARTA",
  kabupaten: "KABUPATEN PURWAKARTA",
  provinsi: "JAWA BARAT",
  label: "Kel. Purwamekar, Kec. Purwakarta, Kab. Purwakarta, Provinsi Jawa Barat",
  ratesUrl: "https://www.jet.co.id/rates"
};
