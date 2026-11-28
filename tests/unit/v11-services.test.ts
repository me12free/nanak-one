import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (f: string) => readFileSync(path.join(process.cwd(), 'src/lib/services', f), 'utf8');

describe('v1.1 services: closed network and flag-never-merge', () => {
  it.each(['duplicates.ts', 'consistency.ts', 'sweep.ts'])('%s never imports the AI client', (f) => {
    expect(src(f)).not.toMatch(/from '@\/lib\/ai'/);
  });

  it('only caseReview.ts reaches the AI client, and it checks AI_ENABLED first', () => {
    const s = src('caseReview.ts');
    expect(s).toMatch(/from '@\/lib\/ai'/);
    expect(s.indexOf('aiEnabled')).toBeLessThan(s.indexOf('reviewCase('));
  });

  it('duplicate decisions never delete or move patient data', () => {
    const s = src('duplicates.ts');
    expect(s).not.toMatch(/DELETE FROM/i);
    expect(s).not.toMatch(/UPDATE (record_links|source_records|orders|admissions|patients)\b/i);
  });

  it('the background sweep is single-flight through an advisory lock', () => {
    const s = src('sweep.ts');
    expect(s).toMatch(/pg_try_advisory_lock/);
    expect(s).toMatch(/pg_advisory_unlock/);
  });
});
