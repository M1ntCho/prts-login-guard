/**
 * Zero-dependency pure-JS QR Code generator (Byte mode, ECC Level M, Versions 1-6).
 * Capacity: up to 106 UTF-8 bytes (covers 61-byte hypergryph://scan_login?scanId=... URLs).
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, eccLen) {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(data.length + eccLen);
  res.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Versions 1-6, Error Correction Level M (format indicator 0b00)
const VERSION_SPECS_M = [
  null,
  { version: 1, size: 21, dataBytes: 16, blocks: 1, blockData: 16, eccPerBlock: 10, align: [] },
  { version: 2, size: 25, dataBytes: 28, blocks: 1, blockData: 28, eccPerBlock: 16, align: [6, 18] },
  { version: 3, size: 29, dataBytes: 44, blocks: 1, blockData: 44, eccPerBlock: 26, align: [6, 22] },
  { version: 4, size: 33, dataBytes: 64, blocks: 2, blockData: 32, eccPerBlock: 18, align: [6, 26] },
  { version: 5, size: 37, dataBytes: 86, blocks: 2, blockData: 43, eccPerBlock: 24, align: [6, 30] },
  { version: 6, size: 41, dataBytes: 108, blocks: 4, blockData: 27, eccPerBlock: 16, align: [6, 34] },
];

function selectVersionSpec(byteLen) {
  for (let v = 1; v < VERSION_SPECS_M.length; v += 1) {
    const spec = VERSION_SPECS_M[v];
    // 4-bit mode + 8-bit length = 12 bits -> needs 2 extra bytes overhead
    if (byteLen + 2 <= spec.dataBytes) {
      return spec;
    }
  }
  throw new Error(`二维码内容过长（${byteLen} 字节，最大支持 106 字节）`);
}

function buildDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  const maxBits = spec.dataBytes * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) {
      byte = (byte << 1) | bits[i + j];
    }
    codewords.push(byte);
  }

  let padToggle = true;
  while (codewords.length < spec.dataBytes) {
    codewords.push(padToggle ? 0xec : 0x11);
    padToggle = !padToggle;
  }

  return new Uint8Array(codewords);
}

function interleaveBlocks(dataCodewords, spec) {
  const dataBlocks = [];
  const eccBlocks = [];
  for (let b = 0; b < spec.blocks; b += 1) {
    const start = b * spec.blockData;
    const block = dataCodewords.slice(start, start + spec.blockData);
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, spec.eccPerBlock));
  }

  const out = [];
  for (let i = 0; i < spec.blockData; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      out.push(dataBlocks[b][i]);
    }
  }
  for (let i = 0; i < spec.eccPerBlock; i += 1) {
    for (let b = 0; b < spec.blocks; b += 1) {
      out.push(eccBlocks[b][i]);
    }
  }
  return out;
}

function placeFinder(grid, reserved, row0, col0) {
  const size = grid.length;
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row0 + r;
      const cc = col0 + c;
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
      const isCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      grid[rr][cc] = inOuter && (isBorder || isCore);
      reserved[rr][cc] = true;
    }
  }
}

function placeAlignment(grid, reserved, cr, cc) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const rr = cr + r;
      const cc2 = cc + c;
      const dark = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0);
      grid[rr][cc2] = dark;
      reserved[rr][cc2] = true;
    }
  }
}

function computeFormatBits(maskIndex) {
  // ECC Level M = 00
  const data = (0b00 << 3) | maskIndex;
  let rem = data << 10;
  const gen = 0x537;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if ((rem >>> bit) & 1) {
      rem ^= gen << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function placeFormatInfo(grid, reserved, maskIndex) {
  const size = grid.length;
  const format = computeFormatBits(maskIndex);

  for (let i = 0; i < 15; i += 1) {
    const bit = ((format >>> i) & 1) === 1;
    // Copy 1: around top-left finder
    if (i < 6) {
      grid[i][8] = bit;
      reserved[i][8] = true;
    } else if (i < 8) {
      grid[i + 1][8] = bit;
      reserved[i + 1][8] = true;
    } else {
      grid[8][14 - i] = bit;
      reserved[8][14 - i] = true;
    }

    // Copy 2: bottom-left & top-right
    if (i < 8) {
      grid[8][size - 1 - i] = bit;
      reserved[8][size - 1 - i] = true;
    } else {
      grid[size - 15 + i][8] = bit;
      reserved[size - 15 + i][8] = true;
    }
  }
}

function createBaseMatrix(spec) {
  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  placeFinder(grid, reserved, 0, 0);
  placeFinder(grid, reserved, 0, size - 7);
  placeFinder(grid, reserved, size - 7, 0);

  // Alignment patterns
  if (spec.align.length >= 2) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (reserved[r][c]) continue;
        placeAlignment(grid, reserved, r, c);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    if (!reserved[6][i]) {
      grid[6][i] = dark;
      reserved[6][i] = true;
    }
    if (!reserved[i][6]) {
      grid[i][6] = dark;
      reserved[i][6] = true;
    }
  }

  // Dark module
  grid[size - 8][8] = true;
  reserved[size - 8][8] = true;

  // Reserve format info cells before placing data
  placeFormatInfo(grid, reserved, 0);

  return { grid, reserved };
}

function placeDataBits(grid, reserved, codewords) {
  const size = grid.length;
  let byteIdx = 0;
  let bitIdx = 7;
  let goingUp = true;

  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1; // skip vertical timing column
    for (let step = 0; step < size; step += 1) {
      const r = goingUp ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        let bit = false;
        if (byteIdx < codewords.length) {
          bit = ((codewords[byteIdx] >>> bitIdx) & 1) === 1;
          bitIdx -= 1;
          if (bitIdx < 0) {
            bitIdx = 7;
            byteIdx += 1;
          }
        }
        grid[r][c] = bit;
      }
    }
    goingUp = !goingUp;
  }
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function evaluatePenalty(grid) {
  const size = grid.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in row/col
  for (let r = 0; r < size; r += 1) {
    let runRow = 1;
    let runCol = 1;
    for (let c = 1; c < size; c += 1) {
      if (grid[r][c] === grid[r][c - 1]) {
        runRow += 1;
      } else {
        if (runRow >= 5) penalty += 3 + (runRow - 5);
        runRow = 1;
      }
      if (grid[c][r] === grid[c - 1][r]) {
        runCol += 1;
      } else {
        if (runCol >= 5) penalty += 3 + (runCol - 5);
        runCol = 1;
      }
    }
    if (runRow >= 5) penalty += 3 + (runRow - 5);
    if (runCol >= 5) penalty += 3 + (runCol - 5);
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark/light balance
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c]) darkCount += 1;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/**
 * Encodes a UTF-8 string into a QR matrix (ECC Level M).
 * @param {string} text
 * @returns {{ size: number, version: number, modules: boolean[][] }}
 */
