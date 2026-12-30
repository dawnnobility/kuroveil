import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "src-tauri", "icons", "icon.png");
const outDir = path.join(root, "public");
const background = "#0C1714";
const BG = { r: 12, g: 23, b: 20 };

await mkdir(outDir, { recursive: true });

const meta = await sharp(source).metadata();
if (!meta.width || !meta.height) {
  throw new Error(`Ikon sumber tidak terbaca: ${source}`);
}

// Ikon sumber punya sudut putih buram di luar bingkai membulat. Bersihkan
// wilayah putih yang menyentuh tepi menjadi transparan agar bisa ditumpuk
// di atas latar apa pun tanpa halo putih.
async function cleanSourceIcon() {
  const { data, info } = await sharp(source)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const visited = new Uint8Array(width * height);
  const stack = [];

  const isWhiteish = (index) => {
    const i = index * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const min = Math.min(r, g, b);
    const max = Math.max(r, g, b);
    return min >= 40 && max - min <= 16;
  };

  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (visited[index] || !isWhiteish(index)) return;
    visited[index] = 1;
    stack.push(index);
  };

  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }

  const bgLum = (BG.r + BG.g + BG.b) / 3;
  while (stack.length > 0) {
    const index = stack.pop();
    const i = index * 4;
    const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
    const alpha = Math.round(
      Math.min(1, Math.max(0, (255 - lum) / (255 - bgLum))) * 255,
    );
    data[i] = BG.r;
    data[i + 1] = BG.g;
    data[i + 2] = BG.b;
    data[i + 3] = alpha;
    const x = index % width;
    const y = (index - x) / width;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }

  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

const cleaned = await cleanSourceIcon();
const outputs = [
  {
    file: "ikon-192.png",
    run: () =>
      sharp(cleaned)
        .resize(192, 192)
        .png()
        .toFile(path.join(outDir, "ikon-192.png")),
  },
  {
    file: "ikon-512.png",
    run: () =>
      sharp(cleaned)
        .resize(512, 512)
        .png()
        .toFile(path.join(outDir, "ikon-512.png")),
  },
  {
    file: "apple-touch-icon.png",
    run: () =>
      sharp(cleaned)
        .flatten({ background })
        .resize(180, 180)
        .png()
        .toFile(path.join(outDir, "apple-touch-icon.png")),
  },
  {
    file: "ikon-512-maskable.png",
    run: async () => {
      const inner = Math.round(512 * 0.8);
      const iconBuffer = await sharp(cleaned)
        .resize(inner, inner, { fit: "contain", background })
        .flatten({ background })
        .png()
        .toBuffer();
      return sharp({
        create: { width: 512, height: 512, channels: 4, background },
      })
        .composite([{ input: iconBuffer, gravity: "centre" }])
        .png()
        .toFile(path.join(outDir, "ikon-512-maskable.png"));
    },
  },
];

for (const output of outputs) {
  const info = await output.run();
  console.log(`${output.file}: ${info.width}x${info.height}, ${info.size} bita`);
}
