/**
 * Crops each fixture photo to a square registration-style head shot: about 1.8 times the detected face box,
 * centred on the face, 256 px, JPEG without metadata. Overwrites the files in place; photos with no face are left as they are.
 * Usage: npx tsx scripts/photos-normalize.ts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { detectFaces } from '../src/lib/face/runtime';

const DIR = path.join(process.cwd(), 'scripts/fixtures/photos');
const SCALE = 1.8;
const SIZE = 256;

async function main() {
  const files = readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f) && f !== 'newborn-no-photo.jpg');
  const counts = { cropped: 0, unchanged: 0, no_face: 0 };
  for (const f of files) {
    const p = path.join(DIR, f);
    const bytes = readFileSync(p);
    const d = await detectFaces(bytes);
    if (!d) throw new Error('face models missing');
    const face = d.faces[0];
    if (!face) {
      counts.no_face++;
      continue;
    }
    const [x, y, w, h] = face.box;
    const side = Math.min(Math.round(Math.max(w, h) * SCALE), d.width, d.height);
    const cx = x + w / 2;
    const cy = y + h / 2 - h * 0.05;
    const left = Math.round(Math.min(Math.max(cx - side / 2, 0), d.width - side));
    const top = Math.round(Math.min(Math.max(cy - side / 2, 0), d.height - side));
    if (side >= Math.min(d.width, d.height) - 2 && d.width === d.height && d.width === SIZE) {
      counts.unchanged++;
      continue;
    }
    const out = await sharp(bytes).rotate().extract({ left, top, width: side, height: side }).resize(SIZE, SIZE).jpeg({ quality: 90 }).toBuffer();
    writeFileSync(p, out);
    counts.cropped++;
  }
  console.info(`photos normalised: ${JSON.stringify(counts)} of ${files.length}`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
