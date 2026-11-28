export type Point = [number, number];

/** SFace reference positions of the 5 landmarks in a 112x112 crop (right eye, left eye, nose, right mouth, left mouth). */
export const SFACE_REF: Point[] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** Least-squares similarity transform (scale, rotation, translation) mapping src to dst: x' = a x - b y + tx, y' = b x + a y + ty. */
export function similarityTransform(src: Point[], dst: Point[]): { a: number; b: number; tx: number; ty: number } {
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i][0]; sy += src[i][1]; dx += dst[i][0]; dy += dst[i][1];
  }
  sx /= n; sy /= n; dx /= n; dy /= n;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < n; i++) {
    const x = src[i][0] - sx, y = src[i][1] - sy;
    const u = dst[i][0] - dx, v = dst[i][1] - dy;
    num1 += x * u + y * v;
    num2 += x * v - y * u;
    den += x * x + y * y;
  }
  const a = den ? num1 / den : 1;
  const b = den ? num2 / den : 0;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

export interface RgbImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Warps an RGB image into a size x size crop with bilinear sampling, using the inverse of the similarity transform. */
export function warpAffine(img: RgbImage, t: { a: number; b: number; tx: number; ty: number }, size = 112): RgbImage {
  const det = t.a * t.a + t.b * t.b || 1;
  const out = new Uint8Array(size * size * 3);
  const { data, width, height } = img;
  for (let v = 0; v < size; v++) {
    for (let u = 0; u < size; u++) {
      const px = u - t.tx, py = v - t.ty;
      const x = (t.a * px + t.b * py) / det;
      const y = (-t.b * px + t.a * py) / det;
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const o = (v * size + u) * 3;
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (const [ox, oy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
          const xx = x0 + ox, yy = y0 + oy;
          if (w === 0 || xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          acc += w * data[(yy * width + xx) * 3 + c];
        }
        out[o + c] = Math.max(0, Math.min(255, Math.round(acc)));
      }
    }
  }
  return { data: out, width: size, height: size };
}

export function alignFace(img: RgbImage, landmarks: Point[], size = 112): RgbImage {
  return warpAffine(img, similarityTransform(landmarks, SFACE_REF), size);
}

export function flipHorizontal(img: RgbImage): RgbImage {
  const out = new Uint8Array(img.data.length);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 3, d = (y * img.width + (img.width - 1 - x)) * 3;
      out[d] = img.data[s]; out[d + 1] = img.data[s + 1]; out[d + 2] = img.data[s + 2];
    }
  return { data: out, width: img.width, height: img.height };
}

/** Variance of the 4-neighbour Laplacian on the grey image: low values mean a blurred face. */
export function sharpness(img: RgbImage): number {
  const { width: w, height: h, data } = img;
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * data[i * 3] + 0.587 * data[i * 3 + 1] + 0.114 * data[i * 3 + 2];
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
      sum += l; sq += l * l; n++;
    }
  if (!n) return 0;
  const mean = sum / n;
  return sq / n - mean * mean;
}

/** Nose offset from the eye midpoint along the eye line, relative to eye distance: about 0 frontal, larger when turned. Head tilt (roll) does not count. */
export function yawRatio(lm: Point[]): number {
  const [re, le, nose] = lm;
  const ex = le[0] - re[0], ey = le[1] - re[1];
  const eyeDist = Math.hypot(ex, ey) || 1;
  const mx = (re[0] + le[0]) / 2, my = (re[1] + le[1]) / 2;
  return Math.abs(((nose[0] - mx) * ex + (nose[1] - my) * ey) / eyeDist) / eyeDist;
}
