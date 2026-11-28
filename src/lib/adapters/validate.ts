import type { z } from 'zod';
import { SourceRecordInput, type AdapterRow } from '@/lib/contracts';

export function describeIssues(error: z.ZodError): string {
  const parts = error.issues.slice(0, 5).map((i) => `${i.path.join('.') || 'record'}: ${i.code}`);
  return `invalid ${parts.join('; ')}`;
}

export function validateRow(raw: unknown, line: number): AdapterRow {
  const r = SourceRecordInput.safeParse(raw);
  if (!r.success) return { error: describeIssues(r.error), line };
  return r.data;
}
