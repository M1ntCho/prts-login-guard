/**
 * Verified 16:9 Arknights official CG wallpapers & hero banner slides.
 * Uses <meta name="referrer" content="no-referrer"> / referrerpolicy="no-referrer".
 */

export const WALLPAPER_PRESETS = [
  {
    id: "return",
    label: "归来 · 凯尔希",
    url: "https://web.hycdn.cn/upload/image/20260812/bc2142e7fadb736dc528606402afbb2d.png",
  },
  {
    id: "reunion",
    label: "离别与重逢",
    url: "https://web.hycdn.cn/upload/image/20260812/9ff415d4f00bff6bcbc3cbe7b820a08a.png",
  },
  {
    id: "street",
    label: "复明的街头",
    url: "https://web.hycdn.cn/upload/image/20260812/65351005c7f3a15f8e7756cd26b54117.png",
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

export const BANNER_SLIDES = [
  {
    badge: "哨兵提示",
    badgeTone: "pink",
    title: "红灯抓在线 · 黄灯观长局 · 绿灯再准备上号",
    desc: "只抓活人操作痕迹（打关、基建、公招、日常），自动过滤自然回理智；肉鸽/演习未结算前仍建议先问一句。",
    imageUrl: "https://web.hycdn.cn/upload/image/20260812/9ff415d4f00bff6bcbc3cbe7b820a08a.png",
  },
  {
    badge: "官 / B 双服",
    badgeTone: "indigo",
    title: "纯本地存储 · 无状态中转 · 绝不触发顶号",
    desc: "所有森空岛 Token 与凭证仅保存在你的设备 localStorage；后台通过官方社区接口轮询，绝不连接游戏服务器。",
    imageUrl: "https://web.hycdn.cn/upload/image/20260812/bc2142e7fadb736dc528606402afbb2d.png",
  },
  {
    badge: "全平台 PWA",
    badgeTone: "emerald",
    title: "iPhone / iPad / 安卓均可添加到桌面全屏运行",
    desc: "使用手机浏览器打开后添加到主屏幕，每次切回桌面图标即自动刷新最新理智与账号活跃状态。",
    imageUrl: "https://web.hycdn.cn/upload/image/20260812/65351005c7f3a15f8e7756cd26b54117.png",
  },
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
