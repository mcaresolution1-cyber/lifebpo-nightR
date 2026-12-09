// Renders the app's PNG icons from public/icon.svg. Run: node scripts/generate-icons.mjs
// (sharp comes from the worker app's dependencies.)
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../worker/package.json", import.meta.url));
const sharp = require("sharp");
const pub = fileURLToPath(new URL("../public/", import.meta.url));
const svg = await readFile(`${pub}icon.svg`);

// Full-bleed square for maskable icons: the artwork sits inside the 80% safe zone.
const maskable = Buffer.from(
  svg
    .toString()
    .replace('<rect width="64" height="64" rx="14"', '<rect x="-16" y="-16" width="96" height="96"')
    .replace('viewBox="0 0 64 64"', 'viewBox="-8 -8 80 80"'),
);
// Monochrome badge (Android status bar): white figures on transparent.
const badge = Buffer.from(
  svg
    .toString()
    .replace(/<rect[^>]*\/>/, "")
    .replace(/fill="#[0-9a-f]{6}"/g, 'fill="#ffffff"')
    .replace(/stroke="#[0-9a-f]{6}"/g, 'stroke="#ffffff"'),
);

const out = [
  ["icon-192.png", svg, 192],
  ["icon-512.png", svg, 512],
  ["maskable-512.png", maskable, 512],
  ["apple-touch-icon.png", maskable, 180],
  ["badge-72.png", badge, 72],
];
for (const [name, src, size] of out) {
  await writeFile(`${pub}icons/${name}`, await sharp(src, { density: 600 }).resize(size, size).png().toBuffer());
  console.log("wrote", name);
}
