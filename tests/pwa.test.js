import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { BUNDLED_MODULES } from "../scripts/build-bundle.mjs";

import { diffSnapshots, evaluateStatus, extractSnapshot } from "../public/core/detector.js";
import { createDemoState } from "../public/core/demo-data.js";
import { md5 } from "../public/core/md5.js";
import { encodeQrMatrix, renderQrSvg } from "../public/core/qrcode.js";
import { hmacSha256HexPure, sha256Bytes } from "../public/core/sha256.js";
import {
  checkScanStatus,
  computeSklandSign,
  createScanLoginSession,
  fetchPlayerInfo,
  parseArknightsBindings,
  parseManualAuthInput,
} from "../public/core/skland-client.js";
import worker from "../cloudflare-worker/worker.js";
import {
  WALLPAPER_PRESETS,
  pickRandomWallpaperId,
  resolveWallpaperCandidates,
  resolveWallpaperSpec,
} from "../public/core/wallpapers.js";
import { createServer } from "../server.mjs";

test("qrcode generates valid square matrix and SVG for Hypergryph scanUrl", () => {
  const url = "hypergryph://scan_login?scanId=8f97755bce9a10528ed8b82f21a008d1";
  const matrix = encodeQrMatrix(url);
  assert.equal(matrix.version, 5);
  assert.equal(matrix.size, 37);
  assert.equal(matrix.modules.length, 37);
  assert.equal(matrix.modules[0].length, 37);

  const svg = renderQrSvg(url, { margin: 3, moduleSize: 5 });
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes('viewBox="0 0 215 215"'));
  assert.ok(svg.includes("</svg>"));
});

test("skland-client maps QR scan statuses accurately", async () => {
  const waiting = await checkScanStatus("", "scan-1", async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ status: 100, msg: "未扫码" });
    },
  }));
  assert.equal(waiting.state, "waiting");

  const scanned = await checkScanStatus("", "scan-1", async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ status: 101, msg: "已扫码" });
    },
  }));
  assert.equal(scanned.state, "scanned");

  const confirmed = await checkScanStatus("", "scan-1", async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ status: 0, msg: "OK", data: { scanCode: "abc==" } });
    },
  }));
  assert.equal(confirmed.state, "confirmed");
  assert.equal(confirmed.scanCode, "abc==");

  const expired = await checkScanStatus("", "scan-1", async () => ({
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ status: 102, msg: "二维码已失效" });
    },
  }));
  assert.equal(expired.state, "expired");
});

test("skland-client createScanLoginSession, sign, bindings & manual parser work", async () => {
  const session = await createScanLoginSession("https://proxy.example.com", async (url) => {
    assert.equal(url, "https://proxy.example.com/api/hg/gen_scan");
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          status: 0,
          data: {
            scanId: "id123",
            scanUrl: "hypergryph://scan_login?scanId=id123",
            enableScanAppList: [{ name: "森空岛" }],
          },
        });
      },
    };
  });
  assert.equal(session.scanId, "id123");
  assert.equal(session.appName, "森空岛");

  const { sign } = await computeSklandSign("tok", "/api/v1/game/player/info", "uid=1001", 1765300000);
  const signInput = `/api/v1/game/player/info${"uid=1001"}1765300000${JSON.stringify({ platform: "3", timestamp: "1765300000", dId: "", vName: "1.0.0" })}`;
  const expectedHmac = crypto.createHmac("sha256", "tok").update(signInput).digest("hex");
  assert.equal(sign, md5(expectedHmac));

  const parsed = parseManualAuthInput('{"code":0,"data":{"content":"hg_tok_999"}}');
  assert.equal(parsed.hgToken, "hg_tok_999");

  const chars = parseArknightsBindings({
    list: [
      {
        appCode: "arknights",
        bindingList: [
          { uid: "1", nickName: "官服A", channelMasterId: "1" },
          { uid: "2", nickName: "B服B", channelMasterId: "2" },
        ],
      },
    ],
  });
  assert.equal(chars.length, 2);
  assert.equal(chars[0].serverLabel, "官服");
  assert.equal(chars[1].serverLabel, "B服");
});

