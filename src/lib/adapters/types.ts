import type { AdapterId, AdapterRow } from '@/lib/contracts';

export interface ParseOptions {
  mapping?: Record<string, string>;
}

export interface SourceAdapter {
  id: AdapterId;
  parse(input: string, opts?: ParseOptions): AsyncIterable<AdapterRow>;
}

export type RejectedRow = { error: string; line: number };

export function isRejected(row: AdapterRow): row is RejectedRow {
  return 'error' in row && 'line' in row && !('origin' in row);
}
