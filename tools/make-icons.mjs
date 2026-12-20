// node tools/make-icons.mjs – app icons from logo direction A (Minh's choice, ticket #4):
// tools/icon-A.png (= research/logo/A.png, 1024 px, gold magnifying lens over the real car, no text).
//   icons/icon-180.png  apple-touch-icon (iOS rounds the corners itself)    icons/icon-192.png, icon-512.png
//   icons/icon-maskable-192.png, icon-maskable-512.png  the whole lens + handle inside the 80 % safe circle
//   tools/out/icons-check.png  maskable icon with the safe circle drawn on it (evidence only)
// Needs GT_DIR (for sharp, see tools/gt.mjs).
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sharp } from './gt.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'tools/icon-A.png');
const N = 1024;
const flat = img => img.flatten({ background: '#E6E4DF' }).removeAlpha().png({ compressionLevel: 9 });

for (const n of [180, 192, 512]) await flat(sharp(SRC).resize(n, n, { kernel: 'lanczos3' })).toFile(join(ROOT, `icons/icon-${n}.png`));

// maskable: content (lens ring + handle) spans about x 95…940, y 85…935 in A; its farthest point from the
// content centre (517, 510) is the handle end, 575 px away. Scaled by S it must stay inside r = 0.4 N.
const S = 0.4 * N * 0.96 / 575;                       // ≈ 0.68
const W = Math.round(N * S), cx = 517 * S, cy = 510 * S;
const left = Math.round(N / 2 - cx), top = Math.round(N / 2 - cy);
const feather = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${W}"><defs><filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${W * 0.035}"/></filter></defs><rect x="${W * 0.07}" y="${W * 0.07}" width="${W * 0.86}" height="${W * 0.86}" rx="${W * 0.12}" fill="#fff" filter="url(#f)"/></svg>`);
const inner = await sharp(SRC).resize(W, W).ensureAlpha().composite([{ input: feather, blend: 'dest-in' }]).png().toBuffer();
const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EFEDE8"/><stop offset="1" stop-color="#D3CFC7"/></linearGradient></defs><rect width="${N}" height="${N}" fill="url(#g)"/></svg>`);
const mask1024 = await sharp(bg).composite([{ input: inner, left, top }]).png().toBuffer();
for (const n of [192, 512]) await flat(sharp(mask1024).resize(n, n, { kernel: 'lanczos3' })).toFile(join(ROOT, `icons/icon-maskable-${n}.png`));
mkdirSync(join(ROOT, 'tools/out'), { recursive: true });
const ring = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"><circle cx="${N / 2}" cy="${N / 2}" r="${0.4 * N}" fill="none" stroke="#E01822" stroke-width="4" stroke-dasharray="14 10"/></svg>`);
await sharp(await sharp(mask1024).composite([{ input: ring }]).png().toBuffer()).resize(512, 512).png().toFile(join(ROOT, 'tools/out/icons-check.png'));
console.log(`icons written (maskable scale ${S.toFixed(3)})`);