test("detector cold-start protection and demo state work in PWA core", () => {
  const now = 1765305000;
  const demo = createDemoState(now);
  assert.equal(demo.characters.length, 2);

  const snap = extractSnapshot(
    {
      status: {
        uid: "1001",
        name: "Dr",
        level: 120,
        exp: 100,
        lastOnlineTs: now - 45 * 60,
        ap: { current: 100, max: 135, lastApAddTime: now, completeRecoveryTime: now + 35 * 360 },
      },
      recruit: [],
    },
    now,
  );
  const cold = evaluateStatus({ snapshot: snap, sampleCount: 1, monitoredSinceSec: now, nowSec: now });
  assert.equal(cold.level, "CAUTION");
  assert.equal(cold.badgeText, "观");

  const snap2 = structuredClone(snap);
  snap2.ap.current = 102;
  snap2.ap.lastApAddTime = now + 720;
  snap2.fetchedAtSec = now + 720;
  assert.equal(diffSnapshots(snap, snap2).length, 0);
});

test("server.mjs serves PWA shell and proxies Hypergryph QR login endpoints", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.ok(html.includes("罗德岛信标"));
    assert.ok(html.includes("ArkBeacon"));

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.display, "standalone");

    const session = await createScanLoginSession(baseUrl);
    assert.ok(session.scanId.length >= 16);
    assert.ok(session.scanUrl.startsWith("hypergryph://scan_login?scanId="));

    const status = await checkScanStatus(baseUrl, session.scanId);
    assert.equal(status.state, "waiting");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("pure-JS sha256Bytes and hmacSha256HexPure match Node crypto (including >64 byte key & UTF-8)", async () => {
  const digest = Buffer.from(sha256Bytes(new TextEncoder().encode("明日方舟-PRTS"))).toString("hex");
  const expectedSha = crypto.createHash("sha256").update("明日方舟-PRTS", "utf8").digest("hex");
  assert.equal(digest, expectedSha);

  const cases = [
    ["short-key", "hello world"],
    ["a".repeat(80), "/api/v1/game/player/info" + "uid=424463583" + "1765300000"],
    ["中文密钥-token", "中文消息内容-payload"],
  ];
  for (const [k, m] of cases) {
    const actual = hmacSha256HexPure(k, m);
    const expected = crypto.createHmac("sha256", k).update(m, "utf8").digest("hex");
    assert.equal(actual, expected);
  }

  // Verify fallback works even if crypto.subtle is temporarily undefined
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    const { sign } = await computeSklandSign("sign-token-fallback", "/api/v1/game/player/binding", "", 1765300000);
    const headerCA = JSON.stringify({ platform: "3", timestamp: "1765300000", dId: "", vName: "1.0.0" });
    const expectedHmac = crypto
      .createHmac("sha256", "sign-token-fallback")
      .update(`/api/v1/game/player/binding1765300000${headerCA}`)
      .digest("hex");
    assert.equal(sign, md5(expectedHmac));
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "crypto", originalDescriptor);
    }
  }
});

test("cloudflare-worker serves static assets via env.ASSETS and handles API routes cleanly", async () => {
  const assetRes = await worker.fetch(new Request("https://example.com/"), {
    ASSETS: {
      fetch: async (req) => new Response(`asset:${new URL(req.url).pathname}`, { status: 200 }),
    },
  });
  assert.equal(assetRes.status, 200);
  assert.equal(await assetRes.text(), "asset:/");

  const preflight = await worker.fetch(
    new Request("https://example.com/api/skland/binding", {
      method: "OPTIONS",
      headers: { Origin: "https://prts.example.com" },
    }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), "https://prts.example.com");

  const notFound = await worker.fetch(new Request("https://example.com/api/unknown"));
  assert.equal(notFound.status, 404);
  const body = await notFound.json();
  assert.equal(body.code, -1);
});

