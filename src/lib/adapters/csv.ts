import type { AdapterRow } from '@/lib/contracts';
import type { ParseOptions, SourceAdapter } from './types';
import { validateRow } from './validate';

/** RFC 4180: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF or LF. Returns rows with their starting line. */
export function parseCsv(input: string): { cells: string[]; line: number }[] {
  const rows: { cells: string[]; line: number }[] = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  const text = input.startsWith('﻿') ? input.slice(1) : input;
  const endRow = () => {
    cells.push(field);
    field = '';
    if (!(cells.length === 1 && cells[0] === '')) rows.push({ cells, line: rowLine });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (c === '\n') line++;
        field += c;
      }
      continue;
    }
    if (c === '"' && field === '') inQuotes = true;
    else if (c === ',') {
      cells.push(field);
      field = '';
    } else if (c === '\r') {
      if (text[i + 1] !== '\n') {
        endRow();
        line++;
        rowLine = line;
      }
    } else if (c === '\n') {
      endRow();
      line++;
      rowLine = line;
    } else field += c;
  }
  if (field !== '' || cells.length > 0) endRow();
  return rows;
}

const NUMERIC_OBS = new Set(['valueNum', 'refLow', 'refHigh']);

type Obj = Record<string, unknown>;

function setPath(target: Obj, path: string, value: string) {
  const parts = path.split('.');
  let cur: Obj = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[parts[parts.length - 1]] = value;
}

function buildRow(header: string[], cells: string[], mapping: Record<string, string>): { record: Obj; obs: Obj | null } {
  const record: Obj = { identity: {} };
  const obs: Obj = {};
  for (const [key, val] of Object.entries(mapping)) {
    if (key.startsWith('@')) setPath(record, key.slice(1), val);
  }
  header.forEach((col, idx) => {
    const target = mapping[col] ?? (Object.keys(mapping).length === 0 ? col : undefined);
    const raw = (cells[idx] ?? '').trim();
    if (!target || raw === '') return;
    if (target.startsWith('obs.')) {
      const k = target.slice(4);
      if (NUMERIC_OBS.has(k)) {
        const n = Number(raw);
        obs[k] = Number.isFinite(n) ? n : raw;
      } else obs[k] = raw;
    } else setPath(record, target, raw);
  });
  return { record, obs: Object.keys(obs).length ? obs : null };
}

export const csvAdapter: SourceAdapter = {
  id: 'csv',
  async *parse(input: string, opts?: ParseOptions): AsyncIterable<AdapterRow> {
    const rows = parseCsv(input);
    if (rows.length === 0) return;
    const header = rows[0].cells.map((h) => h.trim());
    const mapping = opts?.mapping ?? {};
    const merged = new Map<string, { record: Obj; line: number }>();
    const order: string[] = [];
    for (const { cells, line } of rows.slice(1)) {
      const { record, obs } = buildRow(header, cells, mapping);
      const key = `${String(record.origin ?? '')}\u0000${String(record.originRef ?? `line-${line}`)}`;
      let entry = merged.get(key);
      if (!entry) {
        entry = { record, line };
        merged.set(key, entry);
        order.push(key);
      }
      if (obs) {
        if (obs.effectiveAt === undefined && typeof entry.record.recordedAt === 'string') obs.effectiveAt = entry.record.recordedAt;
        const clinical = (entry.record.clinical ??= {}) as Obj;
        const list = (clinical.observations ??= []) as Obj[];
        list.push(obs);
      }
    }
    for (const key of order) {
      const { record, line } = merged.get(key)!;
      yield validateRow(record, line);
    }
  },
};
