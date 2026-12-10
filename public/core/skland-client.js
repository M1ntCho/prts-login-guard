import { md5 } from "./md5.js";
import { hmacSha256HexPure } from "./sha256.js";

export const SKLAND_APP_CODE = "4ca99fa6b56cc2ba";

const HEADER_CA_BASE = {
  platform: "3",
  dId: "",
  vName: "1.0.0",
};

export class SklandApiError extends Error {
  constructor(message, meta = {}) {
    super(message);
    this.name = "SklandApiError";
    this.code = meta.code ?? -1;
    this.status = meta.status ?? 0;
    this.needRelogin = Boolean(meta.needRelogin);
    this.needRefresh = Boolean(meta.needRefresh);
  }
}

function isTransientNetworkError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    err?.name === "TypeError" ||
    err?.name === "AbortError" ||
    msg.includes("load failed") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("aborted") ||
    msg.includes("timeout")
  );
}

async function fetchWithRetry(fetchImpl, url, init, retries = 2, attempt = 0) {
  const useTimeout = !init?.signal && typeof AbortController === "function";
  const controller = useTimeout ? new AbortController() : null;
  const timerId = controller ? setTimeout(() => controller.abort(), 15000) : null;
  const reqInit = controller ? { ...init, signal: controller.signal } : init;
  try {
    return await fetchImpl(url, reqInit);
  } catch (err) {
    if (retries > 0 && isTransientNetworkError(err)) {
      const backoffMs = attempt === 0 ? 700 : 1400;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      return fetchWithRetry(fetchImpl, url, init, retries - 1, attempt + 1);
    }
    if (isTransientNetworkError(err)) {
      throw new SklandApiError("网络连接暂时中断，请检查网络或点右上角刷新重试", {
        code: -1,
        status: 0,
      });
    }
    throw err;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

function normalizeBase(apiBase = "") {
  return String(apiBase || "").trim().replace(/\/+$/, "");
}

export async function hmacSha256Hex(secret, message) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return hmacSha256HexPure(secret, message);
  }
  const enc = new TextEncoder();
  const key = await subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await subtle.sign("HMAC", key, enc.encode(message));
  const bytes = new Uint8Array(sig);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export async function computeSklandSign(
  signToken,
  path,
  queryOrBody = "",
  timestamp = Math.floor(Date.now() / 1000) - 2,
  extraCA = {},
) {
  const tsStr = String(timestamp);
  const headerCA = {
    platform: extraCA.platform ?? HEADER_CA_BASE.platform,
    timestamp: tsStr,
    dId: extraCA.dId ?? HEADER_CA_BASE.dId,
    vName: extraCA.vName ?? HEADER_CA_BASE.vName,
  };
  const headerCAJson = JSON.stringify(headerCA);
  const signStr = `${path}${queryOrBody}${tsStr}${headerCAJson}`;
  const hmacHex = await hmacSha256Hex(signToken, signStr);
  const sign = md5(hmacHex);
  return { sign, headerCA };
}

async function parseJsonSafe(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text };
  }
}

function mapApiError(status, payload, fallbackMessage) {
  const code = typeof payload?.code === "number" ? payload.code : -1;
  const serverMsg = payload?.message || payload?.msg || "";

  if (status === 401 || code === 10000 || code === 10002) {
    return new SklandApiError("森空岛登录凭证已过期或无效，请重新扫码登录", {
      code,
      status,
      needRelogin: true,
    });
  }
  if (status === 403 || code === 10001 || code === 10003) {
    return new SklandApiError(`请求签名或设备校验未通过（${serverMsg || code}）`, {
      code,
      status,
      needRefresh: true,
    });
  }
  if (status === 429) {
    return new SklandApiError("请求过于频繁，触发森空岛限流，请稍后再试", {
      code,
      status,
    });
  }
  return new SklandApiError(
    serverMsg ? `${fallbackMessage}：${serverMsg} (${code})` : `${fallbackMessage} (HTTP ${status || "ERR"})`,
    { code, status },
  );
}

export function parseManualAuthInput(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { cred: "", signToken: "", hgToken: "" };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "string") {
      return parseManualAuthInput(parsed);
    }
    if (parsed && typeof parsed === "object") {
      const content = parsed.data?.content || parsed.content || "";
      const cred = parsed.data?.cred || parsed.cred || "";
      const signToken = parsed.data?.token || parsed.signToken || parsed.token || "";
      if (content) {
        return { cred: String(cred || ""), signToken: String(signToken || ""), hgToken: String(content) };
      }
      if (cred) {
        return { cred: String(cred), signToken: String(signToken || ""), hgToken: "" };
      }
    }
  } catch {
    // Plain text
  }
  if (/^[a-zA-Z0-9]{32}$/.test(trimmed)) {
    return { cred: trimmed, signToken: "", hgToken: "" };
  }
  return { cred: "", signToken: "", hgToken: trimmed };
}

