/**
 * Cloudflare Pages Worker (_worker.js) — AQILA STOREPWK Proxy API
 * Menyamarkan backend database & wilayah agar tidak terlihat langsung di browser customer:
 *  - GET  /api/catalog            -> Proxy katalog stok ready
 *  - GET  /api/search?q=...       -> Proxy pencarian varian admin
 *  - POST /api/order              -> Proxy pencatatan order WhatsApp
 *  - POST /api/admin/update       -> Proxy update stok & 6 link foto (dengan PIN)
 *  - GET  /api/regions/*          -> Proxy wilayah Indonesia (same-origin, tanpa CORS error)
 *
 * Environment Variables / Secrets di Cloudflare Pages:
 *  - APPS_SCRIPT_URL : URL Web App (/exec) backend katalog
 *  - GOOGLE_SHEET_ID : ID spreadsheet cadangan (opsional)
 *  - GOOGLE_SHEET_NAME : Nama tab sheet (default: Sheet1)
 */

const REGION_PATH_RE = /^(provinces\.json|(regencies|districts|villages)\/[0-9]{1,12}\.json)$/;
const REGION_UPSTREAMS = [
  "https://emsifa.github.io/api-wilayah-indonesia/api",
  "https://www.emsifa.com/api-wilayah-indonesia/api"
];

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders
    }
  });
}

async function handleCatalog(request, env, url) {
  const scriptUrl = String(env.APPS_SCRIPT_URL || "").trim();
  const forceRefresh = url.searchParams.get("refresh") === "1";

  if (!scriptUrl) {
    return jsonResponse(
      { ok: false, error: "APPS_SCRIPT_URL belum diatur di Environment Variables Cloudflare Pages." },
      503,
      { "Cache-Control": "no-store" }
    );
  }

  const sep = scriptUrl.includes("?") ? "&" : "?";
  const target = `${scriptUrl}${sep}action=getCatalog${forceRefresh ? "&refresh=1" : ""}`;
  const res = await fetch(target, {
    method: "GET",
    cf: forceRefresh ? { cacheTtl: 0 } : { cacheEverything: true, cacheTtl: 30 }
  });

  if (!res.ok) {
    return jsonResponse({ ok: false, error: `Upstream catalog HTTP ${res.status}` }, 502, {
      "Cache-Control": "no-store"
    });
  }

  const data = await res.json();
  return jsonResponse(
    {
      ok: Boolean(data.ok),
      updatedAt: data.updatedAt || new Date().toISOString(),
      totalVariants: data.totalVariants || 0,
      hiddenEmptyCount: data.hiddenEmptyCount,
      items: Array.isArray(data.items) ? data.items : [],
      error: data.error
    },
    data.ok ? 200 : 502,
    {
      "Cache-Control": forceRefresh ? "no-store" : "public, max-age=30, s-maxage=30"
    }
  );
}

async function handleSearch(env, url) {
  const scriptUrl = String(env.APPS_SCRIPT_URL || "").trim();
  if (!scriptUrl) {
    return jsonResponse({ ok: false, error: "APPS_SCRIPT_URL belum diatur." }, 503);
  }
  const q = url.searchParams.get("q") || "";
  const limit = Math.min(50, Math.max(5, parseInt(url.searchParams.get("limit") || "25", 10) || 25));
  const sep = scriptUrl.includes("?") ? "&" : "?";
  const res = await fetch(`${scriptUrl}${sep}action=searchVariants&q=${encodeURIComponent(q)}&limit=${limit}`);
  if (!res.ok) {
    return jsonResponse({ ok: false, error: `Search HTTP ${res.status}` }, 502);
  }
  const data = await res.json();
  return jsonResponse(data, 200, { "Cache-Control": "no-store" });
}

async function handleUpstreamPost(request, env, actionName) {
  const scriptUrl = String(env.APPS_SCRIPT_URL || "").trim();
  if (!scriptUrl) {
    return jsonResponse({ ok: false, error: "APPS_SCRIPT_URL belum diatur." }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Payload JSON tidak valid." }, 400);
  }

  const upstreamRes = await fetch(scriptUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...body, action: actionName })
  });

  if (!upstreamRes.ok) {
    return jsonResponse({ ok: false, error: `Upstream POST HTTP ${upstreamRes.status}` }, 502);
  }
  const data = await upstreamRes.json();
  return jsonResponse(data, data.ok ? 200 : 400, { "Cache-Control": "no-store" });
}

async function handleRegions(subPath) {
  if (!REGION_PATH_RE.test(subPath)) {
    return jsonResponse({ ok: false, error: "Path wilayah tidak valid." }, 400);
  }

  for (const base of REGION_UPSTREAMS) {
    try {
      const res = await fetch(`${base}/${subPath}`, {
        cf: { cacheEverything: true, cacheTtl: 86400 }
      });
      if (!res.ok) continue;
      const body = await res.text();
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=86400, s-maxage=86400"
        }
      });
    } catch {
      // try next mirror
    }
  }
  return jsonResponse({ ok: false, error: "Gagal mengambil data wilayah." }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/health" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        configured: Boolean(String(env.APPS_SCRIPT_URL || "").trim()),
        timestamp: new Date().toISOString()
      });
    }

    if (pathname === "/api/catalog" && request.method === "GET") {
      return handleCatalog(request, env, url);
    }

    if (pathname === "/api/search" && request.method === "GET") {
      return handleSearch(env, url);
    }

    if (pathname === "/api/order" && request.method === "POST") {
      return handleUpstreamPost(request, env, "createOrder");
    }

    if (pathname === "/api/admin/update" && request.method === "POST") {
      return handleUpstreamPost(request, env, "updateVariant");
    }

    if (pathname.startsWith("/api/regions/") && request.method === "GET") {
      return handleRegions(pathname.slice("/api/regions/".length));
    }

    if (pathname.startsWith("/api/")) {
      return jsonResponse({ ok: false, error: "Endpoint tidak ditemukan." }, 404);
    }

    return env.ASSETS.fetch(request);
  }
};
