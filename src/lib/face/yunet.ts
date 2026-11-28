import type { Point } from './align';

export interface Detection {
  box: [number, number, number, number];
  landmarks: Point[];
  score: number;
}

export type YunetOutputs = Record<string, { data: ArrayLike<number> }>;

const STRIDES = [8, 16, 32] as const;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Decodes YuNet 2023mar heads (cls, obj, bbox, kps per stride) for a padded input of width x height. */
export function decodeYunet(out: YunetOutputs, width: number, height: number, scoreMin: number): Detection[] {
  const dets: Detection[] = [];
  for (const s of STRIDES) {
    const cols = Math.floor(width / s), rows = Math.floor(height / s);
    const cls = out[`cls_${s}`].data, obj = out[`obj_${s}`].data, bbox = out[`bbox_${s}`].data, kps = out[`kps_${s}`].data;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
        if (score < scoreMin) continue;
        const cx = (c + bbox[i * 4]) * s, cy = (r + bbox[i * 4 + 1]) * s;
        const w = Math.exp(bbox[i * 4 + 2]) * s, h = Math.exp(bbox[i * 4 + 3]) * s;
        const landmarks: Point[] = [];
        for (let k = 0; k < 5; k++) landmarks.push([(kps[i * 10 + 2 * k] + c) * s, (kps[i * 10 + 2 * k + 1] + r) * s]);
        dets.push({ box: [cx - w / 2, cy - h / 2, w, h], landmarks, score });
      }
  }
  return dets;
}

function iou(a: Detection['box'], b: Detection['box']): number {
  const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]), y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a[2] * a[3] + b[2] * b[3] - inter || 1);
}

export function nms(dets: Detection[], thr: number): Detection[] {
  const sorted = [...dets].sort((a, b) => b.score - a.score);
  const keep: Detection[] = [];
  for (const d of sorted) if (keep.every((k) => iou(k.box, d.box) < thr)) keep.push(d);
  return keep;
}