/**
 * QR Step 1: Create Hypergryph scan login session.
 */
export async function createScanLoginSession(apiBase = "", fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(fetchImpl, `${base}/api/hg/gen_scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ appCode: SKLAND_APP_CODE }),
  });
  const payload = await parseJsonSafe(res);
  if (!res.ok || payload?.status !== 0 || !payload?.data?.scanId || !payload?.data?.scanUrl) {
    throw new SklandApiError(payload?.msg || "生成森空岛登录二维码失败", {
      status: res.status,
      code: payload?.status ?? -1,
    });
  }
  const appName = payload.data.enableScanAppList?.[0]?.name || "森空岛";
  return {
    scanId: String(payload.data.scanId),
    scanUrl: String(payload.data.scanUrl),
    appName,
  };
}

/**
 * QR Step 2: Poll scan status.
 * @returns {Promise<{ state: "waiting"|"scanned"|"confirmed"|"expired", status: number, msg: string, scanCode: string }>}
 */
export async function checkScanStatus(apiBase = "", scanId, fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(
    fetchImpl,
    `${base}/api/hg/scan_status?scanId=${encodeURIComponent(scanId)}`,
    { method: "GET" },
  );
  const payload = await parseJsonSafe(res);
  const st = Number(payload?.status ?? -1);
  const msg = String(payload?.msg || "");
  const scanCode = payload?.data?.scanCode ? String(payload.data.scanCode) : "";

  if (st === 0 && scanCode) {
    return { state: "confirmed", status: st, msg: msg || "已确认登录", scanCode };
  }
  if (st === 100) {
    return { state: "waiting", status: st, msg: msg || "等待扫码", scanCode: "" };
  }
  if (st === 101) {
    return { state: "scanned", status: st, msg: msg || "已扫码，请在森空岛 App 点击确认", scanCode: "" };
  }
  return {
    state: "expired",
    status: st,
    msg: msg || "二维码已过期或被取消，请刷新重试",
    scanCode: "",
  };
}

/**
 * QR Step 3: Exchange confirmed scanCode for Hypergryph passport token (`hgToken`).
 */
export async function exchangeScanCodeForToken(apiBase = "", scanCode, fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(fetchImpl, `${base}/api/hg/token_by_scan_code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scanCode }),
  });
  const payload = await parseJsonSafe(res);
  const token = payload?.data?.token;
  if (!res.ok || payload?.status !== 0 || !token) {
    throw new SklandApiError(payload?.msg || "扫码换取通行证 Token 失败", {
      status: res.status,
      code: payload?.status ?? -1,
    });
  }
  return String(token);
}

