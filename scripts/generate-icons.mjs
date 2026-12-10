import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, width, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= width) return;
  const idx = (y * width + x) * 4;
  if (idx + 3 >= buf.length) return;
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  buf[idx] = Math.round(buf[idx] * inv + r * alpha);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * alpha);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * alpha);
  buf[idx + 3] = Math.min(255, Math.round(buf[idx + 3] * inv + 255 * alpha));
}

function insideRoundedRect(nx, ny, halfSize, radius) {
  const ax = Math.max(0, Math.abs(nx) - (halfSize - radius));
  const ay = Math.max(0, Math.abs(ny) - (halfSize - radius));
  return Math.hypot(ax, ay) - radius;
}

function insideShield(nx, ny) {
  if (ny < -0.68 || ny > 0.78) return false;
  if (ny <= 0.12) {
    const t = (ny + 0.68) / 0.8;
    const maxW = 0.52 + 0.08 * Math.sin(t * Math.PI);
    return Math.abs(nx) <= maxW;
  }
  const t = (ny - 0.12) / 0.66;
  const maxW = 0.55 * (1 - t * t * 0.96);
  return Math.abs(nx) <= Math.max(0.02, maxW);
}

function drawIcon(size) {
  const rgba = Buffer.alloc(size * size * 4, 0);
  const half = size / 2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = x + 0.5 - half;
      const cy = y + 0.5 - half;
      const nx = cx / half;
      const ny = cy / half;

      // Full-bleed dark backdrop for iOS/Android maskable & rounded icons
      const bgDist = insideRoundedRect(nx, ny, 0.98, 0.22);
      if (bgDist <= 0.05) {
        const grad = (ny + 1) * 0.5;
        const r = Math.round(11 + grad * 10);
        const g = Math.round(19 + grad * 16);
        const b = Math.round(31 + grad * 22);
        blendPixel(rgba, size, x, y, r, g, b, 1);
      }

      if (bgDist > -0.045 && bgDist <= 0.005) {
        blendPixel(rgba, size, x, y, 56, 189, 248, 0.45);
      }

      if (insideShield(nx, ny)) {
        blendPixel(rgba, size, x, y, 16, 44, 68, 0.92);
        const eps = 2.2 / size + 0.042;
        const isEdge =
          !insideShield(nx - eps, ny) ||
          !insideShield(nx + eps, ny) ||
          !insideShield(nx, ny - eps) ||
          !insideShield(nx, ny + eps);
        if (isEdge) {
          blendPixel(rgba, size, x, y, 56, 189, 248, 0.98);
        }
      }

      const distCenter = Math.hypot(nx, ny - 0.02);
      if (insideShield(nx, ny)) {
        if (Math.abs(distCenter - 0.34) < 0.032) {
          blendPixel(rgba, size, x, y, 34, 211, 238, 0.55);
        }
        if (nx > 0 && ny < 0.02 && Math.abs(nx + (ny - 0.02)) < 0.14 && distCenter < 0.38) {
          blendPixel(rgba, size, x, y, 56, 189, 248, 0.35);
        }
        if (distCenter < 0.14) {
          const glow = 1 - distCenter / 0.14;
          blendPixel(rgba, size, x, y, 52, 211, 153, 0.85 + 0.15 * glow);
        }
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

const outDir = path.resolve(process.cwd(), "public/icons");
fs.mkdirSync(outDir, { recursive: true });

for (const size of [180, 192, 512]) {
  const png = drawIcon(size);
  const filePath = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(filePath, png);
  console.log(`Generated ${filePath} (${png.length} bytes)`);
}