export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text));
  const spec = selectVersionSpec(bytes.length);
  const dataCodewords = buildDataCodewords(bytes, spec);
  const finalCodewords = interleaveBlocks(dataCodewords, spec);

  const { grid: baseGrid, reserved } = createBaseMatrix(spec);
  placeDataBits(baseGrid, reserved, finalCodewords);

  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestGrid = null;

  for (let m = 0; m < 8; m += 1) {
    const candidate = baseGrid.map((row) => row.slice());
    const maskFn = MASK_FNS[m];
    for (let r = 0; r < spec.size; r += 1) {
      for (let c = 0; c < spec.size; c += 1) {
        if (!reserved[r][c] && maskFn(r, c)) {
          candidate[r][c] = !candidate[r][c];
        }
      }
    }
    placeFormatInfo(candidate, reserved, m);
    const p = evaluatePenalty(candidate);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestMask = m;
      bestGrid = candidate;
    }
  }

  return {
    size: spec.size,
    version: spec.version,
    mask: bestMask,
    modules: bestGrid,
  };
}

/**
 * Renders a crisp inline SVG for the encoded QR code.
 * @param {string} text
 * @param {{ margin?: number, moduleSize?: number, fg?: string, bg?: string }} [opts]
 */
export function renderQrSvg(text, opts = {}) {
  const { size, modules } = encodeQrMatrix(text);
  const margin = opts.margin ?? 3;
  const moduleSize = opts.moduleSize ?? 6;
  const fg = opts.fg ?? "#0b111a";
  const bg = opts.bg ?? "#ffffff";
  const total = (size + margin * 2) * moduleSize;

  let pathData = "";
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) {
        const x = (c + margin) * moduleSize;
        const y = (r + margin) * moduleSize;
        pathData += `M${x},${y}h${moduleSize}v${moduleSize}h-${moduleSize}z`;
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total}" height="${total}" shape-rendering="crispEdges" role="img" aria-label="森空岛扫码登录二维码"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${pathData}" fill="${fg}"/></svg>`;
}
