/* eslint-disable @typescript-eslint/no-require-imports */
// Regenerates the dmark favicon from the real Archivo glyph used by the "dmark." wordmark
// (weight 800, width 100): app/icon.svg, app/favicon.ico (16/32/48), app/apple-icon.png (180)
// and the outline in lib/dmark-icon.ts. The /icons/[size] route renders that same outline.
//
// One-off tool, not part of the build. Its two extra packages are not project dependencies:
//   npm install --no-save fontkit@2.0.4 wawoff2@2.0.1 && node scripts/generate-icon.cjs
const fs = require("node:fs");
const path = require("node:path");
const fontkit = require("fontkit");
const woff2 = require("wawoff2");
const sharp = require("sharp");

const root = path.join(__dirname, "..");
const TILE = 64; // viewBox units
const GLYPH_HEIGHT = 44; // the d's full height (ascender to bowl bottom) in tile units
const ink = "#F4F2EE";
const ground = "#0A0A0A";

const round = (svgPath) => svgPath.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 100) / 100));

async function main() {
  const ttf = Buffer.from(await woff2.decompress(fs.readFileSync(path.join(root, "public/fonts/archivo-latin.woff2"))));
  const font = fontkit.create(ttf).getVariation({ wght: 800, wdth: 100 });
  const d = font.glyphForCodePoint("d".codePointAt(0));
  const scale = GLYPH_HEIGHT / (d.bbox.maxY - d.bbox.minY);
  const width = (d.bbox.maxX - d.bbox.minX) * scale;
  const x = (TILE - width) / 2 - d.bbox.minX * scale;
  const baseline = (TILE + GLYPH_HEIGHT) / 2 + d.bbox.minY * scale;
  const outline = round(d.path.scale(scale, -scale).translate(x, baseline).toSVG());

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}"><rect width="${TILE}" height="${TILE}" fill="${ground}"/><path fill="${ink}" d="${outline}"/></svg>`;
  fs.writeFileSync(path.join(root, "app/icon.svg"), svg);

  const png = (size) => sharp(Buffer.from(svg), { density: (72 * size * 4) / TILE }).resize(size, size).png().toBuffer();
  fs.writeFileSync(path.join(root, "app/apple-icon.png"), await png(180));

  // ICO with embedded PNG images (valid since Windows Vista; read by every current browser).
  const sizes = [16, 32, 48];
  const images = await Promise.all(sizes.map(png));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((size, i) => {
    const entry = Buffer.alloc(16);
    entry[0] = size;
    entry[1] = size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(images[i].length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += images[i].length;
    return entry;
  });
  fs.writeFileSync(path.join(root, "app/favicon.ico"), Buffer.concat([header, ...entries, ...images]));

  const moduleSource = fs.readFileSync(path.join(root, "lib/dmark-icon.ts"), "utf8").replace(/export const iconPath =\n {2}"[^"]*";/, `export const iconPath =\n  ${JSON.stringify(outline)};`);
  fs.writeFileSync(path.join(root, "lib/dmark-icon.ts"), moduleSource);
  console.log("Icon written from Archivo glyph", d.name, "at wght 800.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
