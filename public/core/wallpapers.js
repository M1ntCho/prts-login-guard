/**
 * Curated Arknights operator backdrop presets + automatic secretary art resolver.
 * Uses transparent PNG operator illustrations with graceful fallback.
 */

export const WALLPAPER_PRESETS = [
  { id: "auto", label: "我的助理", url: "" },
  {
    id: "texas2",
    label: "缄默德克萨斯",
    url: "https://torappu.prts.wiki/assets/char_arts/char_1028_texas2_2.png",
  },
  {
    id: "kalts",
    label: "凯尔希",
    url: "https://torappu.prts.wiki/assets/char_arts/char_003_kalts_2.png",
  },
  {
    id: "amiya",
    label: "阿米娅",
    url: "https://torappu.prts.wiki/assets/char_arts/char_002_amiya_2.png",
  },
  {
    id: "skadi2",
    label: "浊心斯卡蒂",
    url: "https://torappu.prts.wiki/assets/char_arts/char_1012_skadi2_2.png",
  },
  {
    id: "mlyss",
    label: "缪尔赛思",
    url: "https://torappu.prts.wiki/assets/char_arts/char_249_mlyss_2.png",
  },
  { id: "none", label: "纯色极简", url: "" },
];

const DEFAULT_FALLBACK_URL =
  "https://torappu.prts.wiki/assets/char_arts/char_1028_texas2_2.png";

function skinIdToArtUrl(skinId) {
  if (!skinId || typeof skinId !== "string") return "";
  // Examples: "char_1012_skadi2#2" -> "char_1012_skadi2_2", "char_002_amiya@epoque#1" -> "char_002_amiya_epoque_1"
  const normalized = skinId.replace(/@/g, "_").replace(/#/g, "_");
  return `https://torappu.prts.wiki/assets/char_arts/${encodeURIComponent(normalized)}.png`;
}

/**
 * Returns an ordered list of candidate image URLs for the selected preset and current snapshot.
 * @param {string} presetId
 * @param {{ secretary?: string, secretarySkinId?: string } | null} snapshot
 * @returns {string[]}
 */
export function resolveWallpaperCandidates(presetId = "auto", snapshot = null) {
  if (presetId === "none") {
    return [];
  }

  const preset = WALLPAPER_PRESETS.find((p) => p.id === presetId);
  if (preset && preset.url) {
    return preset.url === DEFAULT_FALLBACK_URL
      ? [preset.url]
      : [preset.url, DEFAULT_FALLBACK_URL];
  }

  // "auto": try player's in-game secretary first, then fallback cleanly
  const candidates = [];
  if (snapshot?.secretarySkinId) {
    candidates.push(skinIdToArtUrl(snapshot.secretarySkinId));
  }
  if (snapshot?.secretary) {
    const base = snapshot.secretary;
    candidates.push(`https://torappu.prts.wiki/assets/char_arts/${encodeURIComponent(base)}_2.png`);
    candidates.push(`https://torappu.prts.wiki/assets/char_arts/${encodeURIComponent(base)}_1.png`);
  }
  candidates.push(DEFAULT_FALLBACK_URL);

  return [...new Set(candidates.filter(Boolean))];
}
