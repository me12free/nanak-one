import fs from 'node:fs';
import path from 'node:path';

/** Synthetic birth certificate numbers for seeded children; written to the dev DB by demo-documents.ts. */
export const DEMO_BIRTH_CERTIFICATES: Record<string, string> = { 'DEMO-000407': '9900407' };
export const DEMO_BIRTH_NOTIFICATIONS: Record<string, string> = { 'DEMO-000407': '9910407' };

export interface SeedPatient {
  mrn: string;
  given: string;
  middle: string | null;
  family: string;
  dob: string;
  sex: 'female' | 'male';
  nationalId: string | null;
  sha: string | null;
  guardian: string | null;
  photo: string | null;
}

const FIX = path.join(__dirname, '..', 'fixtures');

/** Reads the seeded registration record, guardian and photo for one MRN, so every specimen matches a real demo file. */
export function seedPatient(mrn: string): SeedPatient {
  const records = JSON.parse(fs.readFileSync(path.join(FIX, 'records.json'), 'utf8')) as { origin: string; identity: Record<string, string | undefined> }[];
  const extras = JSON.parse(fs.readFileSync(path.join(FIX, 'extras.json'), 'utf8')) as {
    guardians: { mrn: string; guardianName: string; isPrimary?: boolean }[];
    photos: { mrn: string; file: string }[];
  };
  const r = records.find((x) => x.origin === 'registration' && x.identity.mrn === mrn) ?? records.find((x) => x.identity.mrn === mrn);
  if (!r) throw new Error(`no fixture record for ${mrn}`);
  const i = r.identity;
  const g = extras.guardians.filter((x) => x.mrn === mrn).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))[0];
  const ph = extras.photos.find((x) => x.mrn === mrn);
  return {
    mrn,
    given: i.givenName ?? '',
    middle: i.middleNames ?? null,
    family: i.familyName ?? '',
    dob: i.rawDob ?? '',
    sex: i.rawSex === 'female' ? 'female' : 'male',
    nationalId: i.nationalId ?? null,
    sha: i.shaNumber ?? null,
    guardian: g?.guardianName ?? null,
    photo: ph ? path.join(FIX, ph.file) : null,
  };
}