test("wallpapers resolve 26 full-bleed CG presets, custom uploads, legacy fallbacks, and none mode", () => {
  const cgPresets = WALLPAPER_PRESETS.filter((p) => p.group === "cg");
  const minPresets = WALLPAPER_PRESETS.filter((p) => p.group === "minimal");

  assert.equal(cgPresets.length, 26);
  assert.equal(minPresets.length, 1);
  assert.equal(WALLPAPER_PRESETS.length, 27);

  assert.deepEqual(resolveWallpaperSpec("none"), { kind: "none", candidates: [] });
  assert.deepEqual(resolveWallpaperCandidates("none"), []);

  const legacyAuto = resolveWallpaperSpec("auto");
  assert.equal(legacyAuto.kind, "cg");
  assert.deepEqual(legacyAuto.candidates, [cgPresets[0].url]);

  const legacyOp = resolveWallpaperSpec("op_wisdel");
  assert.equal(legacyOp.kind, "cg");
  assert.deepEqual(legacyOp.candidates, [cgPresets[0].url]);

  const hippogriffSpec = resolveWallpaperSpec("hippogriff");
  assert.equal(hippogriffSpec.kind, "cg");
  assert.equal(
    hippogriffSpec.candidates[0],
    "https://web.hycdn.cn/upload/image/20260812/fe41e31107867399828b9c97784c7cc1.png",
  );
  assert.equal(hippogriffSpec.candidates[1], cgPresets[0].url);

  const customBlob = resolveWallpaperSpec("custom", { customBlobUrl: "blob:test-1" });
  assert.equal(customBlob.kind, "custom");
  assert.deepEqual(customBlob.candidates, ["blob:test-1", cgPresets[0].url]);

  const customUrl = resolveWallpaperSpec("custom", { customUrl: "https://example.com/art.jpg" });
  assert.equal(customUrl.kind, "custom");
  assert.deepEqual(customUrl.candidates, ["https://example.com/art.jpg", cgPresets[0].url]);

  const presetReunion = resolveWallpaperCandidates("reunion");
  assert.equal(presetReunion[0], cgPresets[1].url);
  assert.equal(presetReunion[1], cgPresets[0].url);

  for (let i = 0; i < 12; i += 1) {
    const randId = pickRandomWallpaperId("return");
    assert.notEqual(randId, "return");
    assert.notEqual(randId, "none");
    assert.ok(cgPresets.some((p) => p.id === randId));
  }
});

test("app.bundle.js bundles all core modules cleanly and index.html + sw.js match", () => {
  const testDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(testDir, "..");
  const bundlePath = path.join(rootDir, "public", "app.bundle.js");
  const htmlPath = path.join(rootDir, "public", "index.html");
  const swPath = path.join(rootDir, "public", "sw.js");

  const bundleText = fs.readFileSync(bundlePath, "utf8");
  assert.ok(bundleText.length > 50000);
  assert.equal(/^import\s|^export\s/m.test(bundleText), false);

  for (const modId of BUNDLED_MODULES) {
    assert.ok(bundleText.includes(`${JSON.stringify(modId)}(__exports, __require)`), `Missing module ${modId}`);
  }

  const html = fs.readFileSync(htmlPath, "utf8");
  assert.ok(html.includes('/app.bundle.js?v=16'));
  assert.ok(html.includes('/styles.css?v=16'));
  assert.ok(html.includes('id="metricLastLogin"'));

  const swText = fs.readFileSync(swPath, "utf8");
  assert.ok(swText.includes('"/app.bundle.js?v=16"'));
  assert.ok(swText.includes('"/styles.css?v=16"'));
});

test("fetchPlayerInfo falls back to loginWithHgToken when refreshSignToken retry still fails 401", async () => {
  const calls = [];
  const res = await fetchPlayerInfo(
    "",
    { cred: "old-cred", signToken: "old-sig", hgToken: "hg-tok-valid" },
    "1001",
    async (url, init) => {
      calls.push({ url, headers: init?.headers || {}, body: init?.body || "" });
      if (url === "/api/skland/player_info?uid=1001") {
        if (init.headers.cred === "new-cred") {
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({ code: 0, data: { currentTs: 1765305100 } });
            },
          };
        }
        return {
          ok: false,
          status: 401,
          async text() {
            return JSON.stringify({ code: 10000, message: "token expired" });
          },
        };
      }
      if (url === "/api/skland/refresh") {
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ code: 0, data: { token: "refreshed-sig" } });
          },
        };
      }
      if (url === "/api/hg/grant") {
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({ status: 0, data: { code: "oauth-code-1" } });
          },
        };
      }
      if (url === "/api/skland/generate_cred") {
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              code: 0,
              data: { cred: "new-cred", token: "new-sig", userId: "u1" },
            });
          },
        };
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  );

  assert.equal(res.data.currentTs, 1765305100);
  assert.equal(res.updatedCred, "new-cred");
  assert.equal(res.updatedSignToken, "new-sig");
  assert.deepEqual(
    calls.map((c) => c.url),
    [
      "/api/skland/player_info?uid=1001",
      "/api/skland/refresh",
      "/api/skland/player_info?uid=1001",
      "/api/hg/grant",
      "/api/skland/generate_cred",
      "/api/skland/player_info?uid=1001",
    ],
  );
});

