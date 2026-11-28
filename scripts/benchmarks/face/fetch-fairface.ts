/**
 * Fetches a labelled FairFace validation sample balanced by age group and race label from the
 * Hugging Face datasets-server API, pinned to one dataset revision. Images are written outside the repo.
 * Usage: FACE_BENCH_DATA=/abs/dir npx tsx scripts/benchmarks/face/fetch-fairface.ts
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { AGE_GROUPS, RACES, dataRoot } from './common';

const DATASET = 'HuggingFaceM4/FairFace';
const REVISION = '54d573cdb8b5af490ba8da9da2799628f6e5c496';
const CONFIG = '1.25';
const SPLIT = 'validation';
const PER_CELL = 14;
const PAGE = 100;
const SPLIT_ROWS = 10_954;
const MAX_IMAGE_BYTES = 2_000_000;
const API = 'https://datasets-server.huggingface.co';
const ASSET_PREFIX = `${API}/cached-assets/${DATASET}/--/${REVISION}/--/${CONFIG}/${SPLIT}/`;

interface ApiRow { row_idx: number; row: { image: { src: string }; age: number; gender: number; race: number } }
export interface FairFaceItem { idx: number; age: number; race: number; gender: number; sha256: string }

async function getJson(url: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (res.ok) return res.json();
    if (attempt >= 8 || (res.status !== 429 && res.status < 500)) throw new Error(`HTTP ${res.status} for ${url.split('?')[0]}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

async function rowsPage(offset: number): Promise<ApiRow[]> {
  const q = new URLSearchParams({ dataset: DATASET, config: CONFIG, split: SPLIT, offset: String(offset), length: String(PAGE) });
  const body = (await getJson(`${API}/rows?${q}`)) as { rows?: ApiRow[] };
  return body.rows ?? [];
}

/** Scans the split in row order and keeps the first rows of each (age bin, race) cell: deterministic for a pinned revision. */
async function selectBalanced(): Promise<ApiRow[]> {
  const quota = new Map<string, number>();
  for (const g of AGE_GROUPS) for (const bin of g.bins) for (let race = 0; race < RACES.length; race++) quota.set(`${bin}:${race}`, Math.ceil(PER_CELL / g.bins.length));
  const picked: ApiRow[] = [];
  for (let offset = 0; offset < SPLIT_ROWS; offset += PAGE) {
    const rows = await rowsPage(offset);
    if (rows.length === 0) break;
    for (const r of rows) {
      const key = `${r.row.age}:${r.row.race}`;
      const left = quota.get(key) ?? 0;
      if (left > 0) { picked.push(r); quota.set(key, left - 1); }
    }
    if ([...quota.values()].every((v) => v === 0)) break;
    if ((offset / PAGE) % 10 === 0) process.stdout.write(`scanned ${offset + rows.length} rows, selected ${picked.length}\n`);
  }
  return picked;
}

async function fetchImage(src: string): Promise<Buffer> {
  if (!src.startsWith(ASSET_PREFIX)) throw new Error('image URL outside the pinned dataset revision');
  const res = await fetch(src, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for image`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('image too large');
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) throw new Error('not a JPEG');
  return buf;
}

async function main(): Promise<void> {
  const dir = path.join(dataRoot(), 'fairface');
  const imgDir = path.join(dir, 'images');
  mkdirSync(imgDir, { recursive: true });
  const manifestPath = path.join(dir, 'manifest.json');
  const done = new Map<number, FairFaceItem>();
  if (existsSync(manifestPath)) for (const it of (JSON.parse(readFileSync(manifestPath, 'utf8')) as { items: FairFaceItem[] }).items) done.set(it.idx, it);

  const picked = await selectBalanced();
  process.stdout.write(`selected ${picked.length} rows\n`);

  const items: FairFaceItem[] = [];
  let i = 0;
  for (const r of picked) {
    i++;
    const cached = done.get(r.row_idx);
    const file = path.join(imgDir, `${r.row_idx}.jpg`);
    if (cached && existsSync(file)) { items.push(cached); continue; }
    const buf = await fetchImage(r.row.image.src);
    writeFileSync(file, buf);
    items.push({ idx: r.row_idx, age: r.row.age, race: r.row.race, gender: r.row.gender, sha256: createHash('sha256').update(buf).digest('hex') });
    if (i % 50 === 0) process.stdout.write(`downloaded ${i}/${picked.length}\n`);
  }
  writeFileSync(manifestPath, JSON.stringify({ dataset: DATASET, revision: REVISION, config: CONFIG, split: SPLIT, licence: 'CC BY 4.0', items }, null, 1));
  process.stdout.write(`done: ${items.length} images, manifest with SHA-256 per image at ${manifestPath}\n`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
