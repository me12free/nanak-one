import { timingSafeEqual } from 'node:crypto';
import type { ConfirmIdentifier } from '@/lib/contracts';

export interface PatientIdentifiersOnFile {
  /** Only a full-precision date of birth can be compared. */
  dob: string | null;
  mrn: string;
  phone: string | null;
  nationalIdBidx: Buffer | null;
}

export type IdentifierCheck = { ok: true } | { ok: false; reason: 'mismatch' | 'not_on_file' | 'too_few' };

export function identifiersOnFileCount(onFile: PatientIdentifiersOnFile): number {
  return 1 + (onFile.dob ? 1 : 0) + (onFile.phone ? 1 : 0) + (onFile.nationalIdBidx ? 1 : 0);
}

function same(a: string | Buffer, b: string | Buffer): boolean {
  const x = Buffer.isBuffer(a) ? a : Buffer.from(a);
  const y = Buffer.isBuffer(b) ? b : Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Compares what the clerk read off the incoming record with the patient on file. Every given identifier must match. */
export function checkConfirmIdentifiers(
  onFile: PatientIdentifiersOnFile,
  given: readonly ConfirmIdentifier[],
  nationalIdIndex: (raw: string) => Buffer | null,
): IdentifierCheck {
  let notOnFile = false;
  let mismatch = false;
  for (const g of given) {
    const v = g.value.trim();
    switch (g.kind) {
      case 'dob':
        if (!onFile.dob) notOnFile = true;
        else if (!same(v, onFile.dob)) mismatch = true;
        break;
      case 'mrn_last4':
        if (!same(v.toUpperCase(), onFile.mrn.slice(-4).toUpperCase())) mismatch = true;
        break;
      case 'phone_last4':
        if (!onFile.phone) notOnFile = true;
        else if (!same(v.replace(/\D/g, ''), onFile.phone.slice(-4))) mismatch = true;
        break;
      case 'national_id': {
        const idx = nationalIdIndex(v);
        if (!onFile.nationalIdBidx) notOnFile = true;
        else if (!idx || !same(idx, onFile.nationalIdBidx)) mismatch = true;
        break;
      }
    }
  }
  if (mismatch) return { ok: false, reason: 'mismatch' };
  if (notOnFile) return { ok: false, reason: 'not_on_file' };
  if (given.length < Math.min(2, identifiersOnFileCount(onFile))) return { ok: false, reason: 'too_few' };
  return { ok: true };
}
