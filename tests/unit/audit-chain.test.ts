import { describe, expect, it } from 'vitest';
import { auditHash, canonicalJson, type AuditRowForHash } from '@/lib/audit';

interface Row extends AuditRowForHash {
  id: number;
  prev: Buffer | null;
  hash: Buffer;
}

function build(n: number): Row[] {
  const rows: Row[] = [];
  let prev: Buffer | null = null;
  for (let i = 1; i <= n; i++) {
    const base: AuditRowForHash = {
      at: new Date(Date.UTC(2026, 10, 28, 20, 0, i)),
      actorUserId: '00000000-0000-4000-8000-00000000000' + (i % 3),
      actorRole: 'nurse',
      action: i % 2 ? 'patient.view' : 'link.confirm',
      entityType: 'patient',
      entityId: String(i),
      patientId: null,
      details: { step: i, tags: ['a', 'b'] },
      requestId: 'r' + i,
    };
    const hash = auditHash(prev, base);
    rows.push({ ...base, id: i, prev, hash });
    prev = hash;
  }
  return rows;
}

function verify(rows: Row[]): { ok: boolean; firstBrokenId: number | null } {
  let prev: Buffer | null = null;
  for (const r of rows) {
    const prevOk = prev === null ? r.prev === null : r.prev !== null && r.prev.equals(prev);
    if (!prevOk || !auditHash(prev, r).equals(r.hash)) return { ok: false, firstBrokenId: r.id };
    prev = r.hash;
  }
  return { ok: true, firstBrokenId: null };
}

describe('canonicalJson', () => {
  it('ignores key order and undefined values', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, 'x'] } })).toBe(canonicalJson({ a: { c: [1, 'x'], d: 2 }, b: 1, z: undefined }));
  });
});

describe('audit hash chain', () => {
  it('verifies an untouched chain', () => {
    expect(verify(build(10))).toEqual({ ok: true, firstBrokenId: null });
  });

  it('is deterministic', () => {
    expect(build(3)[2].hash.equals(build(3)[2].hash)).toBe(true);
  });

  it('detects a changed field', () => {
    const rows = build(10);
    rows[4] = { ...rows[4], action: 'link.undo' };
    expect(verify(rows)).toEqual({ ok: false, firstBrokenId: 5 });
  });

  it('detects changed details', () => {
    const rows = build(6);
    rows[2] = { ...rows[2], details: { step: 99, tags: ['a', 'b'] } };
    expect(verify(rows).firstBrokenId).toBe(3);
  });

  it('detects a removed row', () => {
    const rows = build(10);
    rows.splice(6, 1);
    expect(verify(rows)).toEqual({ ok: false, firstBrokenId: 8 });
  });

  it('detects a rehashed row that breaks the link to its successor', () => {
    const rows = build(5);
    const forged = { ...rows[1], action: 'auth.logout' };
    forged.hash = auditHash(forged.prev, forged);
    rows[1] = forged;
    expect(verify(rows).firstBrokenId).toBe(3);
  });
});
