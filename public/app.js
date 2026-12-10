import { applyDemoSimulation, createDemoState } from "/core/demo-data.js";
import {
  OFFLINE_GAP_THRESHOLD_SEC,
  diffSnapshots,
  evaluateStatus,
  extractSnapshot,
} from "/core/detector.js?v=11";
import { encodeQrMatrix, renderQrSvg } from "/core/qrcode.js";
import {
  checkScanStatus,
  createScanLoginSession,
  exchangeScanCodeForToken,
  fetchBindings,
  fetchPlayerInfo,
  loginWithHgToken,
  parseManualAuthInput,
  refreshSignToken,
} from "/core/skland-client.js?v=11";
import {
  WALLPAPER_PRESETS,
  pickRandomWallpaperId,
  resolveWallpaperSpec,
} from "/core/wallpapers.js?v=11";
import {
  clearCustomWallpaperBlob,
  loadCustomWallpaperRecord,
  prepareWallpaperBlob,
  saveCustomWallpaperBlob,
} from "/core/custom-wallpaper-store.js?v=11";

const STORAGE_KEY = "PRTS_GUARD_PWA_STATE_V1";
const STATE_SCHEMA_VERSION = 2;
const MAX_EVENTS = 50;
const BINDINGS_CACHE_TTL_SEC = 3600;
const VALID_GLASS_STYLES = new Set(["liquid", "frosted", "dark"]);
const VALID_THEMES = new Set(["light", "dark"]);

const DEFAULT_SETTINGS = {
  pollIntervalMin: 1,
  activeWindowMin: 10,
  cautionWindowMin: 30,
  notifyOnIdle: false,
  notifyOnActivity: true,
  wallpaper: "return",
  wallpaperDim: 12,
  glassStyle: "liquid",
  theme: "dark",
  customWallpaperUrl: "",
  customWallpaperName: "",
  customWallpaperSource: "",
};

const DEFAULT_STATE = {
  stateSchemaVersion: STATE_SCHEMA_VERSION,
  apiBase: "",
  auth: null,
  settings: { ...DEFAULT_SETTINGS },
  demoMode: false,
  characters: [],
  bindingsFetchedAt: 0,
  selectedUid: "",
  snapshotsByUid: {},
  lastObservedActivityByUid: {},
  monitoredSinceByUid: {},
  sampleCountByUid: {},
  eventsByUid: {},
  statusByUid: {},
  lastPollAt: 0,
  lastError: "",
};

const $ = (id) => document.getElementById(id);

let appState = loadPersistedState();
let pollTimerId = null;
let resumeTimerId = null;
let qrTimerId = null;
let activeScanId = "";
let activeScanUrl = "";
let deferredInstallPrompt = null;
let isPolling = false;
let consecutiveNetworkErrors = 0;
let activeArtKey = "";
let activeArtCandidates = [];
let activeArtIdx = 0;
let customBlobUrl = "";
let activeWallpaperTab = "cg";
const drawerRenderedTabs = new Set();

function loadPersistedState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    const baseState = {
      ...DEFAULT_STATE,
      ...parsed,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
      },
    };
    if (Number(parsed.stateSchemaVersion || 1) < STATE_SCHEMA_VERSION) {
      return {
        ...baseState,
        stateSchemaVersion: STATE_SCHEMA_VERSION,
        lastObservedActivityByUid: {},
        monitoredSinceByUid: {},
        sampleCountByUid: {},
        eventsByUid: {},
        statusByUid: {},
      };
    }
    return baseState;
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function savePersistedState() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  } catch {
    // Ignore storage quota errors
  }
}

