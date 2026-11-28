import type { AdapterId } from '@/lib/contracts';
import { csvAdapter } from './csv';
import { jsonAdapter } from './json';
import type { SourceAdapter } from './types';

export * from './types';
export { parseCsv } from './csv';
export { importRecords } from './pipeline';

export function getAdapter(id: AdapterId): SourceAdapter {
  return id === 'csv' ? csvAdapter : jsonAdapter;
}
