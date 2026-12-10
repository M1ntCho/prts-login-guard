import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const SKLAND_SIGNED_HEADERS = ["cred", "sign", "platform", "timestamp", "did", "vname"];

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
}

function readRawBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function extractSklandHeaders(reqHeaders) {
  const out = {};
  for (const key of SKLAND_SIGNED_HEADERS) {
    if (reqHeaders[key] !== undefined) {
      // Preserve Skland canonical casing for dId / vName
      const canonical = key === "did" ? "dId" : key === "vname" ? "vName" : key;
      out[canonical] = String(reqHeaders[key]);
    }
  }
  return out;
}

async function forwardUpstream(res, upstreamUrl, options = {}) {
  const upstreamRes = await fetch(upstreamUrl, {
    method: options.method || "GET",
    headers: {
      Accept: "application/json, text/plain, */*",
      ...(options.headers || {}),
    },
    body: options.body,
  });
  const text = await upstreamRes.text();
  res.writeHead(upstreamRes.status, {
    "Content-Type": upstreamRes.headers.get("content-type") || "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(text);
}

async function handleApiRoute(req, res, url) {
  const pathname = url.pathname;

  if (req.method === "POST" && pathname === "/api/hg/gen_scan") {
    const body = await readRawBody(req);
    return forwardUpstream(res, "https://as.hypergryph.com/general/v1/gen_scan/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  if (req.method === "GET" && pathname === "/api/hg/scan_status") {
    const scanId = url.searchParams.get("scanId") || "";
    if (!scanId) return sendJson(res, 400, { status: -1, msg: "Missing scanId" });
    return forwardUpstream(
      res,
      `https://as.hypergryph.com/general/v1/scan_status?scanId=${encodeURIComponent(scanId)}`,
    );
  }

  if (req.method === "POST" && pathname === "/api/hg/token_by_scan_code") {
    const body = await readRawBody(req);
    return forwardUpstream(res, "https://as.hypergryph.com/user/auth/v1/token_by_scan_code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  if (req.method === "POST" && pathname === "/api/hg/grant") {
    const body = await readRawBody(req);
    return forwardUpstream(res, "https://as.hypergryph.com/user/oauth2/v2/grant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  }

  if (req.method === "POST" && pathname === "/api/skland/generate_cred") {
    const body = await readRawBody(req);
    return forwardUpstream(res, "https://zonai.skland.com/api/v1/user/auth/generate_cred_by_code", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...extractSklandHeaders(req.headers),
      },
      body,
    });
  }

  if (req.method === "GET" && pathname === "/api/skland/refresh") {
    const headers = extractSklandHeaders(req.headers);
    const primary = await fetch("https://zonai.skland.com/api/v1/auth/refresh", {
      method: "GET",
      headers: { Accept: "application/json", ...headers },
    });
    const text = await primary.text();
    try {
      const parsed = JSON.parse(text);
      if (primary.ok && parsed?.code === 0) {
        res.writeHead(primary.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(text);
        return;
      }
    } catch {
      // Fallback below
    }
    return forwardUpstream(res, "https://zonai.skland.com/web/v1/auth/refresh", {
      method: "GET",
      headers,
    });
  }

  if (req.method === "GET" && pathname === "/api/skland/binding") {
    return forwardUpstream(res, "https://zonai.skland.com/api/v1/game/player/binding", {
      method: "GET",
      headers: extractSklandHeaders(req.headers),
    });
  }

  if (req.method === "GET" && pathname === "/api/skland/player_info") {
    const uid = url.searchParams.get("uid") || "";
    if (!uid) return sendJson(res, 400, { code: -1, message: "Missing uid" });
    return forwardUpstream(
      res,
      `https://zonai.skland.com/api/v1/game/player/info?uid=${encodeURIComponent(uid)}`,
      {
        method: "GET",
        headers: extractSklandHeaders(req.headers),
      },
    );
  }

  return sendJson(res, 404, { code: -1, message: "Unsupported API route" });
}

function serveStatic(req, res, url) {
  let reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${reqPath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || "application/octet-stream";
    const noCache = ext === ".html" || ext === ".js" || ext === ".css" || resolved.endsWith("sw.js");
    res.writeHead(200, {
      "Content-Type": mime,
      "Cache-Control": noCache ? "no-cache" : "public, max-age=3600",
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        await handleApiRoute(req, res, url);
        return;
      }
      serveStatic(req, res, url);
    } catch (err) {
      sendJson(res, 502, { code: -1, message: err?.message || "Upstream proxy error" });
    }
  });
}

function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === "IPv4" && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

const isDirectMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectMain) {
  const port = Number(process.env.PORT || 8787);
  const server = createServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`PRTS 顶号哨兵 PWA 服务已启动（零存储无状态代理）：`);
    console.log(`  本机访问: http://localhost:${port}`);
    for (const ip of getLanAddresses()) {
      console.log(`  手机/iPad 同 Wi-Fi 访问: http://${ip}:${port}`);
    }
  });
}
