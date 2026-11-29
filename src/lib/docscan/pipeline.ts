import { extract, findMrzLines, fromMrz, fromText, type DocType, type ScanResult } from "./extract";

export const MRZ_WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";

export const HAS_MRZ: Record<DocType, boolean> = {
  national_id: true,
  national_id_front: false,
  passport: true,
  refugee_card: true,
  birth_certificate: false,
  birth_notification: false,
  sha_card: false,
};

export interface OcrEngine<I> {
  readText(image: I): Promise<string>;
  readMrz(image: I): Promise<string>;
}

export interface Images<I> {
  full: I;
  mrzCrop: I | null;
}

/** Share of the image height, from the bottom, searched for the MRZ, and how much that strip is enlarged. */
export const MRZ_SHARE = 0.45;
export const MRZ_SCALE = 1.5;

/** Tilts the page detector misses (it handles about 5 degrees); tried only when the first read finds too little. */
export const RETRY_ANGLES = [9, -9];

/** Contrast stretch on luminance, in place on RGBA pixels. */
export function enhance(px: Uint8ClampedArray | Uint8Array): void {
  const hist = new Uint32Array(256);
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {
    const y = (px[i] * 299 + px[i + 1] * 587 + px[i + 2] * 114) / 1000;
    px[i] = y;
    hist[px[i]]++;
  }
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && (acc += hist[lo]) < n * 0.01; lo++);
  for (let acc = 0; hi > 0 && (acc += hist[hi]) < n * 0.01; hi--);
  const span = Math.max(hi - lo, 1);
  for (let i = 0; i < px.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((px[i] - lo) * 255) / span));
    px[i] = px[i + 1] = px[i + 2] = v;
    px[i + 3] = 255;
  }
}

async function readOnce<I>(engine: OcrEngine<I>, img: Images<I>, doc: DocType): Promise<ScanResult> {
  const text = await engine.readText(img.full);
  if (HAS_MRZ[doc]) {
    const sources = (img.mrzCrop ? [await engine.readMrz(img.mrzCrop), text] : [text]).map(findMrzLines).filter((l): l is string[] => !!l);
    const best = bestMrz(sources, doc);
    if (best) return best;
    return fromText(text, doc);
  }
  return extract(text, doc);
}

/** The two OCR passes fail on different characters; try every line-by-line combination and keep the best checked one. */
export function bestMrz(sources: string[][], doc: DocType): ScanResult | null {
  const usable = sources.filter((s) => s.length === sources[0]?.length);
  if (!usable.length) return null;
  const n = usable[0].length;
  let best: ScanResult | null = null;
  let bestScore = -1;
  const combos = usable.length ** n;
  for (let c = 0; c < combos; c++) {
    const lines = Array.from({ length: n }, (_, i) => usable[Math.floor(c / usable.length ** i) % usable.length][i]);
    const r = fromMrz(lines, doc);
    // Prefer readings whose last line still ends in its check digit (OCR often drops it after the filler run).
    const complete = /\d$/.test(lines[1]) ? 1 : 0;
    if (r && (!best || score(r) * 2 + complete > bestScore)) {
      best = r;
      bestScore = score(r) * 2 + complete;
    }
  }
  return best;
}

const score = (r: ScanResult) => (r.engine === "mrz" ? 100 : 0) + r.fields.filter((f) => f.verified).length * 10 + r.fields.length;

const goodEnough = (r: ScanResult, doc: DocType) => (HAS_MRZ[doc] ? r.engine === "mrz" : r.fields.length >= 4);

export async function readDocument<I>(engine: OcrEngine<I>, first: Images<I>, doc: DocType, rotated?: (deg: number) => Promise<Images<I>>): Promise<ScanResult> {
  let best = await readOnce(engine, first, doc);
  if (!rotated) return best;
  for (const deg of RETRY_ANGLES) {
    if (goodEnough(best, doc)) break;
    const r = await readOnce(engine, await rotated(deg), doc);
    if (score(r) > score(best)) best = r;
  }
  return best;
}
