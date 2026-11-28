/**
 * Builds the synthetic demo hospital: records.json (HMIS feed as SourceRecordInput[]),
 * extras.json (SeedExtras), ground-truth.json (true owner of every record, for eval-matching)
 * queue.json (today's OPD queue), labels.json (expected duplicates, watchdog and consistency
 * findings) and avatars/*.png. Every person, number and identifier here is fictional.
 *
 * Run: npx tsx scripts/fixtures/build.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalLab } from '../../src/lib/terminology/labs';
import { renderAvatar } from './avatar';
import { nameSimilarity } from '../../src/lib/matching/similarity';

const OUT = dirname(fileURLToPath(import.meta.url));
const DAY0 = Date.UTC(2026, 10, 29, 6, 0, 0);
const H = 3_600_000;
const D = 24 * H;
const iso = (ms: number) => new Date(ms).toISOString();
const at = (daysAgo: number, hour = 8) => iso(DAY0 - daysAgo * D + (hour - 6) * H);
const phone = (n: number) => `+2547000000${String(n).padStart(2, '0')}`;

type Sex = 'female' | 'male' | 'other' | 'unknown';
type Origin = 'registration' | 'ward' | 'lab' | 'pharmacy' | 'radiology' | 'outpatient' | 'order_entry';
type Flag = 'L' | 'H' | 'N' | 'A' | 'POS' | 'NEG';

interface Lab {
  code: string;
  raw: string;
  value?: number;
  text?: string;
  unit?: string;
  lo?: number;
  hi?: number;
  flag?: Flag;
  daysAgo: number;
}
interface Ord {
  code: string;
  kind: 'medication' | 'lab' | 'imaging';
  display: string;
  dose?: string;
  route?: string;
  frequency?: string;
  indication?: string;
  dueInHours: number;
  /** Name as written on the order, when it differs from the registration name. */
  writtenName?: string;
  confirmed?: boolean;
  orderedDaysAgo?: number;
}
interface P {
  mrn: string;
  given: string;
  middle?: string;
  family: string;
  sex: Sex;
  dob?: string;
  phone?: string;
  nid?: string;
  sha?: string;
  otherNames?: string[];
  temporary?: boolean;
  ward?: { code: string; bed: string; daysAgo: number; attending: string; dx: string };
  conditions?: { code?: string; text: string; category?: 'problem' | 'diagnosis'; onset?: string }[];
  allergies?: { cls: string; text: string }[];
  meds?: { code: string; drug: string; dose: string; route: string; frequency: string }[];
  labs?: Lab[];
  outpatient?: { daysAgo: number; title: string };
  radiology?: { daysAgo: number; title: string; text: string };
  orders?: Ord[];
  flags?: string[];
  guardians?: { name: string; relation: 'mother' | 'father' | 'guardian' | 'spouse' | 'child' | 'sibling' | 'other'; guardianMrn?: string; phone?: string; primary?: boolean }[];
  photo?: boolean;
  wristbandReprints?: number;
}

const DR = { med: 'Dr K. Mwangi', med2: 'Dr S. Otieno', paed: 'Dr A. Wekesa', obs: 'Dr R. Achieng', sur: 'Dr J. Patel', sur2: 'Dr M. Njoroge' };

const FBC_NAMES = ['CBC', 'FBC', 'Full Blood Count', 'Haemogram', 'Full haemogram', 'Hemogram', 'TBC', 'CBC w diff'];
let fbcI = 0;
function fbc(daysAgo: number, hb: number, sex: Sex): Lab[] {
  const raw = FBC_NAMES[fbcI++ % FBC_NAMES.length];
  const lo = sex === 'male' ? 13 : 12;
  return [
    { code: 'FBC', raw, text: hb < lo ? 'Anaemia, indices low' : 'Indices within range', daysAgo },
    { code: 'HB', raw: 'Hb', value: hb, unit: 'g/dL', lo, hi: sex === 'male' ? 17 : 16, flag: hb < lo ? 'L' : 'N', daysAgo },
  ];
}

const med = (code: string, drug: string, dose: string, route: string, frequency: string) => ({ code, drug, dose, route, frequency });
const ord = (code: string, kind: Ord['kind'], display: string, dueInHours: number, extra: Partial<Ord> = {}): Ord => ({ code, kind, display, dueInHours, ...extra });

