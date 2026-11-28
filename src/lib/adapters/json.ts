import type { AdapterRow } from '@/lib/contracts';
import type { SourceAdapter } from './types';
import { validateRow } from './validate';

export const jsonAdapter: SourceAdapter = {
  id: 'json',
  async *parse(input: string): AsyncIterable<AdapterRow> {
    let data: unknown;
    try {
      data = JSON.parse(input);
    } catch {
      yield { error: 'payload is not valid JSON', line: 0 };
      return;
    }
    const list =
      Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { records?: unknown }).records)
        ? (data as { records: unknown[] }).records
        : null;
    if (!list) {
      yield { error: 'expected an array of records or {records: [...]}', line: 0 };
      return;
    }
    for (let i = 0; i < list.length; i++) yield validateRow(list[i], i + 1);
  },
};
