import type { FormKey, ScannedField, ScanResult } from "./extract";

export interface SideConflict {
  key: FormKey;
  label: string;
  back: string;
  front: string;
}

export interface MergedSides {
  fields: ScannedField[];
  conflicts: SideConflict[];
}

const ID_KEYS: FormKey[] = ["nationalId", "passportNumber", "refugeeNumber", "birthCertificate", "shaNumber"];

export function sameValue(key: FormKey, a: string, b: string): boolean {
  const norm = (v: string) => (ID_KEYS.includes(key) ? v.toUpperCase().replace(/[^A-Z0-9]/g, "") : v.trim().toLowerCase().replace(/\s+/g, " "));
  return norm(a) === norm(b);
}

/**
 * Combines the back (MRZ) and the front (printed text) of one card. Agreeing values keep the back's value and its
 * check-digit status; a field only one side has is kept as read; disagreeing fields are reported and never prefilled.
 */
export function mergeSides(back: ScanResult | null, front: ScanResult | null): MergedSides {
  const b = back?.fields ?? [];
  const f = front?.fields ?? [];
  const keys = [...new Set([...b.map((x) => x.key), ...f.map((x) => x.key)])];
  const fields: ScannedField[] = [];
  const conflicts: SideConflict[] = [];
  for (const key of keys) {
    const fromBack = b.find((x) => x.key === key);
    const fromFront = f.find((x) => x.key === key);
    if (fromBack && fromFront && !sameValue(key, fromBack.value, fromFront.value)) {
      conflicts.push({ key, label: fromBack.label, back: fromBack.value, front: fromFront.value });
      continue;
    }
    const chosen = fromBack ?? fromFront;
    if (chosen) fields.push(chosen);
  }
  return { fields, conflicts };
}