test("detector v13 catches 1-AP spend, tower, full building rooms, recruit refresh, labor sync, secretary, and rogue", () => {
  const now = 1765305000;
  const baseRaw = {
    currentTs: now,
    status: {
      uid: "1001",
      name: "Dr",
      level: 120,
      exp: 500,
      lastOnlineTs: now - 3600,
      secretary: { charId: "char_002_amiya", skinId: "skin_1" },
      ap: { current: 100, max: 135, lastApAddTime: now, completeRecoveryTime: now + 35 * 360 },
    },
    tower: { reward: { higherItem: { current: 1 }, lowerItem: { current: 5 } } },
    recruit: [{ state: 1, startTs: 0, finishTs: 0 }],
    building: {
      control: { chars: [{ charId: "char_002_amiya" }] },
      powers: [{ chars: [{ charId: "char_136_hsguma" }] }],
      tradings: [{ chars: [{ charId: "char_102_texas" }], stock: [1] }],
      manufactures: [{ chars: [{ charId: "char_285_medic2" }], complete: 4, formulaId: "1" }],
      dormitories: [{ chars: [{ charId: "char_103_angel" }] }],
      meeting: { chars: [{ charId: "char_115_headbr" }], clue: { board: ["1"], own: 2, sharing: false } },
      hire: { chars: [{ charId: "char_290_vigna" }], refreshCount: 2 },
      labor: { value: 150, maxValue: 200, lastUpdateTime: now - 600 },
      training: { trainee: { charId: "" }, trainer: { charId: "" } },
    },
    rogue: {
      records: [{ topicId: "rogue_3", bank: { current: 120 }, relicCnt: 18, clear: 2, score: 650 }],
    },
  };

  const snap1 = extractSnapshot(baseRaw, now);

  // 1. Passive natural recovery (+1 AP after 360s) still yields 0 events
  const passiveRaw = structuredClone(baseRaw);
  passiveRaw.status.ap.current = 101;
  passiveRaw.status.ap.lastApAddTime = now + 360;
  const snapPassive = extractSnapshot(passiveRaw, now + 360);
  assert.equal(diffSnapshots(snap1, snapPassive).length, 0);

  // 2. 1-AP spend + tower + control/powers/hire + formula + labor sync + secretary + rogue
  const activeRaw = structuredClone(baseRaw);
  activeRaw.status.ap.current = 99;
  activeRaw.status.ap.completeRecoveryTime = now + 36 * 360;
  activeRaw.tower.reward.higherItem.current = 2;
  activeRaw.building.control.chars = [{ charId: "char_003_kalts" }];
  activeRaw.building.manufactures[0].formulaId = "2";
  activeRaw.building.hire.refreshCount = 3;
  activeRaw.building.labor.lastUpdateTime = now + 60;
  activeRaw.status.secretary.skinId = "skin_2";
  activeRaw.rogue.records[0].score = 980;

  const snapActive = extractSnapshot(activeRaw, now + 60);
  const events = diffSnapshots(snap1, snapActive);
  const types = new Set(events.map((e) => e.type));

  for (const expectedType of [
    "ap_spent",
    "tower_progress",
    "building_roster",
    "building_formula",
    "recruit_refresh",
    "building_sync",
    "secretary_change",
    "rogue_progress",
  ]) {
    assert.ok(types.has(expectedType), `Missing event type ${expectedType}`);
  }

  // 3. Long-gap natural recovery (10 -> 176) followed by 20 AP spend uses expectedAp (176 -> 156)
  const staleRaw = structuredClone(baseRaw);
  staleRaw.status.ap = { current: 10, max: 210, lastApAddTime: now, completeRecoveryTime: now + 200 * 360 };
  const snapStale = extractSnapshot(staleRaw, now);
  const recoveredRaw = structuredClone(staleRaw);
  const laterSec = now + 166 * 360;
  recoveredRaw.status.ap = {
    current: 156,
    max: 210,
    lastApAddTime: laterSec,
    completeRecoveryTime: laterSec + 54 * 360,
  };
  const snapRecovered = extractSnapshot(recoveredRaw, laterSec);
  const longGapEvents = diffSnapshots(snapStale, snapRecovered);
  const apEv = longGapEvents.find((e) => e.type === "ap_spent");
  assert.ok(apEv);
  assert.equal(apEv.title, "理智消耗 176 → 156");
  assert.ok(apEv.detail.includes("约消耗 20 理智"));
});

