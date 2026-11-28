import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkConfirmIdentifiers, type PatientIdentifiersOnFile } from '@/lib/services/linkIdentifiers';

const idx = (raw: string) => (raw.replace(/\W/g, '').length >= 4 ? createHash('sha256').update(raw.replace(/\W/g, '').toUpperCase()).digest() : null);
const full: PatientIdentifiersOnFile = { dob: '1971-02-03', mrn: 'DEMO-000233', phone: '254700000001', nationalIdBidx: idx('ID-DEMO-1001') };
const tempOnly: PatientIdentifiersOnFile = { dob: null, mrn: 'DEMO-TMP-0003', phone: null, nationalIdBidx: null };

describe('server-side two-identifier check on link confirm', () => {
  it('accepts two matching identifiers of any supported kind', () => {
    expect(checkConfirmIdentifiers(full, [{ kind: 'dob', value: '1971-02-03' }, { kind: 'mrn_last4', value: '0233' }], idx)).toEqual({ ok: true });
    expect(checkConfirmIdentifiers(full, [{ kind: 'phone_last4', value: '0001' }, { kind: 'national_id', value: 'id-demo-1001' }], idx)).toEqual({ ok: true });
  });

  it('refuses when any identifier does not match', () => {
    expect(checkConfirmIdentifiers(full, [{ kind: 'dob', value: '1958-10-11' }, { kind: 'mrn_last4', value: '0233' }], idx)).toEqual({ ok: false, reason: 'mismatch' });
    expect(checkConfirmIdentifiers(full, [{ kind: 'dob', value: '1971-02-03' }, { kind: 'mrn_last4', value: '0417' }], idx)).toEqual({ ok: false, reason: 'mismatch' });
    expect(checkConfirmIdentifiers(full, [{ kind: 'national_id', value: 'ID-DEMO-9999' }, { kind: 'mrn_last4', value: '0233' }], idx)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('refuses one identifier when the patient has two or more on file', () => {
    expect(checkConfirmIdentifiers(full, [{ kind: 'mrn_last4', value: '0233' }], idx)).toEqual({ ok: false, reason: 'too_few' });
  });

  it('accepts one identifier for a patient with only a temporary MRN on file', () => {
    expect(checkConfirmIdentifiers(tempOnly, [{ kind: 'mrn_last4', value: '0003' }], idx)).toEqual({ ok: true });
  });

  it('reports an identifier the patient does not have instead of passing it', () => {
    expect(checkConfirmIdentifiers(tempOnly, [{ kind: 'mrn_last4', value: '0003' }, { kind: 'dob', value: '1990-01-01' }], idx)).toEqual({ ok: false, reason: 'not_on_file' });
  });

  it('does not match a partial date of birth', () => {
    expect(checkConfirmIdentifiers(full, [{ kind: 'dob', value: '1971-02' }, { kind: 'mrn_last4', value: '0233' }], idx)).toEqual({ ok: false, reason: 'mismatch' });
  });
});