export async function grantOAuthCode(apiBase = "", hgToken, fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(fetchImpl, `${base}/api/hg/grant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: hgToken.trim(),
      appCode: SKLAND_APP_CODE,
      type: 0,
    }),
  });
  const payload = await parseJsonSafe(res);
  if (!res.ok || (payload?.status !== 0 && payload?.code !== 0)) {
    const msg = payload?.msg || payload?.message || "通行证授权失败";
    throw new SklandApiError(`通行证 Token 无效或已过期：${msg}`, {
      status: res.status,
      code: payload?.status ?? payload?.code ?? -1,
      needRelogin: true,
    });
  }
  const code = payload?.data?.code;
  if (!code) {
    throw new SklandApiError("未能从通行证返回授权码", { needRelogin: true });
  }
  return code;
}

export async function generateCredByCode(apiBase = "", code, fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(fetchImpl, `${base}/api/skland/generate_cred`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...HEADER_CA_BASE,
    },
    body: JSON.stringify({ code, kind: 1 }),
  });
  const payload = await parseJsonSafe(res);
  if (!res.ok || payload?.code !== 0) {
    throw mapApiError(res.status, payload, "换取森空岛 Cred 失败");
  }
  const cred = payload?.data?.cred;
  const signToken = payload?.data?.token;
  const userId = payload?.data?.userId || "";
  if (!cred || !signToken) {
    throw new SklandApiError("森空岛授权响应缺少 cred 或 signToken", { needRelogin: true });
  }
  return { cred, signToken, userId };
}

export async function loginWithHgToken(apiBase = "", hgToken, fetchImpl = globalThis.fetch) {
  const code = await grantOAuthCode(apiBase, hgToken, fetchImpl);
  return generateCredByCode(apiBase, code, fetchImpl);
}

export async function refreshSignToken(apiBase = "", cred, fetchImpl = globalThis.fetch) {
  const base = normalizeBase(apiBase);
  const res = await fetchWithRetry(fetchImpl, `${base}/api/skland/refresh`, {
    method: "GET",
    headers: {
      cred,
      ...HEADER_CA_BASE,
    },
  });
  const payload = await parseJsonSafe(res);
  if (res.ok && payload?.code === 0 && payload?.data?.token) {
    return String(payload.data.token);
  }
  throw mapApiError(res.status, payload, "刷新森空岛签名令牌失败");
}

async function signedProxyGet(
  apiBase,
  proxyPath,
  upstreamSignPath,
  queryString,
  auth,
  fetchImpl = globalThis.fetch,
  allowRefresh = true,
) {
  const base = normalizeBase(apiBase);
  const ts = Math.floor(Date.now() / 1000) - 2;
  const { sign, headerCA } = await computeSklandSign(auth.signToken, upstreamSignPath, queryString, ts);
  const fullUrl = queryString ? `${base}${proxyPath}?${queryString}` : `${base}${proxyPath}`;

  const res = await fetchWithRetry(fetchImpl, fullUrl, {
    method: "GET",
    headers: {
      cred: auth.cred,
      sign,
      ...headerCA,
    },
  });

  const payload = await parseJsonSafe(res);
  if (res.ok && payload?.code === 0) {
    return { data: payload.data, updatedSignToken: auth.signToken };
  }

  const err = mapApiError(res.status, payload, "森空岛接口请求失败");
  if (allowRefresh && (err.needRefresh || err.needRelogin) && auth.cred) {
    try {
      const nextToken = await refreshSignToken(base, auth.cred, fetchImpl);
      return await signedProxyGet(
        base,
        proxyPath,
        upstreamSignPath,
        queryString,
        { ...auth, signToken: nextToken },
        fetchImpl,
        false,
      );
    } catch (refreshErr) {
      if (auth.hgToken) {
        const renewed = await loginWithHgToken(base, auth.hgToken, fetchImpl);
        const retried = await signedProxyGet(
          base,
          proxyPath,
          upstreamSignPath,
          queryString,
          { ...auth, ...renewed },
          fetchImpl,
          false,
        );
        return {
          ...retried,
          updatedCred: renewed.cred,
          updatedSignToken: renewed.signToken,
        };
      }
      throw refreshErr;
    }
  }
  throw err;
}

export function parseArknightsBindings(bindingData) {
  const list = Array.isArray(bindingData?.list) ? bindingData.list : [];
  const characters = [];

  for (const appGroup of list) {
    if (appGroup?.appCode !== "arknights") continue;
    const bindingList = Array.isArray(appGroup.bindingList) ? appGroup.bindingList : [];
    for (const item of bindingList) {
      const channelMasterId = String(item.channelMasterId ?? "");
      const serverType =
        channelMasterId === "1"
          ? "official"
          : channelMasterId === "2"
            ? "bilibili"
            : "other";
      const serverLabel =
        serverType === "official"
          ? "官服"
          : serverType === "bilibili"
            ? "B服"
            : item.channelName || "其他服";

      characters.push({
        uid: String(item.uid),
        nickName: item.nickName || `博士#${item.uid}`,
        channelMasterId,
        channelName: item.channelName || serverLabel,
        serverType,
        serverLabel,
        isOfficial: Boolean(item.isOfficial ?? serverType === "official"),
        isDefault: Boolean(item.isDefault),
        gameName: item.gameName || "明日方舟",
      });
    }
  }
  return characters;
}

export async function fetchBindings(apiBase = "", auth, fetchImpl = globalThis.fetch) {
  const res = await signedProxyGet(
    apiBase,
    "/api/skland/binding",
    "/api/v1/game/player/binding",
    "",
    auth,
    fetchImpl,
  );
  return {
    characters: parseArknightsBindings(res.data),
    updatedSignToken: res.updatedSignToken,
    updatedCred: res.updatedCred,
  };
}

export async function fetchPlayerInfo(apiBase = "", auth, uid, fetchImpl = globalThis.fetch) {
  const queryString = `uid=${encodeURIComponent(uid)}`;
  const res = await signedProxyGet(
    apiBase,
    "/api/skland/player_info",
    "/api/v1/game/player/info",
    queryString,
    auth,
    fetchImpl,
  );
  return {
    data: res.data,
    updatedSignToken: res.updatedSignToken,
    updatedCred: res.updatedCred,
  };
}