test("offline-resume catch-up (19:48 -> 02:43) preserves server timestamps instead of stamping wakeup clock", () => {
  const prevFetched = 1765367280; // e.g., 19:48
  const currFetched = prevFetched + 6 * 3600 + 55 * 60; // ~7h later (02:43)
  const serverLoginTs = currFetched - 193 * 60; // 23:30
  const serverApSpendTs = currFetched - 174 * 60; // 23:49

  const prevSnap = extractSnapshot(
    {
      currentTs: prevFetched,
      status: {
        uid: "1001",
        name: "Dr",
        level: 120,
        exp: 500,
        lastOnlineTs: prevFetched - 4 * 3600,
        ap: {
          current: 225,
          max: 210,
          lastApAddTime: prevFetched - 60,
          completeRecoveryTime: -1,
        },
      },
      routine: { daily: { current: 9, total: 10 }, weekly: { current: 800, total: 1000 } },
      building: {
        tradings: [{ chars: [{ charId: "char_102_texas" }], stock: [1, 2] }],
        manufactures: [{ chars: [{ charId: "char_285_medic2" }], complete: 4 }],
        dormitories: [{ chars: [] }],
        labor: { value: 140, maxValue: 200, lastUpdateTime: prevFetched - 3600 },
      },
      recruit: [],
    },
    prevFetched,
  );

  const currSnap = extractSnapshot(
    {
      currentTs: currFetched,
      status: {
        uid: "1001",
        name: "Dr",
        level: 120,
        exp: 500,
        lastOnlineTs: serverLoginTs,
        ap: {
          current: 1,
          max: 210,
          lastApAddTime: serverApSpendTs,
          completeRecoveryTime: serverApSpendTs + 209 * 360,
        },
      },
      routine: { daily: { current: 10, total: 10 }, weekly: { current: 800, total: 1000 } },
      building: {
        tradings: [{ chars: [{ charId: "char_102_texas" }], stock: [] }],
        manufactures: [{ chars: [{ charId: "char_285_medic2" }], complete: 0 }],
        dormitories: [{ chars: [] }],
        // Unchanged labor.lastUpdateTime -> no exact server timestamp for base collection
        labor: { value: 140, maxValue: 200, lastUpdateTime: prevFetched - 3600 },
      },
      recruit: [],
    },
    currFetched,
  );

  const events = diffSnapshots(prevSnap, currSnap);
  const onlineEv = events.find((e) => e.type === "online_ts");
  const apEv = events.find((e) => e.type === "ap_spent");
  const dailyEv = events.find((e) => e.type === "routine_daily");
  const collectEv = events.find((e) => e.type === "building_collect");

  assert.ok(onlineEv && apEv && dailyEv && collectEv);
  assert.equal(onlineEv.detectedAtSec, serverLoginTs);
  assert.equal(onlineEv.timeUncertain, false);
  assert.equal(apEv.detectedAtSec, serverApSpendTs);
  assert.equal(apEv.timeUncertain, false);

  assert.equal(dailyEv.detectedAtSec, 0);
  assert.equal(dailyEv.timeUncertain, true);
  assert.equal(collectEv.detectedAtSec, 0);
  assert.equal(collectEv.timeUncertain, true);

  const exactMaxTs = Math.max(
    currSnap.lastOnlineTs || 0,
    ...events.filter((e) => !e.timeUncertain && e.detectedAtSec > 0).map((e) => e.detectedAtSec),
  );
  assert.equal(exactMaxTs, serverApSpendTs);

  const status = evaluateStatus({
    snapshot: currSnap,
    lastObservedActivityTs: exactMaxTs,
    monitoredSinceSec: currFetched,
    sampleCount: 1,
    nowSec: currFetched,
  });
  assert.notEqual(status.level, "ACTIVE");
  assert.equal(status.idleMinutes, 174);
});
