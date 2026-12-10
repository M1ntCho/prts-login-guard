/**
 * Verified Arknights official 16:9 CG wallpapers & PRTS operator full-body arts.
 * Official CGs require <meta name="referrer" content="no-referrer"> / referrerpolicy="no-referrer".
 */

export const PRTS_CHAR_ART_BASE = "https://torappu.prts.wiki/assets/char_arts/";

export const WALLPAPER_PRESETS = [
  // Official 16:9 CGs (12)
  {
    id: "return",
    label: "归来 · 凯尔希",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/bc2142e7fadb736dc528606402afbb2d.png",
  },
  {
    id: "street",
    label: "复明的街头",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/65351005c7f3a15f8e7756cd26b54117.png",
  },
  {
    id: "reunion",
    label: "离别与重逢",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/9ff415d4f00bff6bcbc3cbe7b820a08a.png",
  },
  {
    id: "dusk",
    label: "昨日黄昏",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/7dbfeb0590ffbd733b7b0e0721d7eac2.png",
  },
  {
    id: "farewell",
    label: "向维伊告别",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/651b02e31587aafa6df8d7c4f2a1e07a.png",
  },
  {
    id: "parliament",
    label: "议会之上",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/adcbe8619b6e466553f473757f29f08c.png",
  },
  {
    id: "whereto",
    label: "往何处去",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/b9648e80d55d710efe1d740692fd9d82.png",
  },
  {
    id: "hope",
    label: "转移希望",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/69d79183d814201e1373475405d5bed9.png",
  },
  {
    id: "thusfar",
    label: "至此",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/c5870606e47b212b7b8e7f895bfb1e79.png",
  },
  {
    id: "reflection",
    label: "往日倒影",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/3b8a48d711304cc83b98743c34ceb125.png",
  },
  {
    id: "hippogriff",
    label: "骏鹰的荣光",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/fe41e31107867399828b9c97784c7cc1.png",
  },
  {
    id: "declaration",
    label: "泽尔格勒宣言",
    group: "cg",
    url: "https://web.hycdn.cn/upload/image/20260812/eb75be411b8cd77bb19602d9dace9c05.png",
  },

  // PRTS Operator Arts (15)
  {
    id: "auto",
    label: "我的助理 · 自动匹配",
    group: "operator",
    url: "",
  },
  {
    id: "op_amiya",
    label: "阿米娅",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_002_amiya_2.png`,
  },
  {
    id: "op_kalts",
    label: "凯尔希",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_003_kalts_2.png`,
  },
  {
    id: "op_skadi2",
    label: "浊心斯卡蒂",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1012_skadi2_2.png`,
  },
  {
    id: "op_texas2",
    label: "缄默德克萨斯",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1028_texas2_2.png`,
  },
  {
    id: "op_wisdel",
    label: "维什戴尔",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1035_wisdel_2.png`,
  },
  {
    id: "op_logos",
    label: "逻各斯",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_4133_logos_2.png`,
  },
  {
    id: "op_shu",
    label: "黍",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_2025_shu_2.png`,
  },
  {
    id: "op_ling",
    label: "令",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_2023_ling_2.png`,
  },
  {
    id: "op_mlyss",
    label: "缪尔赛思",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_249_mlyss_2.png`,
  },
  {
    id: "op_cello",
    label: "塑心",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_245_cello_2.png`,
  },
  {
    id: "op_nearl2",
    label: "耀骑士临光",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1014_nearl2_2.png`,
  },
  {
    id: "op_agoat2",
    label: "纯烬艾雅法拉",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1016_agoat2_2.png`,
  },
  {
    id: "op_chen2",
    label: "假日威龙陈",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_1013_chen2_2.png`,
  },
  {
    id: "op_svrash",
    label: "银灰",
    group: "operator",
    url: `${PRTS_CHAR_ART_BASE}char_172_svrash_2.png`,
  },

  // Minimal (1)
  {
    id: "none",
    label: "纯色极简",
    group: "minimal",
    url: "",
  },
];

const DEFAULT_FALLBACK_URL = WALLPAPER_PRESETS[0].url;
const OPERATOR_FALLBACK_URL = `${PRTS_CHAR_ART_BASE}char_002_amiya_2.png`;
const OPERATOR_SECONDARY_FALLBACK_URL = `${PRTS_CHAR_ART_BASE}char_003_kalts_2.png`;

function dedupeStrings(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (typeof item === "string" && item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

/**
 * Builds ordered PRTS art candidate URLs from a character snapshot's secretary fields.
 * @param {{ secretary?: string, secretarySkinId?: string } | null} snapshot
 * @returns {string[]}
 */
export function buildSecretaryArtCandidates(snapshot) {
  if (!snapshot) return [];
  const urls = [];
  const skinId = typeof snapshot.secretarySkinId === "string" ? snapshot.secretarySkinId.trim() : "";
  const charId = typeof snapshot.secretary === "string" ? snapshot.secretary.trim() : "";

  if (skinId) {
    const normalizedSkin = skinId.replace(/[@#]/g, "_");
    urls.push(`${PRTS_CHAR_ART_BASE}${normalizedSkin}.png`);
  }
  if (charId) {
    urls.push(`${PRTS_CHAR_ART_BASE}${charId}_2.png`);
    urls.push(`${PRTS_CHAR_ART_BASE}${charId}_1.png`);
  }

  return dedupeStrings(urls);
}

/**
 * Resolves the rendering mode ("cg" | "operator" | "custom" | "none") and fallback URL list.
 * @param {string} [presetId]
 * @param {{ snapshot?: any, customBlobUrl?: string, customUrl?: string }} [options]
 * @returns {{ kind: "cg" | "operator" | "custom" | "none", candidates: string[] }}
 */
export function resolveWallpaperSpec(
  presetId = "return",
  { snapshot = null, customBlobUrl = "", customUrl = "" } = {},
) {
  if (presetId === "none") {
    return { kind: "none", candidates: [] };
  }

  if (presetId === "custom") {
    const customCandidates = dedupeStrings([customBlobUrl, customUrl]);
    if (customCandidates.length > 0) {
      return {
        kind: "custom",
        candidates: dedupeStrings([...customCandidates, DEFAULT_FALLBACK_URL]),
      };
    }
    return { kind: "cg", candidates: [DEFAULT_FALLBACK_URL] };
  }

  if (presetId === "auto") {
    const secCandidates = buildSecretaryArtCandidates(snapshot);
    if (secCandidates.length > 0) {
      return {
        kind: "operator",
        candidates: dedupeStrings([...secCandidates, OPERATOR_SECONDARY_FALLBACK_URL]),
      };
    }
    return {
      kind: "operator",
      candidates: [OPERATOR_FALLBACK_URL, OPERATOR_SECONDARY_FALLBACK_URL],
    };
  }

  const preset = WALLPAPER_PRESETS.find((p) => p.id === presetId);
  if (preset && preset.group === "operator" && preset.url) {
    return {
      kind: "operator",
      candidates: dedupeStrings([preset.url, OPERATOR_FALLBACK_URL]),
    };
  }

  if (preset && preset.url) {
    return {
      kind: "cg",
      candidates:
        preset.url === DEFAULT_FALLBACK_URL
          ? [preset.url]
          : [preset.url, DEFAULT_FALLBACK_URL],
    };
  }

  return { kind: "cg", candidates: [DEFAULT_FALLBACK_URL] };
}

/**
 * Backward-compatible wrapper returning candidate URLs only.
 * @param {string} [presetId]
 * @param {{ snapshot?: any, customBlobUrl?: string, customUrl?: string }} [options]
 * @returns {string[]}
 */
export function resolveWallpaperCandidates(presetId = "return", options = {}) {
  return resolveWallpaperSpec(presetId, options).candidates;
}

/**
 * Picks a random built-in wallpaper preset ID from CG & operator presets (excluding "auto", "none", and currentId).
 * @param {string} [currentId]
 * @returns {string}
 */
export function pickRandomWallpaperId(currentId = "") {
  const pool = WALLPAPER_PRESETS.filter(
    (p) =>
      (p.group === "cg" || p.group === "operator") &&
      p.id !== "auto" &&
      p.id !== currentId,
  );
  if (pool.length === 0) {
    return "return";
  }
  const index = Math.floor(Math.random() * pool.length);
  return pool[index].id;
}
