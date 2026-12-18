// 单一矢量源。运行 node electron/make-icon.mjs 同步 Web、桌面和托盘。
import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync("public/icon-512.svg", "utf8");
const raster = (size, source = svg) => sharp(Buffer.from(source)).resize(size).png().toBuffer();
writeFileSync("public/icon-192.svg", svg.replaceAll("512", "192"));
for (const size of [192, 512]) writeFileSync("public/icon-" + size + ".png", await raster(size));
writeFileSync("public/apple-touch-icon.png", await raster(180));
writeFileSync("desktop/build/icon.png", await raster(512));
const playing = svg.replace("</svg>", '<circle cx="81" cy="81" r="15" fill="#4aefa1" stroke="#2a1720" stroke-width="5"/></svg>');
writeFileSync("desktop/build/icon-playing.png", await raster(512, playing));

// ICO 目录后依次写入不同尺寸 PNG，避免小图由浏览器二次缩放。
const sizes = [16, 32, 48, 64, 128, 256];
const images = await Promise.all(sizes.map(size => raster(size)));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
images.forEach((image, index) => {
  const base = 6 + index * 16;
  header[base] = header[base + 1] = sizes[index] % 256;
  header.writeUInt16LE(1, base + 4);
  header.writeUInt16LE(32, base + 6);
  header.writeUInt32LE(image.length, base + 8);
  header.writeUInt32LE(offset, base + 12);
  offset += image.length;
});
writeFileSync("src/app/favicon.ico", Buffer.concat([header, ...images]));
