/**
 * Layanan Data Wilayah Administratif Indonesia (Provinsi, Kab/Kota, Kecamatan, Kel/Desa)
 * Menggunakan mirror publik CORS-enabled (emsifa.github.io & www.emsifa.com) dengan cache lokal.
 */

const BASES = [
  "https://emsifa.github.io/api-wilayah-indonesia/api",
  "https://www.emsifa.com/api-wilayah-indonesia/api"
];

const cache = new Map();

async function fetchJsonWithMirror(relativePath) {
  if (cache.has(relativePath)) return cache.get(relativePath);

  let lastErr = null;
  for (const base of BASES) {
    try {
      const res = await fetch(`${base}/${relativePath}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
  return fetchJsonWithMirror("provinces.json");
}

export function fetchRegencies(provinceId) {
  return fetchJsonWithMirror(`regencies/${encodeURIComponent(provinceId)}.json`);
}

export function fetchDistricts(regencyId) {
  return fetchJsonWithMirror(`districts/${encodeURIComponent(regencyId)}.json`);
}

export function fetchVillages(districtId) {
  return fetchJsonWithMirror(`villages/${encodeURIComponent(districtId)}.json`);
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
