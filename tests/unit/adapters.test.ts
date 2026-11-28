import { describe, expect, it } from 'vitest';
import type { AdapterRow, SourceRecordInput } from '@/lib/contracts';
import { csvAdapter, parseCsv } from '@/lib/adapters/csv';
import { jsonAdapter } from '@/lib/adapters/json';
import { isRejected } from '@/lib/adapters/types';

async function collect(it: AsyncIterable<AdapterRow>): Promise<AdapterRow[]> {
  const out: AdapterRow[] = [];
  for await (const r of it) out.push(r);
  return out;
}

const valid: SourceRecordInput = {
  origin: 'lab',
  originRef: 'LAB-DEMO-0001',
  title: 'Malaria RDT',
  recordedAt: '2026-11-27T08:00:00+03:00',
  identity: { rawName: 'Demo Patient One', rawDob: '1990-03-04', rawSex: 'female', phone: '+254700000001' },
  clinical: { observations: [{ code: 'MALARIA_RDT', rawName: 'Malaria RDT', valueText: 'Positive', flag: 'POS', effectiveAt: '2026-11-27T08:00:00+03:00' }] },
};

describe('json adapter', () => {
  it('accepts an array of records', async () => {
    const rows = await collect(jsonAdapter.parse(JSON.stringify([valid, valid])));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => !isRejected(r))).toBe(true);
  });

  it('accepts {records: [...]}', async () => {
    const rows = await collect(jsonAdapter.parse(JSON.stringify({ records: [valid] })));
    expect(rows).toHaveLength(1);
    expect((rows[0] as SourceRecordInput).originRef).toBe('LAB-DEMO-0001');
  });

  it('rejects invalid rows with line numbers and field paths, never values', async () => {
    const bad = { ...valid, origin: 'nowhere', identity: { rawName: 'Secret Name Value' } };
    const rows = await collect(jsonAdapter.parse(JSON.stringify([valid, bad])));
    expect(isRejected(rows[0])).toBe(false);
    const rej = rows[1];
    expect(isRejected(rej)).toBe(true);
    if (isRejected(rej)) {
      expect(rej.line).toBe(2);
      expect(rej.error).toContain('origin');
      expect(rej.error).not.toContain('nowhere');
      expect(rej.error).not.toContain('Secret');
    }
  });

  it('rejects unknown keys (strict schema)', async () => {
    const rows = await collect(jsonAdapter.parse(JSON.stringify([{ ...valid, extra: 1 }])));
    expect(isRejected(rows[0])).toBe(true);
  });

  it('reports a malformed payload once', async () => {
    const rows = await collect(jsonAdapter.parse('{not json'));
    expect(rows).toEqual([{ error: 'payload is not valid JSON', line: 0 }]);
  });

  it('reports a payload that is not a list', async () => {
    const rows = await collect(jsonAdapter.parse('{"a":1}'));
    expect(rows).toHaveLength(1);
    expect(isRejected(rows[0])).toBe(true);
  });
});

describe('csv parser', () => {
  it('handles quotes, doubled quotes, embedded commas and newlines, CRLF', () => {
    const rows = parseCsv('a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n1,2,3\n');
    expect(rows).toHaveLength(3);
    expect(rows[1].cells).toEqual(['x, y', 'say "hi"', 'line1\nline2']);
    expect(rows[2]).toEqual({ cells: ['1', '2', '3'], line: 4 });
  });

  it('strips a BOM and skips blank lines', () => {
    const rows = parseCsv('﻿a,b\n\n1,2\n');
    expect(rows.map((r) => r.cells)).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });
});

describe('csv adapter', () => {
  const mapping = {
    '@origin': 'lab',
    lab_no: 'originRef',
    test: 'title',
    collected: 'recordedAt',
    patient_name: 'identity.rawName',
    dob: 'identity.rawDob',
    sex: 'identity.rawSex',
    code: 'obs.code',
    analyte: 'obs.rawName',
    result: 'obs.valueNum',
    units: 'obs.unit',
    flag: 'obs.flag',
  };
  const csv = [
    'lab_no,test,collected,patient_name,dob,sex,code,analyte,result,units,flag',
    'LAB-DEMO-9,Full blood count,2026-11-27T08:00:00+03:00,Demo Patient Two,04/03/1990,female,HB,Haemoglobin,8.1,g/dL,L',
    'LAB-DEMO-9,Full blood count,2026-11-27T08:00:00+03:00,Demo Patient Two,04/03/1990,female,WBC,White cells,6.2,10^9/L,N',
    'LAB-DEMO-10,Malaria RDT,2026-11-27T09:00:00+03:00,Demo Patient Three,,male,MALARIA_RDT,Malaria RDT,,,POS',
  ].join('\n');

  it('maps columns and merges observations for the same record', async () => {
    const rows = await collect(csvAdapter.parse(csv, { mapping }));
    expect(rows).toHaveLength(2);
    const first = rows[0] as SourceRecordInput;
    expect(first.origin).toBe('lab');
    expect(first.identity.rawName).toBe('Demo Patient Two');
    expect(first.clinical?.observations).toHaveLength(2);
    expect(first.clinical?.observations?.[0]).toMatchObject({ code: 'HB', valueNum: 8.1, flag: 'L', effectiveAt: '2026-11-27T08:00:00+03:00' });
    const second = rows[1] as SourceRecordInput;
    expect(second.identity.rawDob).toBeUndefined();
    expect(second.clinical?.observations?.[0].valueNum).toBeUndefined();
  });

  it('rejects rows that fail validation with the csv line number', async () => {
    const bad = csv + '\nLAB-DEMO-11,FBC,not-a-date,Demo Patient Four,,female,HB,Haemoglobin,abc,g/dL,L';
    const rows = await collect(csvAdapter.parse(bad, { mapping }));
    const rej = rows[2];
    expect(isRejected(rej)).toBe(true);
    if (isRejected(rej)) {
      expect(rej.line).toBe(5);
      expect(rej.error).not.toContain('Demo Patient Four');
    }
  });

  it('uses canonical header names when no mapping is given', async () => {
    const plain = 'origin,originRef,title,recordedAt,identity.rawName\npharmacy,PH-DEMO-1,Dispense,2026-11-27T10:00:00Z,Demo Patient Five\n';
    const rows = await collect(csvAdapter.parse(plain));
    expect(isRejected(rows[0])).toBe(false);
    expect((rows[0] as SourceRecordInput).origin).toBe('pharmacy');
  });
});
