import { writeFileSync } from 'node:fs';
import path from 'node:path';

export const AGE_BINS = ['0-2', '3-9', '10-19', '20-29', '30-39', '40-49', '50-59', '60-69', 'more than 70'] as const;
export const RACES = ['East Asian', 'Indian', 'Black', 'White', 'Middle Eastern', 'Latino_Hispanic', 'Southeast Asian'] as const;

export const AGE_GROUPS: { label: string; bins: number[] }[] = [
  { label: '0-2', bins: [0] },
  { label: '3-9', bins: [1] },
  { label: '10-19', bins: [2] },
  { label: '20-39', bins: [3, 4] },
  { label: '40-59', bins: [5, 6] },
  { label: '60+', bins: [7, 8] },
];

export function dataRoot(): string {
  const dir = process.env.FACE_BENCH_DATA;
  if (!dir || !path.isAbsolute(dir)) throw new Error('Set FACE_BENCH_DATA to an absolute directory outside the repo (see README.md)');
  return dir;
}

export function writeResults(name: string, data: unknown): string {
  const file = path.join(process.cwd(), 'scripts/benchmarks/face/results', name);
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return file;
}

export function round(x: number, d = 4): number {
  return Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : x;
}