function formatClock(unixSec) {
  if (!unixSec) return "--";
  const d = new Date(unixSec * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatDateTime(unixSec) {
  if (!unixSec) return "--";
  const d = new Date(unixSec * 1000);
  return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${formatClock(unixSec)}`;
}

function logoutAndStartQr() {
  stopPollTimer();
  const apiBase = appState.apiBase;
  const preservedWallpaperSettings = {
    wallpaper: appState.settings.wallpaper,
    wallpaperDim: appState.settings.wallpaperDim,
    glassStyle: appState.settings.glassStyle,
    theme: appState.settings.theme,
    customWallpaperUrl: appState.settings.customWallpaperUrl,
    customWallpaperName: appState.settings.customWallpaperName,
    customWallpaperSource: appState.settings.customWallpaperSource,
  };
  appState = {
    ...structuredClone(DEFAULT_STATE),
    apiBase,
    settings: { ...DEFAULT_SETTINGS, ...preservedWallpaperSettings },
  };
  savePersistedState();
  render();
  startQrLoginFlow();
}

function showError(msg) {
  const el = $("errorBanner");
  if (!msg) {
    el.classList.add("hidden");
    el.replaceChildren();
    return;
  }
  el.replaceChildren();
  const textSpan = document.createElement("span");
  textSpan.className = "banner-msg";
  textSpan.textContent = msg;
  el.appendChild(textSpan);

  if ((msg.includes("过期") || msg.includes("重新扫码")) && appState.auth?.cred) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "banner-action-btn";
    btn.textContent = "立即重新扫码";
    btn.addEventListener("click", () => logoutAndStartQr());
    el.appendChild(btn);
  }

  el.classList.remove("hidden");
}

function showInfo(msg) {
  const el = $("infoBanner");
  if (!msg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 2600);
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // Ignore audio errors
  }
}

function notifyUser(title, body) {
  playGentleChime();
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, { body, icon: "/icons/icon-192.png" });
      return;
    } catch {
      // Fallback
    }
  }
  showInfo(`${title}：${body}`);
}

async function ensureNotificationPermission() {
  if ("Notification" in window && Notification.permission === "default") {
    try {
      await Notification.requestPermission();
    } catch {
      // Ignore
    }
  }
}

function refreshAllStatuses(nowSec = Math.floor(Date.now() / 1000)) {
  const statusByUid = {};
  for (const ch of appState.characters) {
    const uid = ch.uid;
    statusByUid[uid] = evaluateStatus({
      snapshot: appState.snapshotsByUid[uid] || null,
      lastObservedActivityTs: appState.lastObservedActivityByUid[uid] || 0,
      monitoredSinceSec: appState.monitoredSinceByUid?.[uid] || 0,
      sampleCount: appState.sampleCountByUid?.[uid] || (appState.snapshotsByUid[uid] ? 1 : 0),
      nowSec,
      activeWindowMin: appState.settings.activeWindowMin,
      cautionWindowMin: appState.settings.cautionWindowMin,
    });
  }
  appState.statusByUid = statusByUid;
}

function stopQrPolling() {
  if (qrTimerId) {
    clearInterval(qrTimerId);
    qrTimerId = null;
  }
  activeScanId = "";
}

function stopPollTimer() {
  if (pollTimerId) {
    clearInterval(pollTimerId);
    pollTimerId = null;
  }
}

function startPollTimer() {
  stopPollTimer();
  const isConnected = Boolean(appState.demoMode || appState.auth?.cred);
  if (!isConnected) return;
  const ms = Math.max(0.5, Number(appState.settings.pollIntervalMin) || 1) * 60 * 1000;
  pollTimerId = setInterval(() => {
    if (document.visibilityState === "visible") {
      pollAllCharacters();
    }
  }, ms);
}

async function completeLoginWithAuthSession({ cred, signToken, hgToken }) {
  stopQrPolling();
  let resolvedCred = cred;
  let resolvedSignToken = signToken;
  const resolvedHgToken = hgToken || "";

  if (resolvedHgToken) {
    const granted = await loginWithHgToken(appState.apiBase, resolvedHgToken);
    resolvedCred = granted.cred;
    resolvedSignToken = granted.signToken;
  } else if (resolvedCred && !resolvedSignToken) {
    resolvedSignToken = await refreshSignToken(appState.apiBase, resolvedCred);
  }

  appState.auth = {
    cred: resolvedCred,
    signToken: resolvedSignToken,
    hgToken: resolvedHgToken,
    syncedAt: Math.floor(Date.now() / 1000),
  };
  appState.demoMode = false;
  appState.lastError = "";
  savePersistedState();
  await pollAllCharacters({ forceRefreshBindings: true, manual: true });
  startPollTimer();
}

async function startQrLoginFlow() {
  stopQrPolling();
  activeScanUrl = "";
  const qrBox = $("qrBox");
  const badge = $("qrStatusBadge");

  qrBox.innerHTML = '<div class="qr-loading">正在生成官方二维码...</div>';
  badge.className = "qr-status waiting";
  badge.textContent = "正在连接森空岛...";

  try {
    const session = await createScanLoginSession(appState.apiBase);
    activeScanId = session.scanId;
    activeScanUrl = session.scanUrl;
    qrBox.innerHTML = renderQrSvg(session.scanUrl, { margin: 3, moduleSize: 5 });
    badge.className = "qr-status waiting";
    badge.textContent = `请使用 ${session.appName} App 扫码登录`;

    qrTimerId = setInterval(async () => {
      if (!activeScanId || appState.auth?.cred || appState.demoMode) {
        stopQrPolling();
        return;
      }
      try {
        const res = await checkScanStatus(appState.apiBase, activeScanId);
        if (res.state === "waiting") {
          badge.className = "qr-status waiting";
          badge.textContent = "请使用森空岛 App 扫码登录";
        } else if (res.state === "scanned") {
          badge.className = "qr-status scanned";
          badge.textContent = "已扫码！请在手机森空岛点击「确认登录」";
        } else if (res.state === "confirmed") {
          stopQrPolling();
          badge.className = "qr-status scanned";
          badge.textContent = "授权成功，正在拉取绑定角色...";
          const hgToken = await exchangeScanCodeForToken(appState.apiBase, res.scanCode);
          await completeLoginWithAuthSession({ hgToken });
          showInfo("森空岛扫码登录成功！");
        } else {
          stopQrPolling();
          badge.className = "qr-status expired";
          badge.textContent = res.msg || "二维码已过期，请点击刷新";
        }
      } catch (err) {
        showError(err.message);
      }
    }, 2000);
  } catch (err) {
    qrBox.innerHTML = '<div class="qr-loading">二维码生成失败</div>';
    badge.className = "qr-status expired";
    badge.textContent = "生成失败，请检查网络或代理";
    showError(err.message);
  }
}

async function pollAllCharacters({ forceRefreshBindings = false, manual = false } = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (appState.demoMode) {
    refreshAllStatuses(nowSec);
    appState.lastPollAt = nowSec;
    appState.lastError = "";
    savePersistedState();
    render();
    return 0;
  }

  if (!appState.auth?.cred || !appState.auth?.signToken) {
    render();
    return 0;
  }

  if (isPolling) {
    return 0;
  }
  isPolling = true;
  const refreshBtn = $("btnRefresh");
  const lastPollEl = $("lastPollText");
  if (lastPollEl && (appState.characters?.length || 0) > 0) {
    lastPollEl.textContent = "同步中...";
  }
  if (manual && refreshBtn) {
    refreshBtn.classList.add("spinning");
    refreshBtn.disabled = true;
  }

  const startedAt = performance.now();
  const prevStatus = appState.statusByUid?.[appState.selectedUid];

  try {
    let characters = Array.isArray(appState.characters) ? appState.characters : [];
    const needBindings =
      forceRefreshBindings ||
      characters.length === 0 ||
      nowSec - (appState.bindingsFetchedAt || 0) >= BINDINGS_CACHE_TTL_SEC;

    if (needBindings) {
      const bindingRes = await fetchBindings(appState.apiBase, appState.auth);
      if (bindingRes.updatedCred) appState.auth.cred = bindingRes.updatedCred;
      if (bindingRes.updatedSignToken) appState.auth.signToken = bindingRes.updatedSignToken;

      characters = bindingRes.characters;
      appState.bindingsFetchedAt = nowSec;
      if (!characters.length) {
        appState.characters = [];
        appState.selectedUid = "";
        appState.lastPollAt = nowSec;
        appState.lastError = "森空岛账号下暂未绑定明日方舟角色（请先在森空岛绑定官服或B服）";
        savePersistedState();
        render();
        return 0;
      }
    }

    const selectedUid = characters.some((c) => c.uid === appState.selectedUid)
      ? appState.selectedUid
      : (characters.find((c) => c.isDefault) || characters[0]).uid;

    appState.characters = characters;
    appState.selectedUid = selectedUid;

    const infoResults = await Promise.all(
      characters.map(async (ch) => ({
        ch,
        infoRes: await fetchPlayerInfo(appState.apiBase, appState.auth, ch.uid),
      })),
    );

    for (const { ch, infoRes } of infoResults) {
      const uid = ch.uid;
      if (infoRes.updatedCred) appState.auth.cred = infoRes.updatedCred;
      if (infoRes.updatedSignToken) appState.auth.signToken = infoRes.updatedSignToken;

      const prevSnap = appState.snapshotsByUid[uid] || null;
      const currSnap = extractSnapshot(infoRes.data, nowSec);
      const isCatchUpGap = Boolean(
        prevSnap &&
          prevSnap.fetchedAtSec > 0 &&
          nowSec - prevSnap.fetchedAtSec > OFFLINE_GAP_THRESHOLD_SEC,
      );
      const newEvents = diffSnapshots(prevSnap, currSnap);

      appState.snapshotsByUid[uid] = currSnap;
      if (isCatchUpGap || !appState.monitoredSinceByUid[uid]) {
        appState.monitoredSinceByUid[uid] = nowSec;
        appState.sampleCountByUid[uid] = 1;
      } else {
        appState.sampleCountByUid[uid] = (appState.sampleCountByUid[uid] || 0) + 1;
      }

      const existing = Array.isArray(appState.eventsByUid[uid]) ? appState.eventsByUid[uid] : [];
      if (newEvents.length > 0) {
        appState.eventsByUid[uid] = [...newEvents, ...existing].slice(0, MAX_EVENTS);
        const exactEventTsList = newEvents
          .filter((e) => !e.timeUncertain && e.detectedAtSec > 0)
          .map((e) => e.detectedAtSec);
        const latestExactTs = exactEventTsList.length > 0 ? Math.max(...exactEventTsList) : 0;
        appState.lastObservedActivityByUid[uid] = Math.max(
          appState.lastObservedActivityByUid[uid] || 0,
          currSnap.lastOnlineTs || 0,
          latestExactTs,
        );
        if (!isCatchUpGap && uid === selectedUid && appState.settings.notifyOnActivity && prevSnap) {
          notifyUser(
            `检测到异动 · ${ch.nickName}（${ch.serverLabel}）`,
            newEvents.map((e) => e.title).join("；"),
          );
        }
      } else {
        appState.lastObservedActivityByUid[uid] = Math.max(
          appState.lastObservedActivityByUid[uid] || 0,
          currSnap.lastOnlineTs || 0,
        );
      }
    }

    refreshAllStatuses(nowSec);

    const nextStatus = appState.statusByUid[selectedUid];
    const selectedChar = characters.find((c) => c.uid === selectedUid);
    if (
      appState.settings.notifyOnIdle &&
      nextStatus?.level === "IDLE" &&
      prevStatus?.level !== "IDLE"
    ) {
      notifyUser(
        `可以准备上号了 · ${selectedChar?.nickName || selectedUid}`,
        `已连续 ${nextStatus.idleMinutes} 分钟未检测到活动。`,
      );
      appState.settings.notifyOnIdle = false;
    }

    consecutiveNetworkErrors = 0;
    appState.lastPollAt = nowSec;
    appState.lastError = "";
    savePersistedState();
    render();
    return Math.round(performance.now() - startedAt);
  } catch (err) {
    const rawMsg = String(err?.message || "");
    const lowerMsg = rawMsg.toLowerCase();
    const isTransientNet =
      (err?.code === -1 && err?.status === 0) ||
      lowerMsg.includes("load failed") ||
      lowerMsg.includes("failed to fetch") ||
      lowerMsg.includes("网络") ||
      lowerMsg.includes("abort");

    if (
      isTransientNet &&
      !manual &&
      Object.keys(appState.snapshotsByUid || {}).length > 0
    ) {
      consecutiveNetworkErrors += 1;
      if (consecutiveNetworkErrors < 2) {
        if (lastPollEl) {
          lastPollEl.textContent = "网络波动，自动重试中...";
        }
        return 0;
      }
    }

    appState.lastPollAt = nowSec;
    appState.lastError =
      lowerMsg.includes("load failed") || lowerMsg.includes("failed to fetch")
        ? "网络连接暂时中断，请点右上角刷新重试"
        : rawMsg || "拉取森空岛数据失败";
    savePersistedState();
    render();
    return 0;
  } finally {
    isPolling = false;
    if (refreshBtn) {
      refreshBtn.classList.remove("spinning");
      refreshBtn.disabled = false;
    }
  }
}

function downloadQrPng() {
  if (!activeScanUrl) {
    showError("二维码尚未生成完成，请稍候或点击刷新二维码");
    return;
  }
  try {
    const { size, modules } = encodeQrMatrix(activeScanUrl);
    const width = 520;
    const height = 564;
    const marginModules = 4;
    const drawArea = 440;
    const modulePx = Math.floor(drawArea / (size + marginModules * 2));
    const qrSpan = modulePx * size;
    const offsetX = Math.floor((width - qrSpan) / 2);
    const offsetY = Math.floor((width - qrSpan) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("当前浏览器不支持生成二维码图片");
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#0b111c";
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (modules[r][c]) {
          ctx.fillRect(offsetX + c * modulePx, offsetY + r * modulePx, modulePx, modulePx);
        }
      }
    }

    ctx.fillStyle = "#334155";
    ctx.font = "600 20px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("罗德岛信标 · 森空岛扫一扫", width / 2, width + 18);

    const triggerDownload = (href, revokeAfter = false) => {
      const a = document.createElement("a");
      a.href = href;
      a.download = "arkbeacon-skland-qr.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revokeAfter) {
        setTimeout(() => URL.revokeObjectURL(href), 2000);
      }
      showInfo("二维码已保存！请打开森空岛 App → 扫一扫 → 相册选图确认登录");
    };

    if (typeof canvas.toBlob === "function") {
      canvas.toBlob((blob) => {
        if (blob) {
          triggerDownload(URL.createObjectURL(blob), true);
        } else {
          triggerDownload(canvas.toDataURL("image/png"), false);
        }
      }, "image/png");
    } else {
      triggerDownload(canvas.toDataURL("image/png"), false);
    }
  } catch (err) {
    showError(err?.message || "保存二维码图片失败，请直接截图保存");
  }
}

function applyTheme() {
  const raw = appState.settings.theme || "dark";
  const theme = VALID_THEMES.has(raw) ? raw : "dark";
  document.documentElement.dataset.theme = theme;
  const metaTheme = $("metaThemeColor");
  if (metaTheme) {
    metaTheme.content = theme === "light" ? "#eef2f7" : "#0b111c";
  }
  $("iconSun")?.classList.toggle("hidden", theme === "light");
  $("iconMoon")?.classList.toggle("hidden", theme === "dark");
  document.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeMode === theme);
  });
}

function applyWallpaperDim() {
  const rawDim = Number(appState.settings.wallpaperDim);
  const dim = Number.isFinite(rawDim) ? Math.min(65, Math.max(0, Math.round(rawDim))) : 12;
  document.documentElement.style.setProperty("--bg-dim", String(dim));
  const slider = $("wallpaperDimRange");
  const label = $("wallpaperDimValue");
  if (slider) slider.value = String(dim);
  if (label) label.textContent = `${dim}%`;
}

function applyGlassStyle() {
  const raw = appState.settings.glassStyle || "liquid";
  const style = VALID_GLASS_STYLES.has(raw) ? raw : "liquid";
  document.documentElement.dataset.glass = style;
  document.querySelectorAll("[data-glass-style]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.glassStyle === style);
  });
}

function getEffectiveCustomUrl() {
  return appState.settings.customWallpaperSource === "url"
    ? appState.settings.customWallpaperUrl || ""
    : "";
}

function syncWallpaperBackdrop() {
  applyTheme();
  applyGlassStyle();
  applyWallpaperDim();
  const img = $("bgArtImg");
  if (!img) return;

  const presetId = appState.settings.wallpaper || "return";
  const spec = resolveWallpaperSpec(presetId, {
    customBlobUrl,
    customUrl: getEffectiveCustomUrl(),
  });

  const nextKey = `${spec.kind}|${spec.candidates.join("|")}`;
  if (nextKey === activeArtKey) {
    return;
  }

  activeArtKey = nextKey;
  activeArtCandidates = spec.candidates;
  activeArtIdx = 0;

  if (!spec.candidates.length) {
    img.classList.remove("loaded");
    img.removeAttribute("src");
    return;
  }

  img.classList.remove("loaded");
  img.src = spec.candidates[0];
}

function setActiveWallpaperTab(tab) {
  const safeTab = tab === "custom" ? "custom" : "cg";
  activeWallpaperTab = safeTab;
  document.querySelectorAll(".wp-tab").forEach((el) => {
    el.classList.toggle("active", el.dataset.wpTab === safeTab);
  });
  $("wpPanelCg")?.classList.toggle("hidden", safeTab !== "cg");
  $("wpPanelCustom")?.classList.toggle("hidden", safeTab !== "custom");
  renderWallpaperDrawer();
}

function selectWallpaperPreset(presetId, { closeDrawer = true } = {}) {
  appState.settings.wallpaper = presetId;
  savePersistedState();
  syncWallpaperBackdrop();
  renderWallpaperDrawer();
  if (closeDrawer) {
    $("wallpaperDrawer")?.classList.add("hidden");
    $("btnWallpaper")?.classList.remove("active");
  }
}

function renderWallpaperDrawer() {
  const drawer = $("wallpaperDrawer");
  const currentId = appState.settings.wallpaper || "return";
  const hasCustom = Boolean(customBlobUrl || getEffectiveCustomUrl());

  $("btnMinimalWallpaper")?.classList.toggle("active", currentId === "none");
  $("btnClearCustomWallpaper")?.classList.toggle("hidden", !hasCustom);

  const statusEl = $("customWallpaperStatus");
  if (statusEl) {
    if (appState.settings.customWallpaperSource === "local" && customBlobUrl) {
      statusEl.textContent = `当前本地图：${appState.settings.customWallpaperName || "已保存图片"}`;
    } else if (appState.settings.customWallpaperSource === "url" && appState.settings.customWallpaperUrl) {
      statusEl.textContent = "当前已使用自定义链接";
    } else {
      statusEl.textContent = "暂未设置自定义壁纸";
    }
  }

  const urlInput = $("customWallpaperUrlInput");
  if (urlInput && document.activeElement !== urlInput) {
    urlInput.value = appState.settings.customWallpaperUrl || "";
  }

  if (!drawer || drawer.classList.contains("hidden")) {
    return;
  }

  if (activeWallpaperTab === "cg") {
    const cgGrid = $("wallpaperGridCg");
    if (cgGrid) {
      if (!drawerRenderedTabs.has("cg")) {
        cgGrid.replaceChildren();
        for (const preset of WALLPAPER_PRESETS.filter((p) => p.group === "cg")) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "wp-thumb-card";
          btn.dataset.wpId = preset.id;

          const img = document.createElement("img");
          img.src = preset.url;
          img.alt = preset.label;
          img.loading = "lazy";
          img.referrerPolicy = "no-referrer";

          const caption = document.createElement("span");
          caption.className = "wp-thumb-caption";
          caption.textContent = preset.label;

          btn.append(img, caption);
          btn.addEventListener("click", () => selectWallpaperPreset(preset.id));
          cgGrid.appendChild(btn);
        }
        drawerRenderedTabs.add("cg");
      }
      cgGrid.querySelectorAll("[data-wp-id]").forEach((el) => {
        el.classList.toggle("active", el.dataset.wpId === currentId);
      });
    }
  }
}

async function hydrateCustomWallpaperFromDb() {
  try {
    const rec = await loadCustomWallpaperRecord();
    if (!rec?.blob) return;
    if (customBlobUrl) {
      URL.revokeObjectURL(customBlobUrl);
    }
    customBlobUrl = URL.createObjectURL(rec.blob);
    if (rec.name && !appState.settings.customWallpaperName) {
      appState.settings.customWallpaperName = rec.name;
    }
    if (appState.settings.wallpaper === "custom") {
      syncWallpaperBackdrop();
    }
    renderWallpaperDrawer();
  } catch {
    // Ignore IndexedDB unavailability
  }
}

function renderCharacters() {
  const container = $("charList");
  container.replaceChildren();

  for (const ch of appState.characters) {
    const btn = document.createElement("button");
    btn.className = `char-pill${ch.uid === appState.selectedUid ? " active" : ""}`;
    btn.type = "button";

    const left = document.createElement("div");
    left.style.minWidth = "0";
    const nameEl = document.createElement("div");
    nameEl.className = "char-name";
    nameEl.textContent = ch.nickName;
    const uidEl = document.createElement("div");
    uidEl.className = "char-uid";
    uidEl.textContent = `UID ${ch.uid}`;
    left.append(nameEl, uidEl);

    const tag = document.createElement("span");
    tag.className = `server-tag ${ch.serverType === "bilibili" ? "server-bilibili" : "server-official"}`;
    tag.textContent = ch.serverLabel;

    btn.append(left, tag);
    btn.addEventListener("click", () => {
      appState.selectedUid = ch.uid;
      refreshAllStatuses();
      savePersistedState();
      render();
    });
    container.appendChild(btn);
  }
}

function renderTimeline(events) {
  const list = $("timelineList");
  list.replaceChildren();
  if (!events || events.length === 0) {
    const empty = document.createElement("div");
    empty.className = "timeline-empty";
    empty.textContent = "暂无记录到的异动痕迹（持续静置中）";
    list.appendChild(empty);
    return;
  }

  for (const ev of events) {
    const row = document.createElement("div");
    row.className = "timeline-item";

    const timeEl = document.createElement("div");
    if (ev.timeUncertain || !ev.detectedAtSec) {
      timeEl.className = "timeline-time uncertain";
      timeEl.textContent = "离线期间";
    } else {
      timeEl.className = "timeline-time";
      const d = new Date(ev.detectedAtSec * 1000);
      const now = new Date();
      const sameDay =
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate();
      timeEl.textContent = sameDay ? formatClock(ev.detectedAtSec) : formatDateTime(ev.detectedAtSec);
    }

    const body = document.createElement("div");
    const titleEl = document.createElement("div");
    titleEl.className = "timeline-title";
    titleEl.textContent = ev.title;
    const detailEl = document.createElement("div");
    detailEl.className = "timeline-detail";
    detailEl.textContent = ev.detail;

    body.append(titleEl, detailEl);
    row.append(timeEl, body);
    list.appendChild(row);
  }
}

function renderDiagnostics(snap, status) {
  const grid = $("diagGrid");
  if (!grid) return;
  grid.replaceChildren();
  const rows = [
    ["服务端时间 (currentTs)", snap?.serverCurrentTs ? formatDateTime(snap.serverCurrentTs) : "--"],
    ["最后登录时间 (lastOnlineTs)", snap?.lastOnlineTs ? formatDateTime(snap.lastOnlineTs) : "--"],
    ["理智更新时间 (lastApAddTime)", snap?.ap?.lastApAddTime ? formatDateTime(snap.ap.lastApAddTime) : "--"],
    ["森空岛原始理智 (ap.current)", snap?.ap?.max ? `${snap.ap.current} / ${snap.ap.max}` : "--"],
    ["无人机更新 (labor.lastUpdateTime)", snap?.building?.labor?.lastUpdateTime ? formatDateTime(snap.building.labor.lastUpdateTime) : "--"],
    ["公招刷新次数", snap?.building?.hire ? String(snap.building.hire.refreshCount) : "--"],
    ["监测维度", "理智 / 经验 / 全基建 / 公招 / 保全 / 肉鸽 / 助理"],
    ["已采样次数 / 持续监测", `${status?.sampleCount ?? 0} 次 / ${status?.monitoredMinutes ?? 0} 分钟`],
  ];

  for (const [k, v] of rows) {
    const kEl = document.createElement("div");
    kEl.className = "diag-k";
    kEl.textContent = k;
    const vEl = document.createElement("div");
    vEl.className = "diag-v";
    vEl.textContent = v;
    grid.append(kEl, vEl);
  }
}

function render() {
  showError(appState.lastError || "");
  $("apiBaseInput").value = appState.apiBase || "";
  renderWallpaperDrawer();
  syncWallpaperBackdrop();

  const isConnected = Boolean(appState.demoMode || appState.auth?.cred);
  $("authView").classList.toggle("hidden", isConnected);
  $("dashView").classList.toggle("hidden", !isConnected);
  $("btnRefresh").classList.toggle("hidden", !isConnected);
  $("btnLogout").classList.toggle("hidden", !isConnected);

  if (!isConnected) {
    return;
  }

  $("demoBar").classList.toggle("hidden", !appState.demoMode);
  renderCharacters();

  const uid = appState.selectedUid;
  const ch = appState.characters.find((c) => c.uid === uid);
  const status = appState.statusByUid?.[uid];
  const snap = appState.snapshotsByUid?.[uid] || null;

  $("statusCard").className = `glass-card status-card status-${status?.level || "UNKNOWN"}`;
  $("statusLabel").textContent = status?.label || "尚未采样";
  $("statusSummary").textContent = status?.summary || "等待首次数据同步";
  $("statusAdvice").textContent = status?.advice || "";
  $("cardCharTag").textContent = ch ? `${ch.nickName} · ${ch.serverLabel}` : "--";
  $("lastPollText").textContent = appState.lastPollAt ? `同步于 ${formatClock(appState.lastPollAt)}` : "尚未同步";

  const ap = status?.estimatedAp;
  const apPct = ap?.max ? Math.min(100, Math.round((ap.current / ap.max) * 100)) : 0;
  $("metricAp").textContent = ap?.max ? `${ap.current} / ${ap.max}` : "-- / --";
  $("apProgressBar").style.width = `${apPct}%`;
  $("metricLastLogin").textContent = formatDateTime(snap?.lastOnlineTs);
  $("metricLastTime").textContent = formatDateTime(status?.effectiveLastActivityTs);
  $("metricIdleMin").textContent =
    status?.idleMinutes !== null && status?.idleMinutes !== undefined
      ? `${status.idleMinutes} 分钟`
      : "--";

  $("chkNotifyIdle").checked = Boolean(appState.settings.notifyOnIdle);
  $("chkNotifyActivity").checked = Boolean(appState.settings.notifyOnActivity);
  $("selPollInterval").value = String(appState.settings.pollIntervalMin || 1);
  $("selCautionWindow").value = String(appState.settings.cautionWindowMin || 30);

  renderTimeline(appState.eventsByUid?.[uid] || []);
  renderDiagnostics(snap, status);
}

function setupPwaInstallUi() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  const dismissed = window.localStorage.getItem("PRTS_IOS_TIP_DISMISSED") === "1";

  if (isIos && !isStandalone && !dismissed) {
    $("iosInstallBanner").classList.remove("hidden");
  }

  $("btnDismissIosTip").addEventListener("click", () => {
    window.localStorage.setItem("PRTS_IOS_TIP_DISMISSED", "1");
    $("iosInstallBanner").classList.add("hidden");
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $("btnInstallPwa").classList.remove("hidden");
  });

  $("btnInstallPwa").addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $("btnInstallPwa").classList.add("hidden");
  });
}

function initEvents() {
  const bgImg = $("bgArtImg");
  if (bgImg) {
    bgImg.addEventListener("load", () => {
      bgImg.classList.add("loaded");
    });
    bgImg.addEventListener("error", () => {
      activeArtIdx += 1;
      if (activeArtIdx < activeArtCandidates.length) {
        bgImg.src = activeArtCandidates[activeArtIdx];
      } else {
        bgImg.classList.remove("loaded");
      }
    });
  }

  $("btnWallpaper")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const drawer = $("wallpaperDrawer");
    const isHidden = drawer.classList.toggle("hidden");
    $("btnWallpaper").classList.toggle("active", !isHidden);
    if (!isHidden) {
      const curr = appState.settings.wallpaper || "return";
      setActiveWallpaperTab(curr === "custom" ? "custom" : "cg");
    }
  });

  $("btnCloseWallpaperDrawer")?.addEventListener("click", () => {
    $("wallpaperDrawer")?.classList.add("hidden");
    $("btnWallpaper")?.classList.remove("active");
  });

  $("btnRandomWallpaper")?.addEventListener("click", () => {
    const nextId = pickRandomWallpaperId(appState.settings.wallpaper || "return");
    setActiveWallpaperTab("cg");
    selectWallpaperPreset(nextId, { closeDrawer: false });
  });

  $("btnMinimalWallpaper")?.addEventListener("click", () => {
    selectWallpaperPreset("none", { closeDrawer: false });
  });

  document.querySelectorAll(".wp-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      setActiveWallpaperTab(tabBtn.dataset.wpTab || "cg");
    });
  });

  $("btnThemeToggle")?.addEventListener("click", () => {
    const curr = appState.settings.theme === "light" ? "light" : "dark";
    appState.settings.theme = curr === "light" ? "dark" : "light";
    savePersistedState();
    applyTheme();
  });

  document.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const theme = btn.dataset.themeMode;
      if (!VALID_THEMES.has(theme)) return;
      appState.settings.theme = theme;
      savePersistedState();
      applyTheme();
    });
  });

  $("btnSaveQr")?.addEventListener("click", () => {
    downloadQrPng();
  });

  document.querySelectorAll("[data-glass-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const style = btn.dataset.glassStyle;
      if (!VALID_GLASS_STYLES.has(style)) return;
      appState.settings.glassStyle = style;
      savePersistedState();
      applyGlassStyle();
    });
  });

  $("btnPickLocalWallpaper")?.addEventListener("click", () => {
    $("customWallpaperFile")?.click();
  });

  $("customWallpaperFile")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const prepared = await prepareWallpaperBlob(file);
      const saved = await saveCustomWallpaperBlob(prepared, { name: file.name });
      if (customBlobUrl) {
        URL.revokeObjectURL(customBlobUrl);
      }
      customBlobUrl = URL.createObjectURL(prepared);
      appState.settings.customWallpaperSource = "local";
      appState.settings.customWallpaperName = file.name;
      appState.settings.wallpaper = "custom";
      savePersistedState();
      syncWallpaperBackdrop();
      renderWallpaperDrawer();
      showInfo(saved ? "已设为自定义壁纸（仅存本地）" : "已预览自定义壁纸（当前浏览器限制本地持久化）");
    } catch (err) {
      showError(err?.message || "加载本地图片失败");
    }
  });

  $("btnApplyCustomUrl")?.addEventListener("click", () => {
    const url = ($("customWallpaperUrlInput")?.value || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      showError("请输入以 http:// 或 https:// 开头的完整图片直链");
      return;
    }
    showError("");
    appState.settings.customWallpaperUrl = url;
    appState.settings.customWallpaperSource = "url";
    appState.settings.wallpaper = "custom";
    savePersistedState();
    syncWallpaperBackdrop();
    renderWallpaperDrawer();
    showInfo("已应用自定义图片链接");
  });

  $("btnClearCustomWallpaper")?.addEventListener("click", async () => {
    await clearCustomWallpaperBlob();
    if (customBlobUrl) {
      URL.revokeObjectURL(customBlobUrl);
      customBlobUrl = "";
    }
    appState.settings.customWallpaperUrl = "";
    appState.settings.customWallpaperName = "";
    appState.settings.customWallpaperSource = "";
    if (appState.settings.wallpaper === "custom") {
      appState.settings.wallpaper = "return";
    }
    savePersistedState();
    syncWallpaperBackdrop();
    renderWallpaperDrawer();
    showInfo("已清除自定义壁纸");
  });

  $("wallpaperDimRange")?.addEventListener("input", (e) => {
    appState.settings.wallpaperDim = Number(e.target.value);
    applyWallpaperDim();
  });

  $("wallpaperDimRange")?.addEventListener("change", () => {
    savePersistedState();
  });

  document.addEventListener("click", (e) => {
    const drawer = $("wallpaperDrawer");
    const btn = $("btnWallpaper");
    if (drawer && !drawer.classList.contains("hidden") && !drawer.contains(e.target) && !btn?.contains(e.target)) {
      drawer.classList.add("hidden");
      btn?.classList.remove("active");
    }
  });

  $("btnRefreshQr").addEventListener("click", () => {
    showError("");
    startQrLoginFlow();
  });

  $("btnEnterDemo").addEventListener("click", () => {
    stopQrPolling();
    const nowSec = Math.floor(Date.now() / 1000);
    const demo = createDemoState(nowSec);
    appState = {
      ...appState,
      demoMode: true,
      ...demo,
      lastPollAt: nowSec,
      lastError: "",
    };
    savePersistedState();
    render();
    startPollTimer();
  });

  $("btnExitDemo").addEventListener("click", async () => {
    appState.demoMode = false;
    appState.characters = [];
    appState.selectedUid = "";
    appState.snapshotsByUid = {};
    appState.lastObservedActivityByUid = {};
    appState.monitoredSinceByUid = {};
    appState.sampleCountByUid = {};
    appState.eventsByUid = {};
    appState.statusByUid = {};
    appState.lastError = "";
    savePersistedState();
    if (appState.auth?.cred) {
      await pollAllCharacters({ forceRefreshBindings: true, manual: true });
      startPollTimer();
    } else {
      stopPollTimer();
      render();
      startQrLoginFlow();
    }
  });

  const handleDemoAction = (actionType) => {
    const uid = appState.selectedUid;
    const prevSnap = appState.snapshotsByUid[uid];
    const nowSec = Math.floor(Date.now() / 1000);
    const { nextSnapshot, newEvents, forcedLastActivityTs, forcedMonitoredSinceSec } = applyDemoSimulation(
      prevSnap,
      actionType,
      nowSec,
    );
    appState.snapshotsByUid[uid] = nextSnapshot;
    appState.sampleCountByUid[uid] = (appState.sampleCountByUid[uid] || 1) + 1;
    if (forcedLastActivityTs !== null) {
      appState.lastObservedActivityByUid[uid] = forcedLastActivityTs;
    } else if (newEvents.length > 0) {
      appState.eventsByUid[uid] = [...newEvents, ...(appState.eventsByUid[uid] || [])].slice(0, MAX_EVENTS);
      appState.lastObservedActivityByUid[uid] = nowSec;
    }
    if (forcedMonitoredSinceSec) {
      appState.monitoredSinceByUid[uid] = forcedMonitoredSinceSec;
    }
    refreshAllStatuses(nowSec);
    const ch = appState.characters.find((c) => c.uid === uid);
    if (forcedLastActivityTs !== null && appState.settings.notifyOnIdle && appState.statusByUid[uid]?.level === "IDLE") {
      notifyUser(`[演示] 可以准备上号了 · ${ch?.nickName || uid}`, `已连续 ${appState.statusByUid[uid].idleMinutes} 分钟未检测到活动。`);
      appState.settings.notifyOnIdle = false;
    } else if (newEvents.length > 0 && appState.settings.notifyOnActivity) {
      notifyUser(`[演示] 检测到异动 · ${ch?.nickName || uid}`, newEvents.map((e) => e.title).join("；"));
    }
    appState.lastPollAt = nowSec;
    savePersistedState();
    render();
  };

  $("btnDemoSpendAp").addEventListener("click", () => handleDemoAction("spend_ap"));
  $("btnDemoBase").addEventListener("click", () => handleDemoAction("building_shift"));
  $("btnDemoIdle").addEventListener("click", () => handleDemoAction("fast_forward_idle"));

  $("btnImportManual").addEventListener("click", async () => {
    try {
      showError("");
      const parsed = parseManualAuthInput($("manualTokenInput").value);
      if (!parsed.cred && !parsed.hgToken) {
        throw new Error("未能从输入中识别出有效的 Token、Cred 或凭证页 JSON");
      }
      showInfo("正在验证并同步角色...");
      await completeLoginWithAuthSession(parsed);
      $("manualTokenInput").value = "";
      showInfo("导入成功！");
    } catch (err) {
      showError(err.message);
    }
  });

  $("btnSaveApiBase").addEventListener("click", () => {
    appState.apiBase = $("apiBaseInput").value.trim().replace(/\/+$/, "");
    savePersistedState();
    showInfo("代理地址已保存");
    if (!appState.auth?.cred && !appState.demoMode) {
      startQrLoginFlow();
    }
  });

  $("btnRefresh").addEventListener("click", async () => {
    const elapsedMs = await pollAllCharacters({ manual: true });
    if (elapsedMs > 0 && !appState.lastError) {
      showInfo(`已同步最新数据（${(elapsedMs / 1000).toFixed(1)}s）`);
    }
  });

  $("btnLogout").addEventListener("click", () => {
    logoutAndStartQr();
  });

  $("btnClearEvents").addEventListener("click", () => {
    if (appState.selectedUid) {
      appState.eventsByUid[appState.selectedUid] = [];
      savePersistedState();
      render();
    }
  });

  $("chkNotifyIdle").addEventListener("change", async (e) => {
    appState.settings.notifyOnIdle = e.target.checked;
    if (e.target.checked) await ensureNotificationPermission();
    savePersistedState();
  });

  $("chkNotifyActivity").addEventListener("change", async (e) => {
    appState.settings.notifyOnActivity = e.target.checked;
    if (e.target.checked) await ensureNotificationPermission();
    savePersistedState();
  });

  $("selPollInterval").addEventListener("change", (e) => {
    appState.settings.pollIntervalMin = Number(e.target.value);
    savePersistedState();
    startPollTimer();
  });

  $("selCautionWindow").addEventListener("change", (e) => {
    appState.settings.cautionWindowMin = Number(e.target.value);
    refreshAllStatuses();
    savePersistedState();
    render();
  });

  document.addEventListener("visibilitychange", () => {
    if (resumeTimerId) {
      clearTimeout(resumeTimerId);
      resumeTimerId = null;
    }
    if (document.visibilityState === "visible" && (appState.auth?.cred || appState.demoMode)) {
      // Wait briefly on iOS/mobile resume so network sockets reconnect cleanly
      resumeTimerId = setTimeout(() => {
        resumeTimerId = null;
        if (document.visibilityState === "visible" && (appState.auth?.cred || appState.demoMode)) {
          pollAllCharacters();
        }
      }, 750);
    }
  });
}

setupPwaInstallUi();
initEvents();
refreshAllStatuses();
render();
hydrateCustomWallpaperFromDb();

if (appState.demoMode || appState.auth?.cred) {
  pollAllCharacters();
  startPollTimer();
} else {
  startQrLoginFlow();
}
