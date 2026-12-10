import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import { diffSnapshots, evaluateStatus, extractSnapshot } from "../public/core/detector.js";
import { createDemoState } from "../public/core/demo-data.js";
import { md5 } from "../public/core/md5.js";
import { encodeQrMatrix, renderQrSvg } from "../public/core/qrcode.js";
import { hmacSha256HexPure, sha256Bytes } from "../public/core/sha256.js";
import {
  checkScanStatus,
  computeSklandSign,
  createScanLoginSession,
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
    assert.ok(html.includes("PRTS 顶号哨兵"));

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

test("wallpapers resolve CG presets, PRTS operator arts, auto secretary, custom uploads, and none mode", () => {
  const cgPresets = WALLPAPER_PRESETS.filter((p) => p.group === "cg");
  const opPresets = WALLPAPER_PRESETS.filter((p) => p.group === "operator");
  const minPresets = WALLPAPER_PRESETS.filter((p) => p.group === "minimal");

  assert.equal(cgPresets.length, 12);
  assert.equal(opPresets.length, 15);
  assert.equal(minPresets.length, 1);

  assert.deepEqual(resolveWallpaperSpec("none"), { kind: "none", candidates: [] });
  assert.deepEqual(resolveWallpaperCandidates("none"), []);

  const snap = extractSnapshot(
    {
      status: {
        uid: "1001",
        name: "Dr",
        secretary: { charId: "char_002_amiya", skinId: "char_002_amiya@winter#1" },
        ap: { current: 10, max: 135 },
      },
    },
    1765300000,
  );
  assert.equal(snap.secretary, "char_002_amiya");
  assert.equal(snap.secretarySkinId, "char_002_amiya@winter#1");

  const autoWithSnap = resolveWallpaperSpec("auto", { snapshot: snap });
  assert.equal(autoWithSnap.kind, "operator");
  assert.equal(
    autoWithSnap.candidates[0],
    "https://torappu.prts.wiki/assets/char_arts/char_002_amiya_winter_1.png",
  );
  assert.equal(
    autoWithSnap.candidates[1],
    "https://torappu.prts.wiki/assets/char_arts/char_002_amiya_2.png",
  );
  assert.equal(
    autoWithSnap.candidates[2],
    "https://torappu.prts.wiki/assets/char_arts/char_002_amiya_1.png",
  );

  const opWisdel = resolveWallpaperSpec("op_wisdel");
  assert.equal(opWisdel.kind, "operator");
  assert.equal(
    opWisdel.candidates[0],
    "https://torappu.prts.wiki/assets/char_arts/char_1035_wisdel_2.png",
  );

  const customBlob = resolveWallpaperSpec("custom", { customBlobUrl: "blob:test-1" });
  assert.equal(customBlob.kind, "custom");
  assert.deepEqual(customBlob.candidates, ["blob:test-1", cgPresets[0].url]);

  const customUrl = resolveWallpaperSpec("custom", { customUrl: "https://example.com/art.jpg" });
  assert.equal(customUrl.kind, "custom");
  assert.deepEqual(customUrl.candidates, ["https://example.com/art.jpg", cgPresets[0].url]);

  const presetReunion = resolveWallpaperCandidates("reunion");
  assert.equal(presetReunion[0], cgPresets[2].url);
  assert.equal(presetReunion[1], cgPresets[0].url);

  for (let i = 0; i < 10; i += 1) {
    const randId = pickRandomWallpaperId("return");
    assert.notEqual(randId, "return");
    assert.notEqual(randId, "none");
    assert.notEqual(randId, "auto");
    assert.ok(WALLPAPER_PRESETS.some((p) => p.id === randId));
  }
});