const PATIENTS: P[] = [
  // ---------------- Medical Ward ----------------
  {
    mrn: 'DEMO-000233', given: 'Mohammed', family: 'Ahmed', sex: 'male', dob: '1971-02-03', phone: phone(1), nid: 'ID-DEMO-1001', sha: 'SHA-DEMO-2001',
    ward: { code: 'MED', bed: '3', daysAgo: 2, attending: DR.med, dx: 'Malaria' },
    conditions: [{ code: 'B54', text: 'Malaria' }],
    meds: [med('ARTEMETHER_LUMEFANTRINE', 'Artemether-lumefantrine', '80/480 mg', 'oral', 'twice daily'), med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 6 hours')],
    labs: [{ code: 'MALARIA_RDT', raw: 'mRDT', text: 'Positive', flag: 'POS', daysAgo: 2 }, ...fbc(2, 13.4, 'male')],
    orders: [
      ord('ARTEMETHER_LUMEFANTRINE', 'medication', 'Artemether-lumefantrine 80/480 mg', 2, { dose: '80/480 mg', route: 'oral', frequency: 'twice daily', indication: 'Malaria' }),
      ord('INSULIN_SOLUBLE', 'medication', 'Soluble insulin 8 units', 1, { dose: '8 units', route: 'subcutaneous', frequency: 'before meals', indication: 'Diabetes, high sugars' }),
    ],
    photo: true,
  },
  {
    mrn: 'DEMO-000417', given: 'Mohamed', family: 'Ahmed', sex: 'male', dob: '1958-10-11', phone: phone(2), nid: 'ID-DEMO-1002', sha: 'SHA-DEMO-2002',
    ward: { code: 'MED', bed: '9', daysAgo: 4, attending: DR.med2, dx: 'Type 2 diabetes, poor control' },
    conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus', onset: '2015-06-01' }, { code: 'I10', text: 'Hypertension' }],
    meds: [med('INSULIN_SOLUBLE', 'Soluble insulin', '8 units', 'subcutaneous', 'before meals'), med('METFORMIN', 'Metformin', '1 g', 'oral', 'twice daily'), med('AMLODIPINE', 'Amlodipine', '5 mg', 'oral', 'once daily')],
    labs: [
      { code: 'HBA1C', raw: 'HBA1C', value: 9.1, unit: '%', lo: 4, hi: 6, flag: 'H', daysAgo: 4 },
      { code: 'RBS', raw: 'RBS', value: 16.2, unit: 'mmol/L', lo: 3.9, hi: 7.8, flag: 'H', daysAgo: 1 },
      { code: 'HBA1C', raw: 'A1c', value: 8.4, unit: '%', lo: 4, hi: 6, flag: 'H', daysAgo: 120 },
    ],
    outpatient: { daysAgo: 60, title: 'Diabetes clinic review' },
    orders: [
      ord('INSULIN_SOLUBLE', 'medication', 'Soluble insulin 8 units', 1, { dose: '8 units', route: 'subcutaneous', frequency: 'before meals', indication: 'Type 2 diabetes' }),
      ord('METFORMIN', 'medication', 'Metformin 1 g', 3, { dose: '1 g', route: 'oral', frequency: 'twice daily', indication: 'Type 2 diabetes' }),
    ],
    photo: true,
  },
  {
    mrn: 'DEMO-000301', given: 'Gurpreet', family: 'Kaur', sex: 'female', dob: '1992-06-01', phone: phone(3), nid: 'ID-DEMO-1003',
    ward: { code: 'MED', bed: '4', daysAgo: 1, attending: DR.med, dx: 'Diabetic ketoacidosis' },
    conditions: [{ code: 'E10.1', text: 'Type 1 diabetes with ketoacidosis' }],
    meds: [med('INSULIN_SOLUBLE', 'Soluble insulin infusion', '6 units/hour', 'intravenous', 'continuous')],
    labs: [{ code: 'RBS', raw: 'GRBS', value: 24.5, unit: 'mmol/L', lo: 3.9, hi: 7.8, flag: 'H', daysAgo: 1 }, { code: 'UEC', raw: 'U/E/C', text: 'Potassium 3.4 mmol/L', flag: 'L', daysAgo: 1 }],
    orders: [ord('INSULIN_SOLUBLE', 'medication', 'Soluble insulin 6 units/hour', 1, { dose: '6 units/hour', route: 'intravenous', frequency: 'continuous', indication: 'DKA' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000302', given: 'Gurpreet', family: 'Kaur', sex: 'female', dob: '1955-02-17', phone: phone(4), nid: 'ID-DEMO-1004', sha: 'SHA-DEMO-2004',
    ward: { code: 'MED', bed: '11', daysAgo: 5, attending: DR.med2, dx: 'Heart failure, CKD stage 3' },
    conditions: [{ code: 'I50.9', text: 'Congestive heart failure' }, { code: 'N18.3', text: 'Chronic kidney disease stage 3' }],
    meds: [med('FUROSEMIDE', 'Furosemide', '40 mg', 'intravenous', 'twice daily'), med('ENOXAPARIN', 'Enoxaparin', '40 mg', 'subcutaneous', 'once daily')],
    labs: [{ code: 'CREATININE', raw: 'Creat', value: 168, unit: 'umol/L', lo: 45, hi: 90, flag: 'H', daysAgo: 3 }, ...fbc(3, 11.1, 'female')],
    radiology: { daysAgo: 5, title: 'Chest X-ray', text: 'Cardiomegaly with small bilateral effusions' },
    orders: [
      ord('FUROSEMIDE', 'medication', 'Furosemide 40 mg IV', 2, { dose: '40 mg', route: 'intravenous', frequency: 'twice daily', indication: 'Heart failure' }),
      ord('PSA', 'lab', 'PSA', 4, { indication: 'Prostate screen' }),
    ],
    photo: true,
  },
  {
    mrn: 'DEMO-000303', given: 'Harpreet', family: 'Kaur', sex: 'female', dob: '1945-03-03', nid: 'ID-DEMO-1005', sha: 'SHA-DEMO-2005', otherNames: ['Harprit Kaur Sandhu'],
    ward: { code: 'MED', bed: '6', daysAgo: 3, attending: DR.med, dx: 'Pneumonia' },
    conditions: [{ code: 'J18.9', text: 'Community-acquired pneumonia' }, { code: 'I10', text: 'Hypertension' }],
    meds: [med('CEFTRIAXONE', 'Ceftriaxone', '1 g', 'intravenous', 'once daily'), med('AMLODIPINE', 'Amlodipine', '5 mg', 'oral', 'once daily')],
    labs: [...fbc(3, 11.8, 'female'), { code: 'CRP', raw: 'CRP', value: 96, unit: 'mg/L', lo: 0, hi: 5, flag: 'H', daysAgo: 3 }],
    radiology: { daysAgo: 3, title: 'Chest X-ray', text: 'Right lower lobe consolidation' },
    orders: [ord('CEFTRIAXONE', 'medication', 'Ceftriaxone 1 g IV', 3, { dose: '1 g', route: 'intravenous', frequency: 'once daily', indication: 'Pneumonia' })],
    flags: ['no_fingerprint', 'visual_impairment'],
    guardians: [{ name: 'Jaspreet Kaur Sandhu', relation: 'child', phone: phone(5), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000304', given: 'Brian', family: 'Otieno', sex: 'male', dob: '1997-04-20', phone: phone(8),
    ward: { code: 'MED', bed: '1', daysAgo: 1, attending: DR.med2, dx: 'Malaria' },
    conditions: [{ code: 'B54', text: 'Malaria, clinical' }],
    meds: [med('ARTESUNATE_IV', 'Artesunate', '2.4 mg/kg', 'intravenous', 'at 0, 12 and 24 hours')],
    orders: [ord('ARTESUNATE_IV', 'medication', 'Artesunate IV 2.4 mg/kg', 2, { dose: '2.4 mg/kg', route: 'intravenous', frequency: '12 hourly', indication: 'Severe malaria' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000305', given: 'Joseph', family: 'Wafula', sex: 'male', dob: '1980-07-07', phone: phone(9), nid: 'ID-DEMO-1007',
    ward: { code: 'MED', bed: '2', daysAgo: 2, attending: DR.med, dx: 'Pneumonia' },
    conditions: [{ code: 'J18.9', text: 'Pneumonia' }],
    allergies: [{ cls: 'PENICILLIN', text: 'Penicillin allergy (anaphylaxis 2019)' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 6 hours')],
    labs: fbc(2, 14.1, 'male'),
    orders: [ord('AMOXICILLIN', 'medication', 'Amoxicillin 500 mg', 1, { dose: '500 mg', route: 'oral', frequency: 'three times daily', indication: 'Pneumonia' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000306', given: 'Peter', middle: 'Kiprotich', family: 'Cheruiyot', sex: 'male', dob: '1979-01-15', phone: phone(10), nid: 'ID-DEMO-1008', sha: 'SHA-DEMO-2008',
    ward: { code: 'MED', bed: '5', daysAgo: 6, attending: DR.med2, dx: 'Pulmonary TB' },
    conditions: [{ code: 'A15.0', text: 'Pulmonary tuberculosis' }],
    meds: [med('RHZE', 'RHZE fixed-dose combination', '4 tablets', 'oral', 'once daily')],
    labs: [{ code: 'GENEXPERT', raw: 'GeneXpert', text: 'MTB detected, rifampicin resistance not detected', flag: 'POS', daysAgo: 6 }],
    orders: [ord('RHZE', 'medication', 'RHZE 4 tablets', 3, { dose: '4 tablets', route: 'oral', frequency: 'once daily', indication: 'Pulmonary TB' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000307', given: 'Fatuma', middle: 'Abdi', family: 'Hassan', sex: 'female', dob: '1968-08-21', phone: phone(11), nid: 'ID-DEMO-1009',
    ward: { code: 'MED', bed: '7', daysAgo: 2, attending: DR.med, dx: 'Hypertensive urgency' },
    conditions: [{ code: 'I10', text: 'Hypertension' }],
    meds: [med('AMLODIPINE', 'Amlodipine', '10 mg', 'oral', 'once daily')],
    labs: [{ code: 'UEC', raw: 'UECs', text: 'Within range', flag: 'N', daysAgo: 2 }],
    orders: [ord('AMLODIPINE', 'medication', 'Amlodipine 10 mg', 4, { dose: '10 mg', route: 'oral', frequency: 'once daily', indication: 'Hypertension' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000308', given: 'John', family: 'Kamau', sex: 'male', dob: '1966-05-05', phone: phone(12), nid: 'ID-DEMO-1010',
    ward: { code: 'MED', bed: '8', daysAgo: 3, attending: DR.med2, dx: 'Atrial fibrillation' },
    conditions: [{ code: 'I48.9', text: 'Atrial fibrillation' }],
    meds: [med('WARFARIN', 'Warfarin', '5 mg', 'oral', 'once daily')],
    labs: [{ code: 'INR', raw: 'PT INR', value: 2.4, lo: 2, hi: 3, flag: 'N', daysAgo: 1 }],
    orders: [ord('WARFARIN', 'medication', 'Warfarin 5 mg', 10, { dose: '5 mg', route: 'oral', frequency: 'once daily', indication: 'AF' }), ord('INR', 'lab', 'INR', 22)],
    photo: true,
  },
  {
    mrn: 'DEMO-000309', given: 'Samuel', family: 'Ouma', sex: 'male', dob: '1983-09-09', phone: phone(13), nid: 'ID-DEMO-1011',
    ward: { code: 'MED', bed: '10', daysAgo: 1, attending: DR.med, dx: 'Stroke' },
    conditions: [{ code: 'I63.9', text: 'Ischaemic stroke' }],
    meds: [med('ASPIRIN', 'Aspirin', '300 mg', 'oral', 'once daily')],
    radiology: { daysAgo: 1, title: 'CT head', text: 'Left MCA territory infarct' },
    orders: [ord('ASPIRIN', 'medication', 'Aspirin 300 mg', 5, { dose: '300 mg', route: 'oral', frequency: 'once daily', indication: 'Stroke' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000310', given: 'Grace', middle: 'Wanjiku', family: 'Kamau', sex: 'female', dob: '1986-02-02', phone: phone(14), nid: 'ID-DEMO-1012',
    ward: { code: 'MED', bed: '12', daysAgo: 1, attending: DR.med2, dx: 'Acute asthma' },
    conditions: [{ code: 'J45.9', text: 'Asthma' }],
    meds: [med('SALBUTAMOL', 'Salbutamol', '5 mg', 'nebulised', 'every 4 hours')],
    orders: [ord('SALBUTAMOL', 'medication', 'Salbutamol 5 mg nebuliser', 1, { dose: '5 mg', route: 'nebulised', frequency: 'every 4 hours', indication: 'Asthma' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000311', given: 'Harjit', family: 'Singh', sex: 'male', dob: '1963', phone: phone(15), nid: 'ID-DEMO-1013',
    ward: { code: 'MED', bed: '15', daysAgo: 4, attending: DR.med, dx: 'Post-CABG chest pain' },
    conditions: [{ code: 'I25.1', text: 'Coronary artery disease, post bypass' }],
    meds: [med('ASPIRIN', 'Aspirin', '75 mg', 'oral', 'once daily')],
    labs: fbc(4, 13.9, 'male'),
    orders: [ord('ASPIRIN', 'medication', 'Aspirin 75 mg', 6, { dose: '75 mg', route: 'oral', frequency: 'once daily', indication: 'CAD' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000312', given: 'Lucy', middle: 'Njeri', family: 'Mwangi', sex: 'female', dob: '1975-11-30', phone: phone(16),
    ward: { code: 'MED', bed: '13', daysAgo: 2, attending: DR.med2, dx: 'Severe anaemia' },
    conditions: [{ code: 'D64.9', text: 'Anaemia' }],
    labs: fbc(2, 6.2, 'female'),
    orders: [ord('BLOOD_TRANSFUSION', 'medication', 'Packed red cells 1 unit', 2, { dose: '1 unit', route: 'intravenous', indication: 'Hb 6.2' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000313', given: 'Mary', middle: 'Achieng', family: 'Otieno', sex: 'female', dob: '1989-03-14', phone: phone(17),
    ward: { code: 'MED', bed: '14', daysAgo: 3, attending: DR.med, dx: 'HIV with pneumonia' },
    conditions: [{ code: 'B20', text: 'HIV disease' }, { code: 'J18.9', text: 'Pneumonia' }],
    meds: [med('COTRIMOXAZOLE', 'Co-trimoxazole', '960 mg', 'oral', 'once daily'), med('CEFTRIAXONE', 'Ceftriaxone', '2 g', 'intravenous', 'once daily')],
    orders: [ord('COTRIMOXAZOLE', 'medication', 'Co-trimoxazole 960 mg', 4, { dose: '960 mg', route: 'oral', frequency: 'once daily', indication: 'HIV prophylaxis' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000314', given: 'Esther', middle: 'Akinyi', family: 'Odhiambo', sex: 'female', dob: '1994-07-22', phone: phone(18),
    ward: { code: 'MED', bed: '16', daysAgo: 1, attending: DR.med2, dx: 'Malaria' },
    conditions: [{ code: 'B54', text: 'Malaria' }],
    meds: [med('ARTEMETHER_LUMEFANTRINE', 'Artemether-lumefantrine', '80/480 mg', 'oral', 'twice daily')],
    labs: [{ code: 'MALARIA_BS', raw: 'BS for MPs', text: 'P. falciparum seen, ++', flag: 'POS', daysAgo: 1 }],
    orders: [ord('ARTEMETHER_LUMEFANTRINE', 'medication', 'Artemether-lumefantrine 80/480 mg', 3, { dose: '80/480 mg', route: 'oral', frequency: 'twice daily', indication: 'Malaria' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000315', given: 'Hassan', middle: 'Omar', family: 'Said', sex: 'male', dob: '1960-01-19', phone: phone(19),
    ward: { code: 'MED', bed: '17', daysAgo: 5, attending: DR.med, dx: 'Chronic kidney disease' },
    conditions: [{ code: 'N18.4', text: 'Chronic kidney disease stage 4' }],
    meds: [med('FUROSEMIDE', 'Furosemide', '80 mg', 'oral', 'once daily')],
    labs: [{ code: 'CREATININE', raw: 'Serum creatinine', value: 402, unit: 'umol/L', lo: 60, hi: 110, flag: 'H', daysAgo: 2 }],
    orders: [ord('UEC', 'lab', 'Urea, electrolytes and creatinine', -48, { orderedDaysAgo: 3, indication: 'CKD monitoring' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000316', given: 'Daniel', family: 'Mutua', sex: 'male', dob: '1952-12-01', phone: phone(20),
    ward: { code: 'MED', bed: '18', daysAgo: 2, attending: DR.med2, dx: 'COPD exacerbation' },
    conditions: [{ code: 'J44.1', text: 'COPD with exacerbation' }],
    meds: [med('SALBUTAMOL', 'Salbutamol', '5 mg', 'nebulised', 'every 6 hours')],
    radiology: { daysAgo: 2, title: 'Chest X-ray', text: 'Hyperinflated lungs, no consolidation' },
    orders: [ord('SALBUTAMOL', 'medication', 'Salbutamol 5 mg nebuliser', 2, { dose: '5 mg', route: 'nebulised', frequency: 'every 6 hours', indication: 'COPD' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000317', given: 'Agnes', family: 'Chebet', sex: 'female', dob: '1999-05-25', phone: phone(21),
    ward: { code: 'MED', bed: '19', daysAgo: 1, attending: DR.med, dx: 'Urinary tract infection' },
    conditions: [{ code: 'N39.0', text: 'Urinary tract infection' }],
    meds: [med('CEFTRIAXONE', 'Ceftriaxone', '1 g', 'intravenous', 'once daily')],
    labs: [{ code: 'URINALYSIS', raw: 'Urine routine', text: 'Nitrites positive, leucocytes +++', flag: 'A', daysAgo: 1 }],
    orders: [ord('CEFTRIAXONE', 'medication', 'Ceftriaxone 1 g IV', 5, { dose: '1 g', route: 'intravenous', frequency: 'once daily', indication: 'UTI' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000318', given: 'Paul', family: 'Kiplagat', sex: 'male', dob: '1970-08-08', phone: phone(22),
    ward: { code: 'MED', bed: '20', daysAgo: 3, attending: DR.med2, dx: 'Deep vein thrombosis' },
    conditions: [{ code: 'I80.2', text: 'Deep vein thrombosis, left leg' }],
    meds: [med('ENOXAPARIN', 'Enoxaparin', '80 mg', 'subcutaneous', 'twice daily')],
    orders: [ord('ENOXAPARIN', 'medication', 'Enoxaparin 80 mg', 2, { dose: '80 mg', route: 'subcutaneous', frequency: 'twice daily', indication: 'DVT' })],
    photo: true,
  },

  // ---------------- Paediatric and Maternity Ward ----------------
  {
    mrn: 'DEMO-000401', given: 'Mary', middle: 'Wanjiku', family: 'Kamau', sex: 'female', dob: '1990-05-12', phone: phone(30), nid: 'ID-DEMO-1101', sha: 'SHA-DEMO-2101',
    ward: { code: 'PMW', bed: 'M2', daysAgo: 4, attending: DR.obs, dx: 'Postnatal, normal delivery' },
    conditions: [{ code: 'Z37.0', text: 'Delivered, single live birth', onset: '2026-11-26' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 6 hours'), med('IRON_SUCROSE', 'Iron sucrose', '200 mg', 'intravenous', 'once')],
    labs: fbc(3, 9.8, 'female'),
    orders: [ord('PARACETAMOL', 'medication', 'Paracetamol 1 g', 2, { dose: '1 g', route: 'oral', frequency: 'every 6 hours', indication: 'Pain' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000402', given: 'Baby of Mary Wanjiku', family: 'Kamau', sex: 'female', dob: '2026-11-26', phone: phone(30),
    ward: { code: 'PMW', bed: 'M2-cot', daysAgo: 3, attending: DR.paed, dx: 'Healthy newborn' },
    conditions: [{ code: 'Z38.0', text: 'Newborn, born in hospital' }],
    orders: [ord('PARACETAMOL', 'medication', 'Paracetamol 15 mg/kg', 6, { dose: '45 mg', route: 'oral', frequency: 'every 6 hours', indication: 'Fever' })],
    guardians: [{ name: 'Mary Wanjiku Kamau', relation: 'mother', guardianMrn: 'DEMO-000401', phone: phone(30), primary: true }],
    photo: false,
  },
  {
    mrn: 'DEMO-000403', given: 'Mary', middle: 'Wanjiku', family: 'Kamau', sex: 'female', dob: '1978-03-04', phone: phone(31), nid: 'ID-DEMO-1103',
    ward: { code: 'PMW', bed: 'M6', daysAgo: 2, attending: DR.obs, dx: 'Iron deficiency anaemia' },
    conditions: [{ code: 'D50.9', text: 'Iron deficiency anaemia' }],
    labs: fbc(2, 7.9, 'female'),
    orders: [ord('IRON_SUCROSE', 'medication', 'Iron sucrose 200 mg IV', 3, { dose: '200 mg', route: 'intravenous', frequency: 'once', indication: 'Iron deficiency' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000404', given: 'Mary', middle: 'Wanjiku', family: 'Njoroge', sex: 'female', dob: '1991-11-02', phone: phone(32), sha: 'SHA-DEMO-2104',
    ward: { code: 'PMW', bed: 'M1', daysAgo: 1, attending: DR.obs, dx: 'Pregnancy 36 weeks, pre-eclampsia watch' },
    conditions: [{ code: 'O13', text: 'Gestational hypertension, pregnancy 36 weeks' }],
    meds: [med('AMLODIPINE', 'Nifedipine', '20 mg', 'oral', 'twice daily')],
    orders: [ord('US_OBSTETRIC', 'imaging', 'Obstetric ultrasound', 4, { indication: 'Growth scan, 36 weeks' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000405', given: 'Fatuma', family: 'Abdi', sex: 'female', dob: '2000-04-10', phone: phone(11),
    ward: { code: 'PMW', bed: 'M3', daysAgo: 1, attending: DR.obs, dx: 'Pregnancy 32 weeks, anaemia' },
    conditions: [{ code: 'O99.0', text: 'Anaemia in pregnancy, 32 weeks' }],
    labs: [...fbc(1, 8.6, 'female'), { code: 'HCG', raw: 'PDT', text: 'Positive', flag: 'POS', daysAgo: 200 }],
    orders: [ord('IRON_SUCROSE', 'medication', 'Iron sucrose 200 mg IV', 5, { dose: '200 mg', route: 'intravenous', frequency: 'once', indication: 'Anaemia in pregnancy' })],
    guardians: [{ name: 'Fatuma Abdi Hassan', relation: 'mother', guardianMrn: 'DEMO-000307', phone: phone(11) }],
    photo: true,
  },
  {
    mrn: 'DEMO-000406', given: 'Grace', middle: 'Wanjiru', family: 'Kamau', sex: 'female', dob: '1985-09-09', phone: phone(33), nid: 'ID-DEMO-1106',
    ward: { code: 'PMW', bed: 'M4', daysAgo: 1, attending: DR.obs, dx: 'Pregnancy 32 weeks, reduced movements' },
    conditions: [{ code: 'O36.8', text: 'Pregnancy 32 weeks, reduced fetal movements' }],
    orders: [ord('US_OBSTETRIC', 'imaging', 'Obstetric ultrasound', 2, { indication: 'Reduced fetal movements' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000407', given: 'Kevin', family: 'Omondi', sex: 'male', dob: '2019-08-14', phone: phone(34),
    ward: { code: 'PMW', bed: 'P1', daysAgo: 2, attending: DR.paed, dx: 'Pneumonia' },
    conditions: [{ code: 'J18.9', text: 'Pneumonia' }],
    meds: [med('AMOXICILLIN', 'Amoxicillin', '250 mg', 'oral', 'three times daily')],
    orders: [ord('AMOXICILLIN', 'medication', 'Amoxicillin 250 mg', 1, { dose: '250 mg', route: 'oral', frequency: 'three times daily', indication: 'Pneumonia' })],
    guardians: [{ name: 'Beatrice Achieng Omondi', relation: 'mother', phone: phone(34), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000408', given: 'Kelvin', family: 'Omondi', sex: 'male', dob: '2019-08-14', phone: phone(34),
    ward: { code: 'PMW', bed: 'P2', daysAgo: 2, attending: DR.paed, dx: 'Malaria' },
    conditions: [{ code: 'B54', text: 'Malaria' }],
    meds: [med('ARTEMETHER_LUMEFANTRINE', 'Artemether-lumefantrine', '40/240 mg', 'oral', 'twice daily')],
    labs: [{ code: 'MALARIA_RDT', raw: 'MRDT', text: 'Positive', flag: 'POS', daysAgo: 2 }],
    orders: [
      ord('ARTEMETHER_LUMEFANTRINE', 'medication', 'Artemether-lumefantrine 40/240 mg', 2, { dose: '40/240 mg', route: 'oral', frequency: 'twice daily', indication: 'Malaria' }),
      ord('DOXYCYCLINE', 'medication', 'Doxycycline 100 mg', 3, { dose: '100 mg', route: 'oral', frequency: 'twice daily', indication: 'Malaria' }),
    ],
    guardians: [{ name: 'Beatrice Achieng Omondi', relation: 'mother', phone: phone(34), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000409', given: 'Faith', family: 'Wambui', sex: 'female', dob: '2017-02-19', phone: phone(35),
    ward: { code: 'PMW', bed: 'P3', daysAgo: 3, attending: DR.paed, dx: 'Sickle cell crisis' },
    conditions: [{ code: 'D57.0', text: 'Sickle cell anaemia with crisis' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '500 mg', 'oral', 'every 6 hours')],
    labs: fbc(1, 6.9, 'female'),
    orders: [ord('BLOOD_TRANSFUSION', 'medication', 'Packed red cells 10 ml/kg', 3, { dose: '280 ml', route: 'intravenous', indication: 'Sickle cell crisis, Hb 6.9' })],
    guardians: [{ name: 'Joyce Wambui', relation: 'mother', phone: phone(35), primary: true }],
    wristbandReprints: 1,
    photo: true,
  },
  {
    mrn: 'DEMO-000410', given: 'Zainab', family: 'Yusuf', sex: 'female', dob: '2022-06-30', phone: phone(36),
    ward: { code: 'PMW', bed: 'P4', daysAgo: 1, attending: DR.paed, dx: 'Bronchiolitis' },
    conditions: [{ code: 'J21.9', text: 'Bronchiolitis' }],
    meds: [med('SALBUTAMOL', 'Salbutamol', '2.5 mg', 'nebulised', 'every 6 hours')],
    orders: [ord('SALBUTAMOL', 'medication', 'Salbutamol 2.5 mg nebuliser', 2, { dose: '2.5 mg', route: 'nebulised', frequency: 'every 6 hours', indication: 'Bronchiolitis' })],
    guardians: [{ name: 'Amina Yusuf', relation: 'mother', phone: phone(36), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000411', given: 'Aisha', family: 'Mohamed', sex: 'female', dob: '2016-10-05', phone: phone(37),
    ward: { code: 'PMW', bed: 'P5', daysAgo: 1, attending: DR.paed, dx: 'Malaria' },
    conditions: [{ code: 'B54', text: 'Malaria' }],
    meds: [med('ARTEMETHER_LUMEFANTRINE', 'Artemether-lumefantrine', '80/480 mg', 'oral', 'twice daily')],
    labs: [{ code: 'MALARIA_RDT', raw: 'Malaria RDT', text: 'Positive', flag: 'POS', daysAgo: 1 }],
    orders: [ord('ARTEMETHER_LUMEFANTRINE', 'medication', 'Artemether-lumefantrine 80/480 mg', 4, { dose: '80/480 mg', route: 'oral', frequency: 'twice daily', indication: 'Malaria' })],
    guardians: [{ name: 'Halima Mohamed', relation: 'mother', phone: phone(37), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000412', given: 'Ian', family: 'Mwangi', sex: 'male', dob: '2024-09-12', phone: phone(38),
    ward: { code: 'PMW', bed: 'P6', daysAgo: 2, attending: DR.paed, dx: 'Gastroenteritis' },
    conditions: [{ code: 'A09', text: 'Gastroenteritis with dehydration' }],
    labs: [{ code: 'UEC', raw: 'Electrolytes', text: 'Sodium 131 mmol/L', flag: 'L', daysAgo: 2 }],
    orders: [ord('UEC', 'lab', 'Urea, electrolytes and creatinine', 6)],
    guardians: [{ name: 'Ann Wairimu', relation: 'mother', phone: phone(38), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000413', given: 'Neema', family: 'Wanjiru', sex: 'female', dob: '2021-01-17', phone: phone(39),
    ward: { code: 'PMW', bed: 'P7', daysAgo: 1, attending: DR.paed, dx: 'Febrile illness' },
    conditions: [{ text: 'Fever under investigation' }],
    orders: [ord('MALARIA_RDT', 'lab', 'Malaria rapid test', 1), ord('FBC', 'lab', 'Full blood count', 1)],
    guardians: [{ name: 'Lilian Wanjiru', relation: 'mother', phone: phone(39), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000414', given: 'Sharon', family: 'Chepkemoi', sex: 'female', dob: '2002-03-08', phone: phone(40),
    ward: { code: 'PMW', bed: 'M5', daysAgo: 1, attending: DR.obs, dx: 'In labour' },
    conditions: [{ code: 'O80', text: 'Labour, term pregnancy' }],
    orders: [ord('OXYTOCIN', 'medication', 'Oxytocin 10 IU', 1, { dose: '10 IU', route: 'intramuscular', frequency: 'once after delivery', indication: 'Third stage of labour' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000415', given: 'Purity', family: 'Muthoni', sex: 'female', dob: '1997-12-24', phone: phone(41),
    ward: { code: 'PMW', bed: 'M7', daysAgo: 2, attending: DR.obs, dx: 'Hyperemesis, 10 weeks' },
    conditions: [{ code: 'O21.1', text: 'Hyperemesis gravidarum, 10 weeks' }],
    labs: [{ code: 'HCG', raw: 'Urine hCG', text: 'Positive', flag: 'POS', daysAgo: 2 }],
    orders: [ord('US_OBSTETRIC', 'imaging', 'Obstetric ultrasound', 6, { indication: 'Dating scan' })],
    photo: true,
  },

  // ---------------- Surgical Ward ----------------
  {
    mrn: 'DEMO-TMP-0003', given: 'Unknown male', family: 'ED-03', sex: 'male', temporary: true,
    ward: { code: 'SUR', bed: 'S1', daysAgo: 0, attending: DR.sur, dx: 'Head injury, road traffic collision' },
    conditions: [{ code: 'S06.9', text: 'Head injury, unconscious on arrival' }],
    orders: [ord('CT_HEAD', 'imaging', 'CT head', 1, { indication: 'Head injury, GCS 8' })],
    flags: ['unconscious_or_emergency', 'no_id'],
    photo: true,
  },
  {
    mrn: 'DEMO-000501', given: 'Jane', middle: 'Wairimu', family: 'Mwangi', sex: 'female', dob: '1988-06-15', phone: phone(50), sha: 'SHA-DEMO-2301', otherNames: ['Jane Wairimu Kamau'],
    ward: { code: 'SUR', bed: 'S3', daysAgo: 2, attending: DR.sur, dx: 'Appendicitis, post appendicectomy' },
    conditions: [{ code: 'K35.8', text: 'Acute appendicitis' }],
    meds: [med('CEFTRIAXONE', 'Ceftriaxone', '1 g', 'intravenous', 'once daily'), med('PARACETAMOL', 'Paracetamol', '1 g', 'intravenous', 'every 6 hours')],
    orders: [ord('CEFTRIAXONE', 'medication', 'Ceftriaxone 1 g IV', 4, { dose: '1 g', route: 'intravenous', frequency: 'once daily', indication: 'Appendicitis' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000502', given: 'Samuel', middle: 'Kariuki', family: 'Ndungu', sex: 'male', dob: '1975-10-10', phone: phone(51), nid: 'ID-DEMO-1202',
    ward: { code: 'SUR', bed: 'S2', daysAgo: 1, attending: DR.sur2, dx: 'Inguinal hernia repair' },
    conditions: [{ code: 'K40.9', text: 'Inguinal hernia' }, { code: 'H54.0', text: 'Blindness, both eyes' }],
    meds: [med('ENOXAPARIN', 'Enoxaparin', '40 mg', 'subcutaneous', 'once daily')],
    orders: [ord('ENOXAPARIN', 'medication', 'Enoxaparin 40 mg', 5, { dose: '40 mg', route: 'subcutaneous', frequency: 'once daily', indication: 'Post-operative thromboprophylaxis' })],
    flags: ['visual_impairment'],
    guardians: [{ name: 'Ruth Wanjiru Ndungu', relation: 'spouse', phone: phone(52), primary: true }],
    photo: true,
  },
  {
    mrn: 'DEMO-000503', given: 'David', middle: 'Mwangi', family: 'Karanja', sex: 'male', dob: '1986-04-04', phone: phone(53), nid: 'ID-DEMO-1203',
    ward: { code: 'SUR', bed: 'S5', daysAgo: 1, attending: DR.sur, dx: 'Abdominal pain' },
    conditions: [{ code: 'R10.4', text: 'Abdominal pain, cause not yet known' }],
    orders: [ord('US_OBSTETRIC', 'imaging', 'Obstetric ultrasound', 2, { indication: 'Abdominal pain' }), ord('PARACETAMOL', 'medication', 'Paracetamol 1 g', 1, { dose: '1 g', route: 'oral', frequency: 'every 6 hours', indication: 'Pain' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000504', given: 'Harjit', family: 'Singh', sex: 'male', dob: '2007-03-21', phone: phone(54),
    ward: { code: 'SUR', bed: 'S6', daysAgo: 2, attending: DR.sur2, dx: 'Fractured femur' },
    conditions: [{ code: 'S72.3', text: 'Fracture of shaft of femur' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 6 hours'), med('ENOXAPARIN', 'Enoxaparin', '40 mg', 'subcutaneous', 'once daily')],
    radiology: { daysAgo: 2, title: 'X-ray left femur', text: 'Mid-shaft fracture, displaced' },
    orders: [ord('ENOXAPARIN', 'medication', 'Enoxaparin 40 mg', 6, { dose: '40 mg', route: 'subcutaneous', frequency: 'once daily', indication: 'Immobility after fracture, thromboprophylaxis' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000505', given: 'Kennedy', middle: 'Otieno', family: 'Ouma', sex: 'male', dob: '1993-09-01', phone: phone(55),
    ward: { code: 'SUR', bed: 'S7', daysAgo: 3, attending: DR.sur, dx: 'Fractured tibia, post fixation' },
    conditions: [{ code: 'S82.2', text: 'Fracture of tibia' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 6 hours')],
    orders: [ord('PARACETAMOL', 'medication', 'Paracetamol 1 g', 2, { dose: '1 g', route: 'oral', frequency: 'every 6 hours', indication: 'Pain' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000506', given: 'Mercy', family: 'Wanjiku', sex: 'female', dob: '1981-01-27', phone: phone(56),
    ward: { code: 'SUR', bed: 'S8', daysAgo: 2, attending: DR.sur2, dx: 'Cholecystitis' },
    conditions: [{ code: 'K81.0', text: 'Acute cholecystitis' }],
    meds: [med('CEFTRIAXONE', 'Ceftriaxone', '2 g', 'intravenous', 'once daily')],
    labs: [{ code: 'LFT', raw: 'LFTs', text: 'ALP raised, bilirubin normal', flag: 'A', daysAgo: 2 }],
    orders: [ord('CEFTRIAXONE', 'medication', 'Ceftriaxone 2 g IV', 3, { dose: '2 g', route: 'intravenous', frequency: 'once daily', indication: 'Cholecystitis' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000507', given: 'Abdi', middle: 'Noor', family: 'Farah', sex: 'male', dob: '1965-06-06', phone: phone(57),
    ward: { code: 'SUR', bed: 'S9', daysAgo: 4, attending: DR.sur, dx: 'Diabetic foot ulcer' },
    conditions: [{ code: 'E11.5', text: 'Type 2 diabetes with foot ulcer' }],
    meds: [med('INSULIN_PREMIXED', 'Premixed insulin 30/70', '20 units', 'subcutaneous', 'twice daily'), med('CEFTRIAXONE', 'Ceftriaxone', '1 g', 'intravenous', 'once daily')],
    labs: [{ code: 'HBA1C', raw: 'Glycated haemoglobin', value: 10.2, unit: '%', lo: 4, hi: 6, flag: 'H', daysAgo: 4 }],
    orders: [ord('INSULIN_PREMIXED', 'medication', 'Premixed insulin 30/70 20 units', 2, { dose: '20 units', route: 'subcutaneous', frequency: 'twice daily', indication: 'Type 2 diabetes' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000508', given: 'Lydia', family: 'Moraa', sex: 'female', dob: '1977-08-18', phone: phone(58),
    ward: { code: 'SUR', bed: 'S10', daysAgo: 1, attending: DR.sur2, dx: 'Breast lump for biopsy' },
    conditions: [{ code: 'N63', text: 'Breast lump, left' }],
    orders: [ord('MAMMOGRAM', 'imaging', 'Mammogram', 8, { indication: 'Breast lump' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000509', given: 'Elijah', family: 'Mutiso', sex: 'male', dob: '1959-02-14', phone: phone(59),
    ward: { code: 'SUR', bed: 'S11', daysAgo: 2, attending: DR.sur, dx: 'Benign prostatic hyperplasia, retention' },
    conditions: [{ code: 'N40', text: 'Benign prostatic hyperplasia' }],
    labs: [{ code: 'PSA', raw: 'Prostate specific antigen', value: 6.8, unit: 'ng/mL', lo: 0, hi: 4, flag: 'H', daysAgo: 30 }],
    orders: [ord('PSA', 'lab', 'PSA', 20, { indication: 'BPH follow-up' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000510', given: 'Hellen', family: 'Nyambura', sex: 'female', dob: '1990-11-11', phone: phone(60),
    ward: { code: 'SUR', bed: 'S12', daysAgo: 1, attending: DR.sur2, dx: 'Burns, 15 percent' },
    conditions: [{ code: 'T31.1', text: 'Burns 15 percent body surface' }],
    meds: [med('PARACETAMOL', 'Paracetamol', '1 g', 'intravenous', 'every 6 hours')],
    labs: fbc(1, 12.9, 'female'),
    orders: [ord('FBC', 'lab', 'Full blood count', 10)],
    photo: true,
  },
  {
    mrn: 'DEMO-000511', given: 'Collins', family: 'Barasa', sex: 'male', dob: '2001-07-03', phone: phone(61),
    ward: { code: 'SUR', bed: 'S4', daysAgo: 1, attending: DR.sur, dx: 'Stab wound, chest' },
    conditions: [{ code: 'S21.1', text: 'Open wound of chest wall' }],
    radiology: { daysAgo: 1, title: 'Chest X-ray', text: 'Small left pneumothorax' },
    orders: [ord('XR_CHEST', 'imaging', 'Chest X-ray', 3, { indication: 'Pneumothorax follow-up' })],
    photo: true,
  },
  {
    mrn: 'DEMO-000512', given: 'Brian', family: 'Kipchumba', sex: 'male', dob: '2014-05-29', phone: phone(62),
    ward: { code: 'SUR', bed: 'S13', daysAgo: 1, attending: DR.sur2, dx: 'Appendicitis' },
    conditions: [{ code: 'K35.8', text: 'Acute appendicitis' }],
    meds: [med('CEFTRIAXONE', 'Ceftriaxone', '1 g', 'intravenous', 'once daily')],
    orders: [ord('CEFTRIAXONE', 'medication', 'Ceftriaxone 1 g IV', 5, { dose: '1 g', route: 'intravenous', frequency: 'once daily', indication: 'Appendicitis' })],
    guardians: [{ name: 'Gladys Kipchumba', relation: 'mother', phone: phone(63), primary: true }],
    photo: true,
  },

  // ---------------- Outpatients (not admitted) ----------------
  {
    mrn: 'DEMO-000601', given: 'Mohammed', middle: 'Ali', family: 'Hassan', sex: 'male', dob: '1974-09-30', phone: phone(70),
    conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus' }],
    meds: [med('METFORMIN', 'Metformin', '500 mg', 'oral', 'twice daily')],
    outpatient: { daysAgo: 14, title: 'Diabetes clinic visit' },
    photo: true,
  },
  {
    mrn: 'DEMO-000602', given: 'Harjit', family: 'Singh', sex: 'male', dob: '1981-07-12', phone: phone(71), nid: 'ID-DEMO-1302',
    conditions: [{ code: 'I10', text: 'Hypertension' }],
    meds: [med('AMLODIPINE', 'Amlodipine', '5 mg', 'oral', 'once daily')],
    outpatient: { daysAgo: 30, title: 'Hypertension clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000603', given: 'Amina', family: 'Yusuf', sex: 'female', dob: '1995-02-02', phone: phone(36),
    outpatient: { daysAgo: 90, title: 'Family planning clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000604', given: 'Jaspal', family: 'Kaur', sex: 'female', dob: '1969-12-05', phone: phone(72),
    conditions: [{ code: 'E03.9', text: 'Hypothyroidism' }],
    labs: [{ code: 'TSH', raw: 'TSH', value: 7.9, unit: 'mIU/L', lo: 0.4, hi: 4, flag: 'H', daysAgo: 20 }],
    outpatient: { daysAgo: 20, title: 'Medical clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000605', given: 'Grace', middle: 'Akinyi', family: 'Ochieng', sex: 'female', dob: '1987-04-16', phone: phone(73),
    conditions: [{ code: 'B20', text: 'HIV disease, stable on treatment' }],
    meds: [med('COTRIMOXAZOLE', 'Co-trimoxazole', '960 mg', 'oral', 'once daily')],
    outpatient: { daysAgo: 40, title: 'Comprehensive care clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000606', given: 'Joseph', family: 'Kamau', sex: 'male', dob: '1949-06-21', phone: phone(74),
    conditions: [{ code: 'N40', text: 'Benign prostatic hyperplasia' }],
    outpatient: { daysAgo: 10, title: 'Urology clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000607', given: 'Rose', family: 'Atieno', sex: 'female', dob: '1972-10-02', phone: phone(75),
    conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus' }],
    meds: [med('METFORMIN', 'Metformin', '1 g', 'oral', 'twice daily')],
    labs: [{ code: 'FBS', raw: 'FBS', value: 8.9, unit: 'mmol/L', lo: 3.9, hi: 5.6, flag: 'H', daysAgo: 7 }],
    outpatient: { daysAgo: 7, title: 'Diabetes clinic visit' },
    photo: true,
  },
  {
    mrn: 'DEMO-000608', given: 'Moses', family: 'Odhiambo', sex: 'male', dob: '1990-03-03', phone: phone(76),
    conditions: [{ code: 'J45.9', text: 'Asthma' }],
    outpatient: { daysAgo: 5, title: 'Medical clinic' },
    photo: true,
  },

  // ---------------- Double registrations (same person registered twice; D19) ----------------
  {
    mrn: 'DEMO-000123', given: 'Peter', middle: 'Mwangi', family: 'Kamau', sex: 'male', dob: '1984-02-11', phone: phone(80),
    conditions: [{ code: 'I10', text: 'Hypertension' }],
    outpatient: { daysAgo: 200, title: 'Medical clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000132', given: 'Peter', middle: 'Mwangi', family: 'Kamau', sex: 'male', dob: '1984-02-11', phone: phone(80),
    conditions: [{ code: 'I10', text: 'Hypertension, review' }],
    meds: [med('AMLODIPINE', 'Amlodipine', '5 mg', 'oral', 'once daily')],
    outpatient: { daysAgo: 12, title: 'Medical clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000708', given: 'Odhiambo', family: 'Moses', sex: 'male', dob: '1990-03-03', phone: phone(76),
    outpatient: { daysAgo: 300, title: 'Casualty visit' },
    photo: true,
  },
  {
    mrn: 'DEMO-000711', given: 'Baby of Achieng', family: 'Odhiambo', sex: 'female', dob: '2026-09-02', phone: phone(81),
    conditions: [{ code: 'Z38.0', text: 'Newborn, born in hospital' }],
    outpatient: { daysAgo: 86, title: 'Newborn discharge' },
    photo: false,
  },
  {
    mrn: 'DEMO-000912', given: 'Imani', middle: 'Akinyi', family: 'Odhiambo', sex: 'female', dob: '2026-09-02', phone: phone(81),
    conditions: [{ code: 'J21.9', text: 'Bronchiolitis' }],
    outpatient: { daysAgo: 2, title: 'Child welfare clinic' },
    guardians: [{ name: 'Achieng Odhiambo', relation: 'mother', phone: phone(81), primary: true }],
    photo: false,
  },
  {
    mrn: 'DEMO-000615', given: 'Grace', family: 'Ochieng', sex: 'female', dob: '1987-04-16', phone: phone(73),
    outpatient: { daysAgo: 400, title: 'Casualty visit' },
    photo: true,
  },

  // ---------------- OPD queue today: two Mohammed Ali waiting (D19 queue caller) ----------------
  {
    mrn: 'DEMO-000801', given: 'Mohammed', family: 'Ali', sex: 'male', dob: '1981-05-17', phone: phone(82),
    conditions: [{ code: 'J06.9', text: 'Upper respiratory infection' }],
    outpatient: { daysAgo: 0, title: 'General outpatient clinic' },
    photo: true,
  },
  {
    mrn: 'DEMO-000802', given: 'Muhammad', family: 'Ali', sex: 'male', dob: '1949-12-02', phone: phone(83),
    conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus' }, { code: 'I10', text: 'Hypertension' }],
    meds: [med('METFORMIN', 'Metformin', '1 g', 'oral', 'twice daily')],
    outpatient: { daysAgo: 0, title: 'General outpatient clinic' },
    photo: true,
  },
];

// ---------------- Noisy and unresolved records (the matching demo) ----------------

interface Extra {
  origin: Origin;
  ref: string;
  title: string;
  daysAgo: number;
  identity: { rawName: string; rawDob?: string; rawSex?: Sex; phone?: string; nationalId?: string; shaNumber?: string };
  truth: string | null;
  clinical?: Record<string, unknown>;
  confirm?: boolean;
  /** Confirmed in the demo history to this MRN, which may be the wrong patient (consistency demo). */
  confirmTo?: string;
  recordedSexOverride?: Sex;
  note: string;
}

function labObs(l: Lab) {
  const c = canonicalLab(l.raw);
  const code = l.code === c.code || c.code === 'UNMAPPED' ? l.code : l.code;
  return {
    code,
    rawName: l.raw,
    ...(l.value !== undefined ? { valueNum: l.value } : {}),
    ...(l.text ? { valueText: l.text } : {}),
    ...(l.unit ? { unit: l.unit } : {}),
    ...(l.lo !== undefined ? { refLow: l.lo } : {}),
    ...(l.hi !== undefined ? { refHigh: l.hi } : {}),
    ...(l.flag ? { flag: l.flag } : {}),
    effectiveAt: at(l.daysAgo, 9),
  };
}

const EXTRAS: Extra[] = [
  {
    origin: 'lab', ref: 'LAB-X-0001', title: 'Malaria rapid test', daysAgo: 1, note: 'Lab typo Otiyeno Brian, order swap',
    identity: { rawName: 'OTIYENO Brian', rawDob: '28y', rawSex: 'male' }, truth: 'DEMO-000304',
    clinical: { observations: [labObs({ code: 'MALARIA_RDT', raw: 'mRDT', text: 'Positive', flag: 'POS', daysAgo: 1 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0002', title: 'Full blood count', daysAgo: 0, note: 'Wanjiku Mary Kamau, DOB day and month swapped',
    identity: { rawName: 'Wanjiku Mary Kamau', rawDob: '1990-12-05', rawSex: 'female', phone: phone(30) }, truth: 'DEMO-000401',
    clinical: { observations: fbc(0, 10.1, 'female').map(labObs) },
  },
  {
    origin: 'lab', ref: 'LAB-X-0003', title: 'HbA1c', daysAgo: 1, note: 'G. Kaur, no DOB: cannot be resolved between two Gurpreet Kaur',
    identity: { rawName: 'G. Kaur', rawSex: 'female' }, truth: 'DEMO-000301',
    clinical: { observations: [labObs({ code: 'HBA1C', raw: 'HbA1c', value: 11.4, unit: '%', lo: 4, hi: 6, flag: 'H', daysAgo: 1 })] },
  },
  {
    origin: 'outpatient', ref: 'OPD-X-0004', title: 'Antenatal clinic visit', daysAgo: 21, note: 'Order swap Njoroge Mary Wanjiku, same SHA',
    identity: { rawName: 'Njoroge Mary Wanjiku', rawDob: '02/11/1991', rawSex: 'female', shaNumber: 'SHA-DEMO-2104' }, truth: 'DEMO-000404',
    clinical: { conditions: [{ category: 'problem', code: 'O13', text: 'Raised blood pressure in pregnancy, 33 weeks' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0005', title: 'Urinalysis', daysAgo: 2, note: 'Wanjiku Mary, dropped family name, same DOB and phone',
    identity: { rawName: 'Wanjiku Mary', rawDob: '1991-11-02', rawSex: 'female', phone: phone(32) }, truth: 'DEMO-000404',
    clinical: { observations: [labObs({ code: 'URINALYSIS', raw: 'U/A', text: 'Protein ++', flag: 'A', daysAgo: 2 })] },
  },
  {
    origin: 'pharmacy', ref: 'PHA-X-0006', title: 'Dispensing record', daysAgo: 5, note: 'Vernacular name only, same national ID',
    identity: { rawName: 'Kiprotich Cheruiyot', rawSex: 'male', nationalId: 'ID-DEMO-1008' }, truth: 'DEMO-000306',
    clinical: { medications: [{ drug: 'RHZE fixed-dose combination', drugCode: 'RHZE', dose: '4 tablets', route: 'oral', frequency: 'once daily', status: 'active' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0007', title: 'Renal function', daysAgo: 1, note: 'Same national ID, different name: data entry error, never suggested',
    identity: { rawName: 'Samuel Ouma', rawDob: '1983-09-09', rawSex: 'male', nationalId: 'ID-DEMO-1010' }, truth: 'DEMO-000309',
    clinical: { observations: [labObs({ code: 'UEC', raw: 'RFT', text: 'Within range', flag: 'N', daysAgo: 1 })] },
  },
  {
    origin: 'outpatient', ref: 'OPD-X-0008', title: 'Maternity discharge 2019', daysAgo: 2400, note: 'Married name change, same SHA',
    identity: { rawName: 'Jane Wairimu Kamau', rawDob: '15/06/1988', rawSex: 'female', shaNumber: 'SHA-DEMO-2301' }, truth: 'DEMO-000501',
    clinical: { conditions: [{ category: 'diagnosis', code: 'O80', text: 'Normal delivery', clinicalStatus: 'resolved' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0009', title: 'Fasting blood sugar', daysAgo: 3, note: 'Muslim spelling variant',
    identity: { rawName: 'Muhamed Ali Hasan', rawDob: '1974-09-30', rawSex: 'male' }, truth: 'DEMO-000601',
    clinical: { observations: [labObs({ code: 'FBS', raw: 'Fasting glucose', value: 9.6, unit: 'mmol/L', lo: 3.9, hi: 5.6, flag: 'H', daysAgo: 3 })] },
  },
  {
    origin: 'outpatient', ref: 'OPD-X-0010', title: 'Child welfare clinic 2022', daysAgo: 1200, note: 'Baby of Amina Yusuf, later named Zainab',
    identity: { rawName: 'Baby of Amina Yusuf', rawDob: '30/06/2022', rawSex: 'female', phone: phone(36) }, truth: 'DEMO-000410',
    clinical: { notes: [{ kind: 'clinic', text: 'Immunisations up to date' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0011', title: 'Malaria blood slide', daysAgo: 0, note: 'Twin Kelvin under twin Kevin spelling',
    identity: { rawName: 'Kevin Omondi', rawDob: '14/08/2019', rawSex: 'male', phone: phone(34) }, truth: 'DEMO-000408',
    clinical: { observations: [labObs({ code: 'MALARIA_BS', raw: 'BS for MPs', text: 'P. falciparum seen', flag: 'POS', daysAgo: 0 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0012', title: 'Full blood count', daysAgo: 0, note: 'Grace Wanjiru vs Grace Wanjiku: lab writes the wrong look-alike name with the right ID',
    identity: { rawName: 'Grace Wanjiru Kamau', rawDob: '1985-09-09', rawSex: 'female', nationalId: 'ID-DEMO-1106' }, truth: 'DEMO-000406',
    clinical: { observations: fbc(0, 10.4, 'female').map(labObs) },
  },
  {
    origin: 'radiology', ref: 'RAD-X-0013', title: 'Chest X-ray', daysAgo: 1, note: 'Christian name dropped, vernacular name and age only',
    identity: { rawName: 'Otieno Ouma', rawDob: '33', rawSex: 'male' }, truth: 'DEMO-000505',
    clinical: { notes: [{ kind: 'report', text: 'No acute chest abnormality' }] },
  },
  {
    origin: 'pharmacy', ref: 'PHA-X-0014', title: 'Dispensing record', daysAgo: 1, note: 'Fatuma Abdi daughter on mother phone, no DOB',
    identity: { rawName: 'Fatuma Abdi', rawSex: 'female', phone: phone(11) }, truth: 'DEMO-000405',
    clinical: { medications: [{ drug: 'Ferrous sulphate', dose: '200 mg', route: 'oral', frequency: 'three times daily', status: 'active' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0015', title: 'Thyroid function', daysAgo: 60, note: 'Harprit spelling, year-only DOB',
    identity: { rawName: 'Harprit Kaur', rawDob: '1945', rawSex: 'female' }, truth: 'DEMO-000303',
    clinical: { observations: [labObs({ code: 'TSH', raw: 'TSH', value: 2.1, unit: 'mIU/L', lo: 0.4, hi: 4, flag: 'N', daysAgo: 60 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0016', title: 'HbA1c', daysAgo: 200, note: 'Old HbA1c for Mohamed Ahmed under another spelling, DOB day and month swapped',
    identity: { rawName: 'Mohamad Ahmad', rawDob: '1958-11-10', rawSex: 'male', phone: phone(2) }, truth: 'DEMO-000417',
    clinical: { observations: [labObs({ code: 'HBA1C', raw: 'Hb A1c', value: 8.9, unit: '%', lo: 4, hi: 6, flag: 'H', daysAgo: 200 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0017', title: 'Unknown test', daysAgo: 1, note: 'Walk-in with no matching patient',
    identity: { rawName: 'Wilson Kiprono Langat', rawDob: '1961-01-01', rawSex: 'male' }, truth: null,
    clinical: { observations: [labObs({ code: 'UNMAPPED', raw: 'Serum zinc', value: 11, unit: 'umol/L', daysAgo: 1 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0018', title: 'Full blood count', daysAgo: 0, note: 'Haemogrm typo test name, name with title',
    identity: { rawName: 'Mrs Lucy Njeri Mwangi', rawDob: '30/11/1975', rawSex: 'female', phone: phone(16) }, truth: 'DEMO-000312',
    clinical: { observations: [labObs({ code: 'FBC', raw: 'Haemogrm', text: 'Anaemia', daysAgo: 0 }), labObs({ code: 'HB', raw: 'HB', value: 7.1, unit: 'g/dL', lo: 12, hi: 16, flag: 'L', daysAgo: 0 })] },
  },

  // ---- Confirmed in the demo history to the wrong patient: the consistency sweep should catch these ----
  {
    origin: 'pharmacy', ref: 'PHA-X-0101', title: 'Dispensing record', daysAgo: 1, note: 'Insulin for Gurpreet Kaur (34, DKA) confirmed to Gurpreet Kaur (71): DX_RX_MISMATCH',
    identity: { rawName: 'Gurpreet Kaur', rawSex: 'female' }, truth: 'DEMO-000301', confirmTo: 'DEMO-000302',
    clinical: { medications: [{ drug: 'Soluble insulin', drugCode: 'INSULIN_SOLUBLE', dose: '6 units/hour', route: 'intravenous', frequency: 'continuous', status: 'active' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0102', title: 'Blood group', daysAgo: 1, note: 'Blood group of Gurpreet Kaur (34) confirmed to Gurpreet Kaur (71): BLOODGROUP_CONFLICT',
    identity: { rawName: 'Kaur Gurpreet', rawSex: 'female' }, truth: 'DEMO-000301', confirmTo: 'DEMO-000302',
    clinical: { observations: [labObs({ code: 'BLOOD_GROUP', raw: 'GXM', text: 'O Rh positive', daysAgo: 1 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0103', title: 'Pregnancy test', daysAgo: 1, note: 'Positive hCG from the maternity side confirmed to a male surgical patient: SEX_CONFLICT',
    identity: { rawName: 'Muthoni Purity', rawSex: 'female' }, truth: 'DEMO-000415', confirmTo: 'DEMO-000503',
    clinical: { observations: [labObs({ code: 'HCG', raw: 'Urine hCG', text: 'Positive', flag: 'POS', daysAgo: 1 })] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0104', title: 'HbA1c', daysAgo: 2, note: "Mother's HbA1c confirmed to her 3-day-old baby: AGE_CONFLICT",
    identity: { rawName: 'Mary Wanjiku Kamau', rawDob: '1990-05-12', rawSex: 'female' }, truth: 'DEMO-000401', confirmTo: 'DEMO-000402',
    clinical: { observations: [labObs({ code: 'HBA1C', raw: 'HbA1c', value: 5.4, unit: '%', lo: 4, hi: 6, flag: 'N', daysAgo: 2 })] },
  },
  {
    origin: 'pharmacy', ref: 'PHA-X-0105', title: 'Dispensing record', daysAgo: 0, note: 'Amoxicillin dispensed despite penicillin allergy: ALLERGY_DISPENSED',
    identity: { rawName: 'Joseph Wafula', rawDob: '1980-07-07', rawSex: 'male', phone: phone(9) }, truth: 'DEMO-000305', confirmTo: 'DEMO-000305',
    clinical: { medications: [{ drug: 'Amoxicillin', drugCode: 'AMOXICILLIN', dose: '500 mg', route: 'oral', frequency: 'three times daily', status: 'active' }] },
  },
  {
    origin: 'outpatient', ref: 'OPD-X-0106', title: 'Casualty triage', daysAgo: 4, note: 'Chest pain triage of Harjit Singh (62) confirmed to Harjit Singh (19, fracture): TRIAGE_DX_CONFLICT',
    identity: { rawName: 'Harjit Singh', rawSex: 'male' }, truth: 'DEMO-000311', confirmTo: 'DEMO-000504',
    clinical: { notes: [{ kind: 'triage', text: 'Central chest pain, sweating' }] },
  },
  {
    origin: 'lab', ref: 'LAB-X-0107', title: 'Blood group', daysAgo: 400, note: 'Earlier blood group of Gurpreet Kaur (71)',
    identity: { rawName: 'Gurpreet Kaur', rawDob: '17/02/1955', rawSex: 'female' }, truth: 'DEMO-000302', confirmTo: 'DEMO-000302',
    clinical: { observations: [labObs({ code: 'BLOOD_GROUP', raw: 'Blood group', text: 'A Rh positive', daysAgo: 400 })] },
  },
];

/** Orders whose patient identity is not resolved: they stay unlinked so acting on them hard-stops. */
const UNRESOLVED_ORDERS = [
  {
    ref: 'ORD-X-0001', truth: 'DEMO-000301', note: 'Insulin written for "G Kaur" with no DOB',
    identity: { rawName: 'G Kaur', rawSex: 'female' as Sex },
    order: { kind: 'medication' as const, code: 'INSULIN_SOLUBLE', display: 'Soluble insulin 10 units', dose: '10 units', route: 'subcutaneous', frequency: 'stat', indicationText: 'High sugars', orderedByName: DR.med },
    dueInHours: 1,
  },
];

// ---------------- Build ----------------

type Rec = Record<string, unknown> & { origin: Origin; originRef: string };
const records: Rec[] = [];
const truth: { origin: Origin; originRef: string; mrn: string | null; note?: string }[] = [];
const confirmLinks: { origin: Origin; originRef: string; mrn: string }[] = [];

function fullName(p: P): string {
  return [p.given, p.middle, p.family].filter(Boolean).join(' ');
}
function ddmmyyyy(isoDate?: string): string | undefined {
  if (!isoDate) return undefined;
  if (/^\d{4}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}
function push(r: Rec, mrn: string | null, confirm: boolean, note?: string) {
  records.push(r);
  truth.push({ origin: r.origin, originRef: r.originRef, mrn, ...(note ? { note } : {}) });
  if (confirm && mrn && r.origin !== 'registration') confirmLinks.push({ origin: r.origin, originRef: r.originRef, mrn });
}

function complaintFor(code: string): string | null {
  const c = code.toUpperCase();
  if (c.startsWith('I6')) return 'Sudden weakness of one side';
  if (c.startsWith('I50')) return 'Breathlessness and swollen legs';
  if (c.startsWith('I8')) return 'Swollen painful leg';
  const map: Record<string, string> = {
    A: 'Fever and cough', B: 'Fever and headache', E: 'Thirst and high sugar readings', I: 'Chest pain and palpitations',
    J: 'Cough and difficulty breathing', K: 'Abdominal pain and vomiting', N: 'Pain passing urine, swollen legs',
    O: 'Pregnancy, contractions', S: 'Injury after a fall', T: 'Burn injury', D: 'Tired and pale',
  };
  return map[c[0]] ?? null;
}

// ---------------- Scaled population (D25 G8): generated outpatients with planted cases ----------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261129);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];

const F_GIVEN = ['Agnes', 'Beatrice', 'Caroline', 'Dorcas', 'Eunice', 'Faith', 'Gladys', 'Hellen', 'Irene', 'Janet', 'Lilian', 'Margaret', 'Nancy', 'Pauline', 'Rehema', 'Salome', 'Teresia', 'Winnie', 'Zawadi', 'Halima', 'Mwanaisha', 'Simran', 'Priya', 'Esther', 'Joyce'];
const M_GIVEN = ['Antony', 'Bernard', 'Charles', 'Dennis', 'Evans', 'Francis', 'George', 'Hillary', 'Isaac', 'James', 'Kennedy', 'Lawrence', 'Martin', 'Nicholas', 'Oscar', 'Patrick', 'Richard', 'Stephen', 'Timothy', 'Victor', 'Wycliffe', 'Yusuf', 'Omar', 'Rajesh', 'Amarjit'];
const F_MIDDLE = ['Akinyi', 'Atieno', 'Chebet', 'Jepkosgei', 'Kemunto', 'Mumbua', 'Nafula', 'Nyokabi', 'Wairimu', 'Wangari', 'Wambui', 'Moraa', 'Kerubo', 'Nekesa', 'Adhiambo'];
const M_MIDDLE = ['Kiprono', 'Kipkemboi', 'Mutua', 'Mwangi', 'Ochieng', 'Odongo', 'Wafula', 'Kibet', 'Kamau', 'Nyaga', 'Barasa', 'Onyango', 'Kiptoo', 'Mbugua', 'Simiyu'];
const FAMILY = ['Achola', 'Biwott', 'Chege', 'Gitau', 'Juma', 'Kariuki', 'Kimani', 'Kiplagat', 'Langat', 'Macharia', 'Makokha', 'Maina', 'Mohamud', 'Musyoka', 'Mwende', 'Njuguna', 'Nyamweya', 'Ogola', 'Okoth', 'Omolo', 'Onyancha', 'Otieno', 'Ruto', 'Saitoti', 'Sang', 'Shah', 'Tanui', 'Wanyama', 'Waweru', 'Gill'];

interface GenPlan { p: P; todayQueue?: string }
const used = new Set(PATIENTS.map((p) => fullName(p).toLowerCase()));
let genMrn = 1000;
let genPhone = 100;
let genId = 3000;
const nextMrn = () => `DEMO-${String(++genMrn).padStart(6, '0')}`;
const nextPhone = () => `+254700000${++genPhone}`;
const isoDate = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const ADULT_DX: { code: string; text: string; med?: ReturnType<typeof med>; sex?: Sex }[] = [
  { code: 'I10', text: 'Hypertension', med: med('AMLODIPINE', 'Amlodipine', '5 mg', 'oral', 'once daily') },
  { code: 'E11.9', text: 'Type 2 diabetes mellitus', med: med('METFORMIN', 'Metformin', '500 mg', 'oral', 'twice daily') },
  { code: 'J06.9', text: 'Upper respiratory infection', med: med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 8 hours') },
  { code: 'B54', text: 'Malaria', med: med('ARTEMETHER_LUMEFANTRINE', 'Artemether-lumefantrine', '80/480 mg', 'oral', 'twice daily') },
  { code: 'J45.9', text: 'Asthma', med: med('SALBUTAMOL', 'Salbutamol inhaler', '200 mcg', 'inhaled', 'as needed') },
  { code: 'M54.5', text: 'Low back pain', med: med('PARACETAMOL', 'Paracetamol', '1 g', 'oral', 'every 8 hours') },
  { code: 'K29.7', text: 'Gastritis' },
  { code: 'A09', text: 'Gastroenteritis' },
  { code: 'Z34.9', text: 'Antenatal care, normal pregnancy', sex: 'female' },
];
const CHILD_DX = [
  { code: 'J06.9', text: 'Upper respiratory infection', med: med('PARACETAMOL', 'Paracetamol', '250 mg', 'oral', 'every 8 hours') },
  { code: 'A09', text: 'Gastroenteritis' },
  { code: 'B54', text: 'Malaria' },
  { code: 'L30.9', text: 'Skin rash' },
];

function newPerson(opts: { sex?: Sex; minAge?: number; maxAge?: number } = {}): P {
  for (;;) {
    const sex: Sex = opts.sex ?? (rnd() < 0.52 ? 'female' : 'male');
    const age = (opts.minAge ?? 1) + Math.floor(rnd() * ((opts.maxAge ?? 85) - (opts.minAge ?? 1)));
    const given = pick(sex === 'female' ? F_GIVEN : M_GIVEN);
    const middle = rnd() < 0.7 ? pick(sex === 'female' ? F_MIDDLE : M_MIDDLE) : undefined;
    const family = pick(FAMILY);
    const name = [given, middle, family].filter(Boolean).join(' ');
    if (used.has(name.toLowerCase())) continue;
    if ([...used].some((u) => nameSimilarity(u, name) >= 0.9)) continue;
    used.add(name.toLowerCase());
    const y = 2026 - age;
    const m = 1 + Math.floor(rnd() * 12);
    const d = 1 + Math.floor(rnd() * 28);
    const dxList = age < 12 ? CHILD_DX : ADULT_DX.filter((x) => !x.sex || (x.sex === sex && age >= 18 && age <= 42));
    const dx = pick(dxList);
    return {
      mrn: nextMrn(), given, middle, family, sex, dob: isoDate(y, m, d), phone: nextPhone(),
      ...(age >= 19 && rnd() < 0.6 ? { nid: `ID-DEMO-${++genId}` } : {}),
      conditions: [{ code: dx.code, text: dx.text }],
      ...(dx.med ? { meds: [dx.med] } : {}),
      outpatient: { daysAgo: 3 + Math.floor(rnd() * 300), title: age < 12 ? 'Child welfare clinic' : 'General outpatient clinic' },
      photo: true,
    };
  }
}

const GEN: GenPlan[] = [];
const dupLabels: { a: string; b: string; category: string; note: string }[] = [];
const sameNameLabels: { a: string; b: string; note: string }[] = [];
const missingLabels: string[] = [];
const extraConsistency: { mrn: string; rule: string }[] = [];

for (let i = 0; i < 182; i++) GEN.push({ p: newPerson() });

// 15 exact duplicates: registered twice with identical details.
for (let i = 0; i < 15; i++) {
  const a = GEN[i].p;
  const b: P = { ...a, mrn: nextMrn(), outpatient: { daysAgo: 1 + Math.floor(rnd() * 20), title: 'General outpatient clinic' }, nid: a.nid };
  GEN.push({ p: b });
  dupLabels.push({ a: a.mrn, b: b.mrn, category: 'exact_duplicate', note: 'Registered twice with identical details' });
}

// 25 near duplicates of five kinds.
const SPELL: Record<string, string> = { Kennedy: 'Kenedy', Francis: 'Fransis', Esther: 'Ester', Margaret: 'Magret', Pauline: 'Paulina', Stephen: 'Steven', Isaac: 'Isack', Wycliffe: 'Wyclif', Teresia: 'Teresa', Caroline: 'Carolyne', Lawrence: 'Laurence', Beatrice: 'Betrice', Winnie: 'Winny', Hellen: 'Helen', Dennis: 'Denis' };
for (let i = 0; i < 25; i++) {
  const a = GEN[15 + i].p;
  const kind = ['spelling', 'order_swap', 'dob_swap', 'mrn_transposed', 'middle_dropped'][i % 5];
  let b: P = { ...a, mrn: nextMrn(), outpatient: { daysAgo: 1 + Math.floor(rnd() * 20), title: 'Casualty visit' } };
  if (kind === 'spelling') b = { ...b, given: SPELL[a.given] ?? a.given.replace(/(.)(.)$/, '$2$1') };
  if (kind === 'order_swap') b = { ...b, given: a.family, family: a.given };
  if (kind === 'dob_swap' && a.dob) {
    const [y, m, d] = a.dob.split('-');
    const dd = Number(d) > 12 ? '05' : d;
    b = { ...b, dob: `${y}-${dd}-${m}`, ...(Number(d) > 12 ? {} : {}) };
    if (Number(d) > 12) a.dob = `${y}-${m}-05`;
  }
  if (kind === 'mrn_transposed') {
    // Reserved range 0057xy so the transposed number never collides with another patient.
    const x = 1 + (i % 9);
    const y = (x + 3) % 10;
    a.mrn = `DEMO-0057${x}${y}`;
    b = { ...b, mrn: `DEMO-0057${y}${x}` };
  }
  if (kind === 'middle_dropped') b = { ...b, middle: undefined };
  if (kind !== 'mrn_transposed' && rnd() < 0.3) b = { ...b, phone: undefined };
  GEN.push({ p: b });
  dupLabels.push({ a: a.mrn, b: b.mrn, category: `near_duplicate_${kind}`, note: `Near duplicate: ${kind.replace('_', ' ')}` });
}

// Same-name pairs that are different people (must not be proposed as duplicates).
const pairs: [P, P, string][] = [
  [
    { mrn: nextMrn(), given: 'Mary', middle: 'Wanjiku', family: 'Kariuki', sex: 'female', dob: '1993-08-14', phone: nextPhone(), conditions: [{ code: 'Z34.9', text: 'Antenatal care, 24 weeks' }], outpatient: { daysAgo: 0, title: 'MCH clinic' }, photo: true },
    { mrn: nextMrn(), given: 'Mary', middle: 'Wanjiku', family: 'Kariuki', sex: 'female', dob: '1968-02-27', phone: nextPhone(), conditions: [{ code: 'I10', text: 'Hypertension' }], meds: [med('AMLODIPINE', 'Amlodipine', '10 mg', 'oral', 'once daily')], outpatient: { daysAgo: 0, title: 'General outpatient clinic' }, photo: true },
    'Two Mary Wanjiku Kariuki waiting today',
  ],
  [
    { mrn: nextMrn(), given: 'Baby A of Achieng', family: 'Wekesa', sex: 'female', dob: '2026-11-25', phone: phone(84), conditions: [{ code: 'Z38.3', text: 'Twin newborn, born in hospital' }], outpatient: { daysAgo: 0, title: 'Newborn review' }, guardians: [{ name: 'Achieng Wekesa', relation: 'mother', phone: phone(84), primary: true }], photo: false },
    { mrn: nextMrn(), given: 'Baby B of Achieng', family: 'Wekesa', sex: 'male', dob: '2026-11-25', phone: phone(84), conditions: [{ code: 'Z38.3', text: 'Twin newborn, born in hospital' }], outpatient: { daysAgo: 0, title: 'Newborn review' }, guardians: [{ name: 'Achieng Wekesa', relation: 'mother', phone: phone(84), primary: true }], photo: false },
    'Twins Baby A and Baby B of Achieng Wekesa',
  ],
  [
    { mrn: nextMrn(), given: 'John', family: 'Otieno', sex: 'male', dob: '1979-04-02', phone: nextPhone(), conditions: [{ code: 'I10', text: 'Hypertension' }], outpatient: { daysAgo: 0, title: 'General outpatient clinic' }, photo: true },
    { mrn: nextMrn(), given: 'John', family: 'Otieno', sex: 'male', dob: '2001-10-19', phone: nextPhone(), conditions: [{ code: 'S93.4', text: 'Ankle sprain' }], outpatient: { daysAgo: 0, title: 'General outpatient clinic' }, photo: true },
    'Two John Otieno in the same queue',
  ],
  [
    { mrn: nextMrn(), given: 'Fatuma', family: 'Hassan', sex: 'female', dob: '1985-01-30', phone: nextPhone(), conditions: [{ code: 'E11.9', text: 'Type 2 diabetes mellitus' }], meds: [med('METFORMIN', 'Metformin', '1 g', 'oral', 'twice daily')], outpatient: { daysAgo: 12, title: 'Diabetes clinic visit' }, photo: true },
    { mrn: nextMrn(), given: 'Fatuma', family: 'Hassan', sex: 'female', dob: '2010-07-07', phone: nextPhone(), conditions: [{ code: 'J45.9', text: 'Asthma' }], outpatient: { daysAgo: 30, title: 'Child welfare clinic' }, photo: true },
    'Fatuma Hassan, adult and adolescent',
  ],
  [
    { mrn: nextMrn(), given: 'Peter', family: 'Njoroge', sex: 'male', dob: '1962-12-12', phone: nextPhone(), conditions: [{ code: 'N40', text: 'Benign prostatic hyperplasia' }], outpatient: { daysAgo: 40, title: 'Urology clinic' }, photo: true },
    { mrn: nextMrn(), given: 'Peter', family: 'Njoroge', sex: 'male', dob: '1990-03-21', phone: nextPhone(), conditions: [{ code: 'K29.7', text: 'Gastritis' }], outpatient: { daysAgo: 2, title: 'General outpatient clinic' }, photo: true },
    'Two Peter Njoroge',
  ],
];
for (const [a, b, note] of pairs) {
  GEN.push({ p: a }, { p: b });
  sameNameLabels.push({ a: a.mrn, b: b.mrn, note });
}
sameNameLabels.push({ a: 'DEMO-000301', b: 'DEMO-000302', note: 'Two Gurpreet Kaur, 34 and 71' });

// A child registered with the guardian's national ID (POLICY_VIOLATION).
const guardianId = 'ID-DEMO-3999';
const mum: P = { mrn: nextMrn(), given: 'Rehema', middle: 'Nekesa', family: 'Wanyama', sex: 'female', dob: '1991-05-05', phone: nextPhone(), nid: guardianId, conditions: [{ code: 'Z34.9', text: 'Antenatal care, normal pregnancy' }], outpatient: { daysAgo: 0, title: 'MCH clinic' }, photo: true };
const kid: P = { mrn: nextMrn(), given: 'Baraka', family: 'Wanyama', sex: 'male', dob: '2018-09-09', phone: mum.phone, nid: guardianId, conditions: [{ code: 'J06.9', text: 'Upper respiratory infection' }], outpatient: { daysAgo: 0, title: 'Child welfare clinic' }, guardians: [{ name: 'Rehema Nekesa Wanyama', relation: 'mother', guardianMrn: mum.mrn, phone: mum.phone, primary: true }], photo: true };
GEN.push({ p: mum }, { p: kid });
extraConsistency.push({ mrn: kid.mrn, rule: 'POLICY_VIOLATION' });

// Two unidentified emergency aliases.
GEN.push(
  { p: { mrn: 'DEMO-TMP-0007', given: 'Unknown female', family: 'ED-07', sex: 'female', temporary: true, ward: { code: 'SUR', bed: 'S14', daysAgo: 0, attending: DR.sur, dx: 'Found collapsed, unconscious' }, conditions: [{ code: 'R40.2', text: 'Unconscious, cause unknown' }], flags: ['unconscious_or_emergency', 'no_id'], photo: true } },
  { p: { mrn: 'DEMO-TMP-0009', given: 'Unknown male', family: 'ED-09', sex: 'male', temporary: true, ward: { code: 'SUR', bed: 'S15', daysAgo: 0, attending: DR.sur2, dx: 'Road traffic collision, confused' }, conditions: [{ code: 'S06.0', text: 'Concussion with reduced consciousness' }], orders: [ord('CT_HEAD', 'imaging', 'CT head', 1, { indication: 'Head injury' })], flags: ['unconscious_or_emergency', 'no_id'], photo: true } },
);

// Today's visits: about 60 generated outpatients waiting today.
const todays = GEN.filter((g) => !g.p.ward && !g.p.temporary).slice(40, 95);
for (const g of todays) g.p.outpatient = { daysAgo: 0, title: g.p.outpatient?.title ?? 'General outpatient clinic' };

for (const g of GEN) PATIENTS.push(g.p);

// 20 records with missing fields (no DOB, no phone) for generated patients.
for (let i = 0; i < 20; i++) {
  const p = GEN[60 + i].p;
  const ref = `LAB-M-${String(i + 1).padStart(4, '0')}`;
  EXTRAS.push({
    origin: i % 2 ? 'pharmacy' : 'lab', ref, title: i % 2 ? 'Dispensing record' : 'Full blood count', daysAgo: 1,
    identity: {
      rawName: i % 3 === 0 ? `${p.family} ${p.given}` : `${p.given} ${p.family}`,
      ...(i % 4 === 0 ? { rawSex: p.sex } : {}),
      ...(i % 5 < 2 && p.dob ? { rawDob: p.dob } : {}),
      ...(i % 5 >= 2 && i % 5 < 4 && p.phone ? { phone: p.phone } : {}),
    },
    truth: p.mrn, note: i % 5 === 4 ? 'Name only: no DOB, phone or ID' : i % 5 < 2 ? 'Missing phone and ID' : 'Missing DOB and ID',
    clinical: i % 2
      ? { medications: [{ drug: 'Paracetamol', drugCode: 'PARACETAMOL', dose: '1 g', route: 'oral', frequency: 'every 8 hours', status: 'active' }] }
      : { observations: fbc(1, 12.5, p.sex).map(labObs) },
  });
  missingLabels.push(ref);
}

// Extra drift errors on the scaled set.
{
  const adult = GEN.find((g) => g.p.sex === 'male' && g.p.dob && Number(g.p.dob.slice(0, 4)) < 1990 && !g.p.ward)!.p;
  EXTRAS.push({
    origin: 'outpatient', ref: 'OPD-X-0201', title: 'Clinic note', daysAgo: 2, note: 'Antenatal note confirmed to a man: NOTE_SEX',
    identity: { rawName: `${adult.given} ${adult.family}`, rawSex: 'male' }, truth: null, confirmTo: adult.mrn,
    clinical: { notes: [{ kind: 'clinic', text: 'G2P1 at 28 weeks gestation, fundal height 27 cm.' }] },
  });
  extraConsistency.push({ mrn: adult.mrn, rule: 'NOTE_SEX' });
  const grown = GEN.find((g) => g.p.dob && Number(g.p.dob.slice(0, 4)) < 1985 && !g.p.ward && g.p !== adult)!.p;
  EXTRAS.push({
    origin: 'pharmacy', ref: 'PHA-X-0202', title: 'Dispensing record', daysAgo: 1, note: "Child's paracetamol dose dispensed to an adult: DOSE_AGE",
    identity: { rawName: `${grown.given} ${grown.family}`, rawSex: grown.sex }, truth: grown.mrn, confirmTo: grown.mrn,
    clinical: { medications: [{ drug: 'Paracetamol syrup', drugCode: 'PARACETAMOL', dose: '120 mg', route: 'oral', frequency: 'every 6 hours', status: 'active' }] },
  });
  extraConsistency.push({ mrn: grown.mrn, rule: 'DOSE_AGE' });
  const young = GEN.find((g) => g.p.dob && Number(g.p.dob.slice(0, 4)) >= 2020 && !g.p.ward)!.p;
  EXTRAS.push({
    origin: 'lab', ref: 'LAB-X-0203', title: 'Lipid profile', daysAgo: 2600, note: 'Lab result dated before the patient was born: TIMELINE',
    identity: { rawName: `${young.given} ${young.family}`, rawSex: young.sex }, truth: null, confirmTo: young.mrn,
    clinical: { observations: [labObs({ code: 'LIPIDS', raw: 'Lipid profile', text: 'Total cholesterol 6.1 mmol/L', flag: 'H', daysAgo: 2600 })] },
  });
  extraConsistency.push({ mrn: young.mrn, rule: 'TIMELINE' });
}

const genQueue = [
  ...todays.map((g, i) => ({ servicePoint: g.p.outpatient?.title === 'Child welfare clinic' ? 'OPD-MCH' : 'OPD-GENERAL', ticketNo: `${g.p.outpatient?.title === 'Child welfare clinic' ? 'C' : 'B'}${String(i + 1).padStart(3, '0')}`, mrn: g.p.mrn, arrivedAt: at(0, 7 + (i % 40) * 0.1) })),
  ...[pairs[0][0], pairs[0][1], mum, kid, pairs[1][0], pairs[1][1]].map((p, i) => ({ servicePoint: 'OPD-MCH', ticketNo: `M${String(i + 1).padStart(3, '0')}`, mrn: p.mrn, arrivedAt: at(0, 7.2 + i * 0.15) })),
  ...[pairs[2][0], pairs[2][1]].map((p, i) => ({ servicePoint: 'OPD-GENERAL', ticketNo: `A${String(30 + i)}`, mrn: p.mrn, arrivedAt: at(0, 8 + i * 0.2) })),
];


const WARDS = [
  { code: 'MED', name: 'Medical Ward' },
  { code: 'PMW', name: 'Paediatric and Maternity Ward' },
  { code: 'SUR', name: 'Surgical Ward' },
];

for (const p of PATIENTS) {
  const name = fullName(p);
  const regDays = p.ward ? p.ward.daysAgo : (p.outpatient?.daysAgo ?? 30) + 1;
  push(
    {
      origin: 'registration', originRef: `REG-${p.mrn}`, title: p.temporary ? 'Emergency registration' : 'Registration', recordedAt: at(regDays, 7),
      identity: {
        rawName: name,
        ...(p.dob ? { rawDob: p.dob } : {}),
        rawSex: p.sex,
        ...(p.phone ? { phone: p.phone } : {}),
        ...(p.nid ? { nationalId: p.nid } : {}),
        ...(p.sha ? { shaNumber: p.sha } : {}),
        mrn: p.mrn,
        givenName: p.given,
        ...(p.middle ? { middleNames: p.middle } : {}),
        familyName: p.family,
        ...(p.otherNames ? { otherNames: p.otherNames } : {}),
        ...(p.temporary ? { isTemporary: true } : {}),
      },
      ...(p.ward
        ? { admission: { wardCode: p.ward.code, bedLabel: p.ward.bed, admittedAt: at(p.ward.daysAgo, 10), attending: p.ward.attending, primaryDiagnosis: p.ward.dx } }
        : {}),
    },
    p.mrn,
    true,
  );

  const wardIdentity = {
    rawName: p.temporary ? name : `${p.family.toUpperCase()} ${[p.given, p.middle].filter(Boolean).join(' ')}`,
    ...(p.dob ? { rawDob: ddmmyyyy(p.dob) } : {}),
    rawSex: p.sex,
    ...(p.phone ? { phone: p.phone } : {}),
  };
  const conditions = [
    ...(p.conditions ?? []).map((c) => ({ category: c.category ?? 'diagnosis', ...(c.code ? { code: c.code } : {}), text: c.text, clinicalStatus: 'active', ...(c.onset ? { onset: c.onset } : {}) })),
    ...(p.allergies ?? []).map((a) => ({ category: 'allergy', code: a.cls, text: a.text, clinicalStatus: 'active' })),
  ];
  const meds = (p.meds ?? []).map((m) => ({ drug: m.drug, drugCode: m.code, dose: m.dose, route: m.route, frequency: m.frequency, status: 'active' }));

  if (p.ward) {
    push(
      {
        origin: 'ward', originRef: `WARD-${p.mrn}-ADM`, title: `Admission to ${WARDS.find((w) => w.code === p.ward!.code)!.name}`, recordedAt: at(p.ward.daysAgo, 10),
        identity: wardIdentity,
        clinical: {
          ...(conditions.length ? { conditions } : {}),
          ...(meds.length ? { medications: meds } : {}),
          notes: [{ kind: 'admission', text: `Admitted under ${p.ward.attending}. ${p.ward.dx}.` }],
        },
      },
      p.mrn,
      true,
    );
    push(
      {
        origin: 'ward', originRef: `WARD-${p.mrn}-OBS`, title: 'Nursing observations', recordedAt: at(0, 6),
        identity: wardIdentity,
        clinical: { notes: [{ kind: 'nursing', text: 'Observations recorded on the morning round.' }] },
      },
      p.mrn,
      true,
    );
  }

  const firstCode = p.conditions?.find((c) => c.code)?.code;
  const complaint = firstCode ? complaintFor(firstCode) : null;
  if (p.ward && complaint) {
    push(
      {
        origin: 'outpatient', originRef: `TRI-${p.mrn}`, title: 'Casualty triage', recordedAt: at(p.ward.daysAgo, 8),
        identity: { rawName: `${p.given} ${p.family}`, ...(p.dob ? { rawDob: p.dob } : {}), rawSex: p.sex },
        clinical: { notes: [{ kind: 'triage', text: complaint }] },
      },
      p.mrn,
      true,
    );
  }

  if (p.meds?.length && !p.temporary) {
    push(
      {
        origin: 'pharmacy', originRef: `PHA-${p.mrn}`, title: 'Dispensing record', recordedAt: at(p.ward ? Math.max(0, p.ward.daysAgo - 1) : (p.outpatient?.daysAgo ?? 30), 11),
        identity: { rawName: `${p.given} ${p.family}`, ...(p.dob ? { rawDob: p.dob } : {}), rawSex: p.sex, ...(p.phone ? { phone: p.phone } : {}) },
        clinical: { medications: meds },
      },
      p.mrn,
      true,
    );
  }

  (p.labs ?? []).forEach((l, i) => {
    const agedDob = p.dob && i % 3 === 2 ? `${Math.floor((DAY0 - Date.parse(p.dob.length === 4 ? `${p.dob}-07-01` : p.dob)) / (365.25 * D))}y` : p.dob;
    push(
      {
        origin: 'lab', originRef: `LAB-${p.mrn}-${String(i + 1).padStart(2, '0')}`, title: canonicalLab(l.raw).display, recordedAt: at(l.daysAgo, 9),
        identity: { rawName: i % 2 === 0 ? `${p.given} ${p.family}` : `${p.family} ${p.given}`, ...(agedDob ? { rawDob: agedDob } : {}), rawSex: p.sex, ...(p.phone && i === 0 ? { phone: p.phone } : {}) },
        clinical: { observations: [labObs(l)] },
      },
      p.mrn,
      true,
    );
  });

  if (p.outpatient || (p.conditions?.length && !p.ward)) {
    const o = p.outpatient ?? { daysAgo: 30, title: 'Clinic visit' };
    push(
      {
        origin: 'outpatient', originRef: `OPD-${p.mrn}`, title: o.title, recordedAt: at(o.daysAgo, 10),
        identity: { rawName: fullName(p), ...(p.dob ? { rawDob: p.dob } : {}), rawSex: p.sex, ...(p.nid ? { nationalId: p.nid } : {}), ...(p.phone ? { phone: p.phone } : {}) },
        clinical: {
          ...(conditions.length ? { conditions } : {}),
          ...(meds.length && !p.ward ? { medications: meds } : {}),
          notes: [{ kind: 'clinic', text: `${o.title}.` }],
        },
      },
      p.mrn,
      true,
    );
  }

  if (p.radiology) {
    push(
      {
        origin: 'radiology', originRef: `RAD-${p.mrn}`, title: p.radiology.title, recordedAt: at(p.radiology.daysAgo, 12),
        identity: { rawName: `${p.given} ${p.family}`, ...(p.dob ? { rawDob: ddmmyyyy(p.dob) } : {}), rawSex: p.sex },
        clinical: { notes: [{ kind: 'report', text: p.radiology.text }] },
      },
      p.mrn,
      true,
    );
  }

  (p.orders ?? []).forEach((o, i) => {
    push(
      {
        origin: 'order_entry', originRef: `ORD-${p.mrn}-${String(i + 1).padStart(2, '0')}`, title: `Order: ${o.display}`, recordedAt: at(o.orderedDaysAgo ?? 0, 5),
        identity: { rawName: o.writtenName ?? fullName(p), ...(p.dob ? { rawDob: p.dob } : {}), rawSex: p.sex, mrn: p.mrn },
        clinical: {
          order: {
            kind: o.kind, code: o.code, display: o.display,
            ...(o.dose ? { dose: o.dose } : {}), ...(o.route ? { route: o.route } : {}), ...(o.frequency ? { frequency: o.frequency } : {}),
            ...(o.indication ? { indicationText: o.indication } : {}),
            orderedByName: p.ward?.attending ?? DR.med, orderedAt: at(o.orderedDaysAgo ?? 0, 5), dueAt: iso(DAY0 + o.dueInHours * H),
          },
        },
      },
      p.mrn,
      o.confirmed ?? true,
    );
  });
}

for (const e of EXTRAS) {
  push(
    { origin: e.origin, originRef: e.ref, title: e.title, recordedAt: at(e.daysAgo, 9), identity: e.identity, ...(e.clinical ? { clinical: e.clinical } : {}) },
    e.truth,
    (e.confirm ?? false) && !e.confirmTo,
    e.note,
  );
  if (e.confirmTo) confirmLinks.push({ origin: e.origin, originRef: e.ref, mrn: e.confirmTo });
}
for (const u of UNRESOLVED_ORDERS) {
  push(
    {
      origin: 'order_entry', originRef: u.ref, title: `Order: ${u.order.display}`, recordedAt: at(0, 5), identity: u.identity,
      clinical: { order: { ...u.order, orderedAt: at(0, 5), dueAt: iso(DAY0 + u.dueInHours * H) } },
    },
    u.truth,
    false,
    u.note,
  );
}

// Orders carry the HMIS MRN, but this layer still links them only through a confirmed link.
for (const r of records) {
  if (r.origin === 'order_entry') {
    const id = r.identity as Record<string, unknown>;
    delete id.mrn;
  }
}

const extras = {
  wards: WARDS,
  profiles: PATIENTS.filter((p) => p.flags?.length).map((p) => ({ mrn: p.mrn, flags: p.flags! })),
  guardians: PATIENTS.flatMap((p) =>
    (p.guardians ?? []).map((g) => ({
      mrn: p.mrn, guardianName: g.name, relation: g.relation,
      ...(g.guardianMrn ? { guardianMrn: g.guardianMrn } : {}),
      ...(g.phone ? { phone: g.phone } : {}),
      isPrimary: g.primary ?? false,
    })),
  ),
  photos: PATIENTS.filter((p) => p.photo).map((p) => ({ mrn: p.mrn, file: `avatars/${p.mrn}.png`, mime: 'image/png' as const })),
  wristbands: PATIENTS.filter((p) => p.ward).map((p) => ({ mrn: p.mrn, revokedReprints: p.wristbandReprints ?? 0 })),
  confirmLinks,
};

mkdirSync(join(OUT, 'avatars'), { recursive: true });
PATIENTS.filter((p) => p.photo).forEach((p, i) => {
  const ageYears = p.dob ? 2026 - Number(p.dob.slice(0, 4)) : 40;
  writeFileSync(join(OUT, 'avatars', `${p.mrn}.png`), renderAvatar(i, { sex: p.sex, ageYears }));
});

writeFileSync(join(OUT, 'records.json'), JSON.stringify(records, null, 1) + '\n');
writeFileSync(join(OUT, 'extras.json'), JSON.stringify(extras, null, 1) + '\n');
writeFileSync(join(OUT, 'ground-truth.json'), JSON.stringify(truth, null, 1) + '\n');

const queue = {
  servicePoints: [{ code: 'OPD-GENERAL', name: 'General outpatient clinic' }, { code: 'OPD-MCH', name: 'Mother and child clinic' }],
  tickets: [
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A014', mrn: 'DEMO-000607', arrivedAt: at(0, 7) },
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A015', mrn: 'DEMO-000801', arrivedAt: at(0, 7.25) },
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A016', mrn: 'DEMO-000608', arrivedAt: at(0, 7.4) },
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A017', mrn: 'DEMO-000802', arrivedAt: at(0, 7.5) },
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A018', mrn: 'DEMO-000604', arrivedAt: at(0, 7.75) },
    { servicePoint: 'OPD-GENERAL', ticketNo: 'A019', mrn: 'DEMO-000132', arrivedAt: at(0, 8) },
    ...genQueue,
  ],
};

const labels = {
  duplicates: [
    { a: 'DEMO-000123', b: 'DEMO-000132', note: 'MRN digits transposed' },
    { a: 'DEMO-000608', b: 'DEMO-000708', note: 'Name order swapped' },
    { a: 'DEMO-000711', b: 'DEMO-000912', note: 'Newborn registered as baby of the mother, then under her own name' },
    { a: 'DEMO-000605', b: 'DEMO-000615', note: 'Middle name dropped at a casualty visit' },
    ...dupLabels,
  ],
  sameNamePairs: sameNameLabels,
  missingFieldRecords: missingLabels,
  watchdog: [
    { orderRef: 'ORD-DEMO-000233-02', presentMrn: 'DEMO-000233', expect: 'BETTER_FIT_OTHER' },
    { orderRef: 'ORD-DEMO-000417-01', presentMrn: 'DEMO-000233', expect: 'PATIENT_MISMATCH' },
    { orderRef: 'ORD-DEMO-000305-01', presentMrn: 'DEMO-000305', expect: 'ALLERGY' },
    { orderRef: 'ORD-DEMO-000503-01', presentMrn: 'DEMO-000503', expect: 'SEX' },
    { orderRef: 'ORD-DEMO-000302-02', presentMrn: 'DEMO-000302', expect: 'SEX' },
    { orderRef: 'ORD-DEMO-000408-02', presentMrn: 'DEMO-000408', expect: 'AGE' },
    { orderRef: 'ORD-X-0001', presentMrn: 'DEMO-000301', expect: 'IDENTITY_UNRESOLVED' },
  ],
  consistency: [
    { mrn: 'DEMO-000302', rule: 'DX_RX_MISMATCH' },
    { mrn: 'DEMO-000302', rule: 'BLOODGROUP_CONFLICT' },
    { mrn: 'DEMO-000503', rule: 'SEX_CONFLICT' },
    { mrn: 'DEMO-000402', rule: 'AGE_CONFLICT' },
    { mrn: 'DEMO-000305', rule: 'ALLERGY_DISPENSED' },
    { mrn: 'DEMO-000504', rule: 'TRIAGE_DX_CONFLICT' },
    { mrn: 'DEMO-000315', rule: 'ORDER_WITHOUT_RESULT' },
    ...extraConsistency,
  ],
};
writeFileSync(join(OUT, 'queue.json'), JSON.stringify(queue, null, 1) + '\n');
writeFileSync(join(OUT, 'labels.json'), JSON.stringify(labels, null, 1) + '\n');

const byOrigin = records.reduce<Record<string, number>>((m, r) => ((m[r.origin] = (m[r.origin] ?? 0) + 1), m), {});
console.log(
  JSON.stringify({ patients: PATIENTS.length, records: records.length, byOrigin, confirmLinks: confirmLinks.length, pending: truth.filter((t) => t.note).length, photos: extras.photos.length }),
);
