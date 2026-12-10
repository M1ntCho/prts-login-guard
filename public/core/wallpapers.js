/**
 * Verified 16:9 Arknights official CG wallpapers.
 * Uses <meta name="referrer" content="no-referrer"> / referrerpolicy="no-referrer".
 */

export const WALLPAPER_PRESETS = [
  {
    id: "return",
    label: "归来 · 凯尔希",
    url: "https://web.hycdn.cn/upload/image/20260812/bc2142e7fadb736dc528606402afbb2d.png",
  },
  {
    id: "street",
    label: "复明的街头",
    url: "https://web.hycdn.cn/upload/image/20260812/65351005c7f3a15f8e7756cd26b54117.png",
  },
  {
    id: "reunion",
    label: "离别与重逢",
    url: "https://web.hycdn.cn/upload/image/20260812/9ff415d4f00bff6bcbc3cbe7b820a08a.png",
  },
  {
    id: "dusk",
    label: "昨日黄昏",
    url: "https://web.hycdn.cn/upload/image/20260812/7dbfeb0590ffbd733b7b0e0721d7eac2.png",
  },
  {
    id: "farewell",
    label: "向维伊告别",
    url: "https://web.hycdn.cn/upload/image/20260812/651b02e31587aafa6df8d7c4f2a1e07a.png",
  },
  { id: "none", label: "纯色极简", url: "" },
];

const DEFAULT_FALLBACK_URL = WALLPAPER_PRESETS[0].url;

/**
 * Returns an ordered list of candidate background CG URLs for the selected preset.
 * Keeps backward compatibility with legacy preset IDs such as "auto".
 * @param {string} presetId
 * @returns {string[]}
 */
export function resolveWallpaperCandidates(presetId = "return") {
  if (presetId === "none") {
    return [];
  }

  const preset = WALLPAPER_PRESETS.find((p) => p.id === presetId);
  if (preset && preset.url) {
    return preset.url === DEFAULT_FALLBACK_URL
      ? [preset.url]
      : [preset.url, DEFAULT_FALLBACK_URL];
  }

  return [DEFAULT_FALLBACK_URL];
}
