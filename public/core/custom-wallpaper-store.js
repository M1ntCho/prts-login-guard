/**
 * Local-only IndexedDB storage & client-side image compression for custom wallpapers.
 * Gracefully no-ops when indexedDB is unavailable (e.g. Node.js tests or restricted modes).
 */

const DB_NAME = "prts-login-guard-db";
const DB_VERSION = 1;
const STORE_NAME = "assets";
const WALLPAPER_KEY = "custom-wallpaper";
const MAX_DIRECT_BYTES = Math.floor(1.2 * 1024 * 1024);
const WEB_SAFE_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function openAssetDb() {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Saves the custom wallpaper Blob and metadata into IndexedDB.
 * @param {Blob} blob
 * @param {{ name?: string }} [meta]
 * @returns {Promise<boolean>}
 */
export async function saveCustomWallpaperBlob(blob, meta = {}) {
  const db = await openAssetDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(
        {
          blob,
          name: meta.name || "",
          updatedAt: Date.now(),
        },
        WALLPAPER_KEY,
      );
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

/**
 * Loads the stored custom wallpaper record from IndexedDB.
 * @returns {Promise<{ blob: Blob, name: string, updatedAt: number } | null>}
 */
export async function loadCustomWallpaperRecord() {
  const db = await openAssetDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(WALLPAPER_KEY);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        if (val && val.blob) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Deletes the stored custom wallpaper from IndexedDB.
 * @returns {Promise<boolean>}
 */
export async function clearCustomWallpaperBlob() {
  const db = await openAssetDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(WALLPAPER_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("无法读取该图片文件，请换一张常见格式图片"));
    img.src = src;
  });
}

/**
 * Keeps small web-safe images (including animated GIFs) untouched and downscales huge images
 * on an offscreen canvas so IndexedDB stays fast and lightweight on mobile devices.
 * @param {File | Blob} file
 * @param {{ maxEdge?: number, quality?: number }} [options]
 * @returns {Promise<Blob>}
 */
export async function prepareWallpaperBlob(file, { maxEdge = 2048, quality = 0.88 } = {}) {
  if (!file) {
    throw new Error("未选择图片文件");
  }
  const fileType = String(file.type || "").toLowerCase();
  if (file.size <= MAX_DIRECT_BYTES && WEB_SAFE_IMAGE_TYPES.has(fileType)) {
    return file;
  }

  if (typeof document === "undefined" || typeof URL === "undefined") {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const width = img.naturalWidth || img.width || 1920;
    const height = img.naturalHeight || img.height || 1080;
    const longest = Math.max(width, height);
    const scale = longest > maxEdge ? maxEdge / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outputType = fileType === "image/png" && file.size <= 3 * 1024 * 1024 ? "image/png" : "image/webp";
    const compressed = await new Promise((resolve) => {
      canvas.toBlob(
        (b) => {
          if (b) {
            resolve(b);
          } else {
            canvas.toBlob((fallback) => resolve(fallback), "image/jpeg", quality);
          }
        },
        outputType,
        quality,
      );
    });

    if (!compressed) return file;
    if (compressed.size > file.size && WEB_SAFE_IMAGE_TYPES.has(fileType) && scale === 1) {
      return file;
    }
    return compressed;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
