import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createWorker } from "tesseract.js";
import { enhance, HAS_MRZ, MRZ_SCALE, MRZ_SHARE, MRZ_WHITELIST, readDocument } from "../../src/lib/docscan/pipeline";
import type { DocType } from "../../src/lib/docscan/extract";
import { allSpecimens, type Specimen } from "./specimens";

type Sharp = ReturnType<typeof sharp>;

const DESK = { r: 92, g: 92, b: 96 };

type Variant = { name: string; make: (png: Buffer) => Promise<Buffer> };

async function onDesk(png: Buffer, angle = 0): Promise<Sharp> {
  const meta = await sharp(png).metadata();
  const m = Math.round((meta.width ?? 1000) * 0.06);
  const padded = await sharp(png).extend({ top: m, bottom: m, left: m, right: m, background: DESK }).png().toBuffer();
  return angle ? sharp(padded).rotate(angle, { background: DESK }) : sharp(padded);
}

async function noisy(img: Sharp, amount: number, seed: number): Promise<Buffer> {
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  let s = seed;
  for (let i = 0; i < data.length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    data[i] = Math.max(0, Math.min(255, data[i] + ((s / 0x7fffffff) * 2 - 1) * amount));
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

async function glare(png: Buffer): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  const w = meta.width ?? 1000;
  const h = meta.height ?? 600;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="g" cx="0.68" cy="0.32" r="0.28"><stop offset="0" stop-color="#fff" stop-opacity="0.85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
  return sharp(png).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

export const VARIANTS: Variant[] = [
  { name: "clean", make: async (p) => (await onDesk(p)).png().toBuffer() },
  { name: "rotate +3", make: async (p) => (await onDesk(p, 3)).png().toBuffer() },
  { name: "rotate -5", make: async (p) => (await onDesk(p, -5)).png().toBuffer() },
  { name: "rotate +10", make: async (p) => (await onDesk(p, 10)).png().toBuffer() },
  { name: "blur 1.2", make: async (p) => (await onDesk(p)).blur(1.2).png().toBuffer() },
  { name: "blur 2.5", make: async (p) => (await onDesk(p)).blur(2.5).png().toBuffer() },
  { name: "low light", make: async (p) => (await onDesk(p)).linear(0.38, 8).png().toBuffer() },
  { name: "low light + sensor noise", make: async (p) => noisy((await onDesk(p)).linear(0.45, 10), 28, 7) },
  { name: "glare", make: async (p) => glare(await (await onDesk(p)).png().toBuffer()) },
  { name: "phone JPEG, half size, rotate -2", make: async (p) => {
    const meta = await sharp(p).metadata();
    const small = await (await onDesk(p, -2)).resize({ width: Math.round((meta.width ?? 1000) * 0.55) }).jpeg({ quality: 45 }).toBuffer();
    return small;
  } },
];

const ID_KEYS = ["nationalId", "shaNumber", "birthCertificate", "passportNumber", "refugeeNumber", "notificationNumber"];
const same = (key: string, got: string, want: string) =>
  ID_KEYS.includes(key) ? got.toUpperCase().replace(/[^A-Z0-9]/g, "") === want.toUpperCase().replace(/[^A-Z0-9]/g, "") : got === want;

const MAX_SIDE = 2000;
const MIN_SIDE = 1400;

async function prepare(buf: Buffer, mrz: boolean): Promise<{ full: Buffer; mrzCrop: Buffer | null }> {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? 1;
  const h = meta.height ?? 1;
  const scale = Math.min(MAX_SIDE / Math.max(w, h), Math.max(1, MIN_SIDE / Math.max(w, h)));
  const W = Math.round(w * scale);
  const H = Math.round(h * scale);
  const { data, info } = await sharp(buf).resize(W, H).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  enhance(data);
  const full = await sharp(data, { raw: info }).png().toBuffer();
  const top = Math.round(H * (1 - MRZ_SHARE));
  const mrzCrop = mrz
    ? await sharp(full).extract({ left: 0, top, width: W, height: H - top }).resize(Math.round(W * MRZ_SCALE), Math.round((H - top) * MRZ_SCALE)).png().toBuffer()
    : null;
  return { full, mrzCrop };
}

type Row = { type: DocType; specimen: string; variant: string; correct: number; expected: number; wrongVerified: number; engine: string; misses: string[]; ms: number };

async function main() {
  const out = process.argv[2];
  const langPath = path.resolve("public/ocr");
  const worker = await createWorker("eng", 1, { langPath, cachePath: path.join(process.env.TMPDIR ?? "/tmp", "docscan-tess-cache") });
  const engine = {
    readText: async (img: Buffer) => {
      await worker.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: "3" as never });
      const t = (await worker.recognize(img, { rotateAuto: true })).data.text;
      if (process.env.DOCSCAN_DEBUG) console.log(t);
      return t;
    },
    readMrz: async (img: Buffer) => {
      await worker.setParameters({ tessedit_char_whitelist: MRZ_WHITELIST, tessedit_pageseg_mode: "6" as never });
      const t = (await worker.recognize(img, { rotateAuto: true })).data.text;
      if (process.env.DOCSCAN_DEBUG) console.log("MRZ>\n" + t);
      return t;
    },
  };
  const specimens: Specimen[] = await allSpecimens();
  const rows: Row[] = [];
  const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
  if (process.env.DOCSCAN_DEBUG) console.log("debug on");
  for (const s of specimens.filter((x) => !only || only.test(x.name))) {
    for (const v of VARIANTS.filter((x) => !process.env.VARIANT || x.name === process.env.VARIANT)) {
      const img = await v.make(s.png);
      if (out && ["id-back-DEMO-000401", "id-front-DEMO-000401", "passport-DEMO-000233", "birth-certificate-DEMO-000407", "sha-card-DEMO-000401", "refugee-card-DEMO-000708"].includes(s.name)) {
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(path.join(out, `${s.name}--${v.name.replace(/[^a-z0-9]+/gi, "-")}.png`), await sharp(img).png().toBuffer());
      }
      const t0 = Date.now();
      const r = await readDocument(engine, await prepare(img, HAS_MRZ[s.type]), s.type, async (deg) =>
        prepare(await sharp(img).rotate(deg, { background: "#ffffff" }).png().toBuffer(), HAS_MRZ[s.type]),
      );
      const ms = Date.now() - t0;
      const got = new Map(r.fields.map((f) => [f.key === "refugeeNumber" ? "nationalId" : f.key, f]));
      let correct = 0;
      let wrongVerified = 0;
      const misses: string[] = [];
      for (const [k, want] of Object.entries(s.truth)) {
        const f = got.get(k as never);
        if (f && same(k, f.value, want)) correct++;
        else misses.push(`${k}=${f ? JSON.stringify(f.value) : "missing"}`);
        if (f && f.verified && !same(k, f.value, want)) wrongVerified++;
      }
      for (const f of r.fields) if (f.verified && !(f.key in s.truth) && f.key !== "refugeeNumber") wrongVerified++;
      rows.push({ type: s.type, specimen: s.name, variant: v.name, correct, expected: Object.keys(s.truth).length, wrongVerified, engine: r.engine, misses, ms });
      console.log(`${s.name.padEnd(26)} ${v.name.padEnd(34)} ${correct}/${Object.keys(s.truth).length} ${r.engine} ${ms}ms ${misses.join(" ")}`);
    }
  }
  await worker.terminate();
  fs.writeFileSync(process.argv[3] ?? "docscan-accuracy.json", JSON.stringify(rows, null, 2));
}

if (process.argv[1]?.endsWith("accuracy.ts")) void main();
