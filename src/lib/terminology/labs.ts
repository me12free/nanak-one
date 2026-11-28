import jaroWinkler from 'talisman/metrics/jaro-winkler';

export interface LabTest {
  code: string;
  display: string;
  /** Checked against the LOINC table; null where no single code fits the local test. */
  loinc: string | null;
  synonyms: string[];
}

export const LAB_TESTS: readonly LabTest[] = [
  {
    code: 'FBC', display: 'Full blood count', loinc: '58410-2',
    synonyms: ['cbc', 'fbc', 'full blood count', 'complete blood count', 'full haemogram', 'haemogram', 'hemogram', 'tbc', 'blood count', 'cbc w diff', 'cbc with differential', 'full blood picture', 'fbp'],
  },
  { code: 'HB', display: 'Haemoglobin', loinc: '718-7', synonyms: ['hb', 'hgb', 'haemoglobin', 'hemoglobin', 'hb level'] },
  {
    code: 'UEC', display: 'Urea, electrolytes and creatinine', loinc: '24362-6',
    synonyms: ['u and e', 'ue', 'uec', 'uecs', 'u e c', 'urea electrolytes and creatinine', 'urea and electrolytes', 'renal function test', 'renal function tests', 'rft', 'kft', 'kidney function test', 'electrolytes', 'renal profile'],
  },
  { code: 'CREATININE', display: 'Creatinine', loinc: '2160-0', synonyms: ['creatinine', 'creat', 'cr', 'serum creatinine'] },
  { code: 'LFT', display: 'Liver function tests', loinc: '24325-3', synonyms: ['lft', 'lfts', 'liver function test', 'liver function tests', 'liver profile', 'hepatic panel'] },
  { code: 'HBA1C', display: 'HbA1c', loinc: '4548-4', synonyms: ['hba1c', 'a1c', 'glycated haemoglobin', 'glycated hemoglobin', 'glycosylated hb', 'glycosylated haemoglobin', 'hb a1c'] },
  { code: 'RBS', display: 'Random blood sugar', loinc: '14749-6', synonyms: ['rbs', 'random blood sugar', 'random glucose', 'blood sugar', 'grbs', 'glucose random', 'random blood glucose'] },
  { code: 'FBS', display: 'Fasting blood sugar', loinc: '14771-0', synonyms: ['fbs', 'fbg', 'fasting glucose', 'fasting sugar', 'fasting blood sugar', 'fasting blood glucose'] },
  {
    code: 'MALARIA_BS', display: 'Malaria blood slide', loinc: '32700-7',
    synonyms: ['bs for mps', 'blood slide', 'bs', 'mps', 'malaria parasites', 'malaria smear', 'thick film', 'bs for malaria', 'malaria microscopy'],
  },
  { code: 'MALARIA_RDT', display: 'Malaria rapid test', loinc: '70569-9', synonyms: ['mrdt', 'malaria rdt', 'malaria antigen', 'malaria rapid test', 'rdt malaria'] },
  { code: 'LIPIDS', display: 'Lipid profile', loinc: '24331-1', synonyms: ['lipids', 'lipid panel', 'lipid profile', 'fasting lipids', 'cholesterol profile'] },
  { code: 'URINALYSIS', display: 'Urinalysis', loinc: '24356-8', synonyms: ['ua', 'urinalysis', 'urine routine', 'urine dipstick', 'urine analysis'] },
  { code: 'CRP', display: 'C-reactive protein', loinc: '1988-5', synonyms: ['crp', 'c reactive protein'] },
  { code: 'ESR', display: 'ESR', loinc: '4537-7', synonyms: ['esr', 'sed rate', 'erythrocyte sedimentation rate'] },
  { code: 'TSH', display: 'TSH', loinc: '3016-3', synonyms: ['tsh', 'thyroid stimulating hormone'] },
  { code: 'HIV', display: 'HIV test', loinc: '56888-1', synonyms: ['hiv test', 'hiv screen', 'rvd', 'hiv 1 2'] },
  { code: 'PSA', display: 'PSA', loinc: '2857-1', synonyms: ['psa', 'prostate specific antigen'] },
  { code: 'HCG', display: 'Pregnancy test (hCG)', loinc: '2106-3', synonyms: ['hcg', 'pdt', 'pregnancy test', 'urine hcg', 'beta hcg'] },
  { code: 'INR', display: 'INR', loinc: '6301-6', synonyms: ['inr', 'pt inr', 'prothrombin time inr'] },
  { code: 'BLOOD_GROUP', display: 'Blood group', loinc: '882-1', synonyms: ['blood group', 'bg', 'abo rh', 'abo', 'grouping', 'group and rh', 'blood grouping', 'gxm', 'group and crossmatch'] },
  { code: 'GENEXPERT', display: 'GeneXpert MTB/RIF', loinc: '38379-4', synonyms: ['genexpert', 'gene xpert', 'xpert mtb rif', 'xpert', 'tb pcr'] },
];

export const UNMAPPED = 'UNMAPPED';

export function normalizeLabName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const EXACT = new Map<string, LabTest>();
for (const t of LAB_TESTS) {
  EXACT.set(normalizeLabName(t.code), t);
  for (const s of t.synonyms) EXACT.set(normalizeLabName(s), t);
}

export interface CanonicalLab {
  code: string;
  display: string;
  loinc: string | null;
  mapped: boolean;
  /** 'exact' synonym hit, 'fuzzy' typo match, or 'none' when shown as received. */
  how: 'exact' | 'fuzzy' | 'none';
}

const FUZZY_MIN = 0.9;

/** Maps a local test name to the canonical test. Unknown names are returned as received, never guessed. */
export function canonicalLab(rawName: string): CanonicalLab {
  const n = normalizeLabName(rawName);
  const hit = EXACT.get(n);
  if (hit) return { code: hit.code, display: hit.display, loinc: hit.loinc, mapped: true, how: 'exact' };
  if (n.length >= 4) {
    let best: { t: LabTest; s: number } | null = null;
    for (const [syn, t] of EXACT) {
      if (syn.length < 4) continue;
      const s = jaroWinkler(n, syn);
      if (s >= FUZZY_MIN && (!best || s > best.s)) best = { t, s };
    }
    if (best) return { code: best.t.code, display: best.t.display, loinc: best.t.loinc, mapped: true, how: 'fuzzy' };
  }
  return { code: UNMAPPED, display: rawName.trim(), loinc: null, mapped: false, how: 'none' };
}

export function labDisplay(code: string): string | null {
  return LAB_TESTS.find((t) => t.code === code)?.display ?? null;
}
