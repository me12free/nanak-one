import { createHash } from 'node:crypto';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { InferenceSession, Tensor } from 'onnxruntime-node';
import { alignFace, flipHorizontal, sharpness, yawRatio, type RgbImage } from './align';
import { CALIBRATION, fuse, l2normalize } from './compare';
import { decodeYunet, nms, type Detection } from './yunet';

const DET_FILE = 'face_detection_yunet_2023mar.onnx';
const REC_FILE = 'face_recognition_sface_2021dec.onnx';
const DET_SIZE = 640;

/** Pinned digests: a model file that does not match is never loaded. */
export const MODEL_SHA256: Record<string, string> = {
  [DET_FILE]: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  [REC_FILE]: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
};

export const MODEL_ID = 'yunet-2023mar+sface-2021dec';

function modelsDir(): string {
  return process.env.FACE_MODELS_DIR ?? path.join(process.cwd(), 'models/face');
}

interface Runtime {
  ort: typeof import('onnxruntime-node');
  det: InferenceSession;
  rec: InferenceSession;
}

const g = globalThis as unknown as { __faceRt?: Promise<Runtime | null> };

async function loadSession(ort: Runtime['ort'], file: string): Promise<InferenceSession> {
  const bytes = await readFile(path.join(modelsDir(), file));
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== MODEL_SHA256[file]) throw new Error(`model digest mismatch: ${file}`);
  return ort.InferenceSession.create(bytes, { logSeverityLevel: 3, intraOpNumThreads: 2, interOpNumThreads: 1 });
}

async function load(): Promise<Runtime | null> {
  try {
    await access(path.join(modelsDir(), DET_FILE));
    await access(path.join(modelsDir(), REC_FILE));
    const ort = await import('onnxruntime-node');
    const [det, rec] = await Promise.all([loadSession(ort, DET_FILE), loadSession(ort, REC_FILE)]);
    return { ort, det, rec };
  } catch (err) {
    console.error(`face runtime unavailable: ${(err as Error).message}`);
    return null;
  }
}

export function runtime(): Promise<Runtime | null> {
  g.__faceRt ??= load();
  return g.__faceRt;
}

export async function modelsAvailable(): Promise<boolean> {
  return (await runtime()) !== null;
}

export async function decodeRgb(image: Buffer | Uint8Array, maxSide = 1280): Promise<RgbImage> {
  const { data, info } = await sharp(image, { limitInputPixels: 4_000_000 })
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

async function detect(rt: Runtime, img: RgbImage): Promise<Detection[]> {
  const scale = Math.min(DET_SIZE / img.width, DET_SIZE / img.height, 1);
  const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
  const small = await sharp(Buffer.from(img.data), { raw: { width: img.width, height: img.height, channels: 3 } })
    .resize(w, h, { fit: 'fill' })
    .raw()
    .toBuffer();
  const plane = DET_SIZE * DET_SIZE;
  const input = new Float32Array(3 * plane);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 3, d = y * DET_SIZE + x;
      input[d] = small[s + 2];
      input[plane + d] = small[s + 1];
      input[2 * plane + d] = small[s];
    }
  const out = await rt.det.run({ input: new rt.ort.Tensor('float32', input, [1, 3, DET_SIZE, DET_SIZE]) });
  const dets = nms(decodeYunet(out as Record<string, Tensor & { data: Float32Array }>, DET_SIZE, DET_SIZE, CALIBRATION.detector.scoreMin), CALIBRATION.detector.nms);
  return dets.map((d) => ({
    score: d.score,
    box: [d.box[0] / scale, d.box[1] / scale, d.box[2] / scale, d.box[3] / scale],
    landmarks: d.landmarks.map(([x, y]) => [x / scale, y / scale] as [number, number]),
  }));
}

async function embedAligned(rt: Runtime, face: RgbImage): Promise<Float32Array> {
  const plane = 112 * 112;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = face.data[i * 3];
    input[plane + i] = face.data[i * 3 + 1];
    input[2 * plane + i] = face.data[i * 3 + 2];
  }
  const out = await rt.rec.run({ data: new rt.ort.Tensor('float32', input, [1, 3, 112, 112]) });
  return l2normalize(out.fc1.data as Float32Array);
}

export type QualityFailure = 'no_face' | 'several_faces' | 'too_small' | 'low_score' | 'blurry' | 'turned';

export type Analysis =
  | { ok: true; embedding: Float32Array; detScore: number; facePx: number; sharpness: number; yaw: number }
  | { ok: false; reason: QualityFailure | 'unavailable' };

export interface AnalyseOptions {
  /** 'live' rejects frames with more than one face; 'card' and 'enrol' take the largest face. */
  mode: 'live' | 'card' | 'enrol';
  /** Skip the quality gate (used for enrolment from a curated photo on file). */
  gate?: boolean;
  /** Average with the horizontally flipped face (default on). */
  tta?: boolean;
}

/** Detects, gates on quality, aligns to 112x112 and embeds with flip test-time augmentation. */
export async function analyse(image: Buffer | Uint8Array | RgbImage, opts: AnalyseOptions): Promise<Analysis> {
  const rt = await runtime();
  if (!rt) return { ok: false, reason: 'unavailable' };
  const img = 'data' in image && 'width' in image ? image : await decodeRgb(image);
  const dets = await detect(rt, img);
  if (dets.length === 0) return { ok: false, reason: 'no_face' };
  const q = CALIBRATION.quality;
  const sorted = [...dets].sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  if (opts.mode === 'live' && sorted.length > 1 && sorted[1].box[2] >= sorted[0].box[2] * 0.5) return { ok: false, reason: 'several_faces' };
  const d = sorted[0];
  const facePx = Math.min(d.box[2], d.box[3]);
  const aligned = alignFace(img, d.landmarks);
  const sharp = sharpness(aligned);
  const yaw = yawRatio(d.landmarks);
  if (opts.gate !== false) {
    if (facePx < (opts.mode === 'card' ? q.minCardFacePx : q.minFacePx)) return { ok: false, reason: 'too_small' };
    if (d.score < q.minDetScore) return { ok: false, reason: 'low_score' };
    if (sharp < q.minSharpness) return { ok: false, reason: 'blurry' };
    if (yaw > q.maxYawRatio) return { ok: false, reason: 'turned' };
  }
  const plain = await embedAligned(rt, aligned);
  const embedding = opts.tta === false ? plain : fuse([plain, await embedAligned(rt, flipHorizontal(aligned))]);
  return { ok: true, embedding, detScore: d.score, facePx, sharpness: sharp, yaw };
}

/** Face boxes and landmarks in the image's own pixel coordinates, largest first. */
export async function detectFaces(image: Buffer | Uint8Array): Promise<{ width: number; height: number; faces: Detection[] } | null> {
  const rt = await runtime();
  if (!rt) return null;
  const img = await decodeRgb(image, 4096);
  const faces = (await detect(rt, img)).sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  return { width: img.width, height: img.height, faces };
}

/** Mean absolute grey-level difference between consecutive frames, at 64x48. A still image sent several times scores about 0. */
export async function frameMotion(frames: Uint8Array[]): Promise<number> {
  const grey = await Promise.all(
    frames.map((f) => sharp(f, { limitInputPixels: 4_000_000 }).resize(64, 48, { fit: 'fill' }).greyscale().raw().toBuffer()),
  );
  let max = 0;
  for (let i = 1; i < grey.length; i++) {
    let sum = 0;
    for (let j = 0; j < grey[i].length; j++) sum += Math.abs(grey[i][j] - grey[i - 1][j]);
    max = Math.max(max, sum / grey[i].length);
  }
  return max;
}
