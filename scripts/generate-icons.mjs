/**
 * Generate the PNG app icons from public/favicon.svg. Run after changing the logo:
 *
 *     npm run icons
 *
 * Installers want PNGs, and two kinds of shape. The plain icons keep the logo's own
 * rounded corners. The "maskable" one and Apple's are square to the edge, because the
 * phone cuts its own shape out of them and would otherwise show transparent corners.
 */
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const svg = await readFile('public/favicon.svg', 'utf8');
const square = svg
  .replace('<rect width="512" height="512" rx="108"', '<rect width="512" height="512"')
  // The hairline border follows the rounded corners, so it has no place on a square.
  .replace(/<rect [^>]*stroke=[^>]*\/>/, '');
if (square.includes('rx="108"') || square.length >= svg.length) {
  throw new Error('favicon.svg changed: its rounded background was not found.');
}

const write = (source, size, file) =>
  sharp(Buffer.from(source), { density: 144 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(`public/${file}`);

await Promise.all([
  write(svg, 192, 'pwa-192.png'),
  write(svg, 512, 'pwa-512.png'),
  write(square, 512, 'maskable-512.png'),
  write(square, 180, 'apple-touch-icon.png'),
]);
console.log('Icons written to public/');
