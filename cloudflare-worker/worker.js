/**
 * Stateless allowlisted Cloudflare Worker proxy for PRTS 顶号哨兵 PWA.
 * Zero storage, zero database, zero credential logging.
 */

const ALLOWED_SKLAND_HEADERS = ["cred", "sign", "platform", "timestamp", "did", "vname"];

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, cred, sign, platform, timestamp, dId, vName",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
}

function extractSklandHeaders(requestHeaders) {
  const out = {};
  for (const key of ALLOWED_SKLAND_HEADERS) {
    const val = requestHeaders.get(key);
    if (val !== null) {
      const canonical = key === "did" ? "dId" : key === "vname" ? "vName" : key;
      out[canonical] = val;
    }
  }
  return out;
}

async function forward(upstreamUrl, init, origin) {
  const res = await fetch(upstreamUrl, init);
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: {
      "Content-Type": res.headers.get("content-type") || "application/json; charset=utf-8",
      ...corsHeaders(origin),
    },
  });
}

export default {
  async fetch(request, env = {}) {
    const origin = request.headers.get("Origin") || "*";
    const url = new URL(request.url);
    const p = url.pathname;

    if (!p.startsWith("/api/")) {
      if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
        return env.ASSETS.fetch(request);
      }
      return new Response("Not Found", { status: 404 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === "POST" && p === "/api/hg/gen_scan") {
      return forward("https://as.hypergryph.com/general/v1/gen_scan/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: await request.text(),
      }, origin);
    }

    if (request.method === "GET" && p === "/api/hg/scan_status") {
      const scanId = url.searchParams.get("scanId") || "";
      return forward(
        `https://as.hypergryph.com/general/v1/scan_status?scanId=${encodeURIComponent(scanId)}`,
        { method: "GET" },
        origin,
      );
    }

    if (request.method === "POST" && p === "/api/hg/token_by_scan_code") {
      return forward("https://as.hypergryph.com/user/auth/v1/token_by_scan_code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: await request.text(),
      }, origin);
    }

    if (request.method === "POST" && p === "/api/hg/grant") {
      return forward("https://as.hypergryph.com/user/oauth2/v2/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: await request.text(),
      }, origin);
    }

    if (request.method === "POST" && p === "/api/skland/generate_cred") {
      return forward("https://zonai.skland.com/api/v1/user/auth/generate_cred_by_code", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...extractSklandHeaders(request.headers),
        },
        body: await request.text(),
      }, origin);
    }

    if (request.method === "GET" && p === "/api/skland/refresh") {
      const headers = extractSklandHeaders(request.headers);
      const first = await fetch("https://zonai.skland.com/api/v1/auth/refresh", { method: "GET", headers });
      const text = await first.text();
      try {
        const parsed = JSON.parse(text);
        if (first.ok && parsed?.code === 0) {
          return new Response(text, {
            status: first.status,
            headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) },
          });
        }
      } catch {
        // fallback below
      }
      return forward("https://zonai.skland.com/web/v1/auth/refresh", { method: "GET", headers }, origin);
    }

    if (request.method === "GET" && p === "/api/skland/binding") {
      return forward("https://zonai.skland.com/api/v1/game/player/binding", {
        method: "GET",
        headers: extractSklandHeaders(request.headers),
      }, origin);
    }

    if (request.method === "GET" && p === "/api/skland/player_info") {
      const uid = url.searchParams.get("uid") || "";
      return forward(
        `https://zonai.skland.com/api/v1/game/player/info?uid=${encodeURIComponent(uid)}`,
        { method: "GET", headers: extractSklandHeaders(request.headers) },
        origin,
      );
    }

    return new Response(JSON.stringify({ code: -1, message: "Unsupported API route" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(origin) },
    });
  },
};
