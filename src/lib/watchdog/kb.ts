import type { KbEntry } from './types';

/**
 * Demonstration rule set (kb1) for the wrong-patient check. It is not clinical guidance
 * and must be reviewed by the hospital's clinicians and pharmacists before real use.
 * An empty `indications` list means the order is not checked for an indication.
 */
const Y = 365;

const DIABETES = { textMatch: ['diabetes', 'diabetic', 'dka', 'hyperglycaemia', 'hyperglycemia'], label: 'diabetes' };
const MALARIA = { icd10Prefix: 'B5', textMatch: ['malaria'], label: 'malaria' };

export const KB: readonly KbEntry[] = [
  {
    code: 'INSULIN_SOLUBLE', kind: 'medication', display: 'Soluble insulin', drugClasses: ['INSULIN'],
    indications: [{ icd10Prefix: 'E10', ...DIABETES }, { icd10Prefix: 'E11', ...DIABETES }, { icd10Prefix: 'E13', ...DIABETES }, { icd10Prefix: 'E14', ...DIABETES }],
    labTriggers: [{ code: 'HBA1C', flags: ['H'], label: 'high HbA1c' }, { code: 'RBS', flags: ['H'], label: 'high blood sugar' }, { code: 'FBS', flags: ['H'], label: 'high fasting sugar' }],
    minIntervalHours: 4,
  },
  {
    code: 'INSULIN_PREMIXED', kind: 'medication', display: 'Premixed insulin 30/70', drugClasses: ['INSULIN'],
    indications: [{ icd10Prefix: 'E10', ...DIABETES }, { icd10Prefix: 'E11', ...DIABETES }],
    labTriggers: [{ code: 'HBA1C', flags: ['H'], label: 'high HbA1c' }, { code: 'RBS', flags: ['H'], label: 'high blood sugar' }],
    minIntervalHours: 10,
  },
  {
    code: 'METFORMIN', kind: 'medication', display: 'Metformin', drugClasses: ['BIGUANIDE'],
    indications: [{ icd10Prefix: 'E11', ...DIABETES }],
    labTriggers: [{ code: 'HBA1C', flags: ['H'], label: 'high HbA1c' }],
    minAgeDays: 10 * Y, minIntervalHours: 8,
  },
  {
    code: 'ARTEMETHER_LUMEFANTRINE', kind: 'medication', display: 'Artemether-lumefantrine', drugClasses: ['ANTIMALARIAL_ACT'],
    indications: [MALARIA],
    labTriggers: [{ code: 'MALARIA_RDT', flags: ['POS'], label: 'positive malaria test' }, { code: 'MALARIA_BS', flags: ['POS'], label: 'malaria parasites seen' }],
    minIntervalHours: 8,
  },
  {
    code: 'ARTESUNATE_IV', kind: 'medication', display: 'Artesunate IV', drugClasses: ['ANTIMALARIAL_ARTEMISININ'],
    indications: [MALARIA],
    labTriggers: [{ code: 'MALARIA_RDT', flags: ['POS'], label: 'positive malaria test' }, { code: 'MALARIA_BS', flags: ['POS'], label: 'malaria parasites seen' }],
    minIntervalHours: 10,
  },
  {
    code: 'AMOXICILLIN', kind: 'medication', display: 'Amoxicillin', drugClasses: ['PENICILLIN', 'BETA_LACTAM'],
    indications: [
      { icd10Prefix: 'J18', textMatch: ['pneumonia'], label: 'pneumonia' },
      { icd10Prefix: 'J0', textMatch: ['tonsillitis', 'pharyngitis', 'sinusitis'], label: 'upper respiratory infection' },
      { icd10Prefix: 'H66', textMatch: ['otitis'], label: 'ear infection' },
    ],
    labTriggers: [], minIntervalHours: 6,
  },
  {
    code: 'CEFTRIAXONE', kind: 'medication', display: 'Ceftriaxone', drugClasses: ['CEPHALOSPORIN', 'BETA_LACTAM'],
    indications: [
      { icd10Prefix: 'J18', textMatch: ['pneumonia'], label: 'pneumonia' },
      { icd10Prefix: 'A41', textMatch: ['sepsis'], label: 'sepsis' },
      { icd10Prefix: 'G00', textMatch: ['meningitis'], label: 'meningitis' },
      { icd10Prefix: 'N39', textMatch: ['urinary tract infection', 'uti', 'pyelonephritis'], label: 'urinary infection' },
      { icd10Prefix: 'K35', textMatch: ['appendicitis'], label: 'appendicitis' },
      { icd10Prefix: 'K81', textMatch: ['cholecystitis'], label: 'cholecystitis' },
      { icd10Prefix: 'L0', textMatch: ['foot ulcer', 'cellulitis', 'wound infection', 'abscess'], label: 'skin or wound infection' },
    ],
    labTriggers: [], minIntervalHours: 12,
  },
  {
    code: 'FUROSEMIDE', kind: 'medication', display: 'Furosemide', drugClasses: ['LOOP_DIURETIC'],
    indications: [
      { icd10Prefix: 'I50', textMatch: ['heart failure', 'chf'], label: 'heart failure' },
      { icd10Prefix: 'N18', textMatch: ['chronic kidney'], label: 'chronic kidney disease' },
      { icd10Prefix: 'R60', textMatch: ['oedema', 'edema'], label: 'oedema' },
    ],
    labTriggers: [], minIntervalHours: 6,
  },
  {
    code: 'WARFARIN', kind: 'medication', display: 'Warfarin', drugClasses: ['ANTICOAGULANT', 'VITAMIN_K_ANTAGONIST'],
    indications: [
      { icd10Prefix: 'I48', textMatch: ['atrial fibrillation'], label: 'atrial fibrillation' },
      { icd10Prefix: 'I26', textMatch: ['pulmonary embol'], label: 'pulmonary embolism' },
      { icd10Prefix: 'I80', textMatch: ['deep vein', 'dvt'], label: 'deep vein thrombosis' },
      { icd10Prefix: 'Z95', textMatch: ['valve replacement'], label: 'heart valve replacement' },
    ],
    labTriggers: [], minIntervalHours: 20,
  },
  {
    code: 'ENOXAPARIN', kind: 'medication', display: 'Enoxaparin', drugClasses: ['ANTICOAGULANT', 'HEPARIN'],
    indications: [
      { icd10Prefix: 'I80', textMatch: ['deep vein', 'dvt'], label: 'deep vein thrombosis' },
      { icd10Prefix: 'I26', textMatch: ['pulmonary embol'], label: 'pulmonary embolism' },
      { icd10Prefix: 'I48', textMatch: ['atrial fibrillation'], label: 'atrial fibrillation' },
      { textMatch: ['thromboprophylaxis', 'post-operative', 'postoperative', 'immobil', 'fracture', 'hernia', 'appendic'], label: 'clot prevention' },
      { icd10Prefix: 'S7', label: 'clot prevention' },
      { icd10Prefix: 'S8', label: 'clot prevention' },
      { icd10Prefix: 'K40', label: 'clot prevention' },
    ],
    labTriggers: [], minIntervalHours: 12,
  },
  {
    code: 'RHZE', kind: 'medication', display: 'RHZE (TB treatment)', drugClasses: ['ANTI_TB', 'RIFAMYCIN'],
    indications: [{ icd10Prefix: 'A1', textMatch: ['tuberculosis', ' tb'], label: 'tuberculosis' }],
    labTriggers: [{ code: 'GENEXPERT', flags: ['POS'], label: 'positive GeneXpert' }],
    minIntervalHours: 20,
  },
  {
    code: 'PARACETAMOL', kind: 'medication', display: 'Paracetamol', drugClasses: ['ANALGESIC_SIMPLE'],
    indications: [], labTriggers: [], minIntervalHours: 4,
  },
  {
    code: 'OXYTOCIN', kind: 'medication', display: 'Oxytocin', drugClasses: ['UTEROTONIC'],
    indications: [
      { icd10Prefix: 'O', textMatch: ['labour', 'labor', 'delivery', 'postpartum', 'pregnan'], label: 'labour or delivery' },
      { icd10Prefix: 'Z37', label: 'delivery' },
    ],
    labTriggers: [], sex: 'female', minAgeDays: 10 * Y, minIntervalHours: 1,
  },
  {
    code: 'DOXYCYCLINE', kind: 'medication', display: 'Doxycycline', drugClasses: ['TETRACYCLINE'],
    indications: [
      { icd10Prefix: 'J18', textMatch: ['pneumonia'], label: 'pneumonia' },
      { icd10Prefix: 'A75', textMatch: ['rickettsia', 'typhus'], label: 'rickettsial infection' },
      { icd10Prefix: 'A56', textMatch: ['chlamydia'], label: 'chlamydia' },
      { icd10Prefix: 'A27', textMatch: ['leptospir'], label: 'leptospirosis' },
    ],
    labTriggers: [], minAgeDays: 8 * Y, minIntervalHours: 12,
  },
  {
    code: 'ASPIRIN', kind: 'medication', display: 'Aspirin', drugClasses: ['SALICYLATE', 'NSAID'],
    indications: [
      { icd10Prefix: 'I2', textMatch: ['angina', 'myocardial', 'coronary'], label: 'heart disease' },
      { icd10Prefix: 'I63', textMatch: ['stroke', 'infarct'], label: 'stroke' },
    ],
    labTriggers: [], minAgeDays: 16 * Y, minIntervalHours: 20,
  },
  {
    code: 'SALBUTAMOL', kind: 'medication', display: 'Salbutamol', drugClasses: ['BETA2_AGONIST'],
    indications: [
      { icd10Prefix: 'J45', textMatch: ['asthma', 'wheez'], label: 'asthma' },
      { icd10Prefix: 'J44', textMatch: ['copd', 'chronic obstructive'], label: 'COPD' },
      { icd10Prefix: 'J21', textMatch: ['bronchiolitis'], label: 'bronchiolitis' },
    ],
    labTriggers: [], minIntervalHours: 1,
  },
  {
    code: 'IRON_SUCROSE', kind: 'medication', display: 'Iron sucrose IV', drugClasses: ['IRON_PARENTERAL'],
    indications: [
      { icd10Prefix: 'D50', textMatch: ['iron deficiency'], label: 'iron deficiency anaemia' },
      { icd10Prefix: 'D64', textMatch: ['anaemia', 'anemia'], label: 'anaemia' },
      { icd10Prefix: 'O99.0', textMatch: ['anaemia in pregnancy'], label: 'anaemia in pregnancy' },
    ],
    labTriggers: [{ code: 'HB', flags: ['L'], label: 'low haemoglobin' }],
    minIntervalHours: 24,
  },
  {
    code: 'COTRIMOXAZOLE', kind: 'medication', display: 'Co-trimoxazole', drugClasses: ['SULFONAMIDE'],
    indications: [
      { icd10Prefix: 'B2', textMatch: ['hiv'], label: 'HIV' },
      { icd10Prefix: 'N39', textMatch: ['urinary tract infection', 'uti'], label: 'urinary infection' },
      { icd10Prefix: 'B59', textMatch: ['pneumocystis'], label: 'pneumocystis' },
    ],
    labTriggers: [], minAgeDays: 42, minIntervalHours: 10,
  },
  {
    code: 'AMLODIPINE', kind: 'medication', display: 'Amlodipine', drugClasses: ['CALCIUM_CHANNEL_BLOCKER'],
    indications: [{ icd10Prefix: 'I1', textMatch: ['hypertension'], label: 'hypertension' }],
    labTriggers: [], minAgeDays: 6 * Y, minIntervalHours: 20,
  },
  {
    code: 'BLOOD_TRANSFUSION', kind: 'medication', display: 'Packed red cell transfusion', drugClasses: ['BLOOD_PRODUCT'],
    indications: [
      { icd10Prefix: 'D6', textMatch: ['anaemia', 'anemia'], label: 'anaemia' },
      { icd10Prefix: 'D5', textMatch: ['anaemia', 'anemia', 'sickle'], label: 'anaemia' },
      { icd10Prefix: 'O72', textMatch: ['haemorrhage', 'hemorrhage', 'bleeding'], label: 'severe bleeding' },
    ],
    labTriggers: [{ code: 'HB', flags: ['L'], label: 'low haemoglobin' }],
    minIntervalHours: 4,
  },
  {
    code: 'HBA1C', kind: 'lab', display: 'HbA1c', drugClasses: [],
    indications: [{ icd10Prefix: 'E1', ...DIABETES }],
    labTriggers: [{ code: 'RBS', flags: ['H'], label: 'high blood sugar' }],
    minIntervalHours: 24 * 60,
  },
  { code: 'MALARIA_RDT', kind: 'lab', display: 'Malaria rapid test', drugClasses: [], indications: [], labTriggers: [], minIntervalHours: 6 },
  { code: 'FBC', kind: 'lab', display: 'Full blood count', drugClasses: [], indications: [], labTriggers: [], minIntervalHours: 12 },
  { code: 'UEC', kind: 'lab', display: 'Urea, electrolytes and creatinine', drugClasses: [], indications: [], labTriggers: [], minIntervalHours: 12 },
  {
    code: 'INR', kind: 'lab', display: 'INR', drugClasses: [],
    indications: [
      { icd10Prefix: 'I48', textMatch: ['atrial fibrillation'], label: 'atrial fibrillation' },
      { icd10Prefix: 'I80', textMatch: ['deep vein', 'dvt'], label: 'deep vein thrombosis' },
      { textMatch: ['warfarin', 'liver'], label: 'anticoagulation or liver disease' },
    ],
    labTriggers: [], minIntervalHours: 12,
  },
  {
    code: 'PSA', kind: 'lab', display: 'PSA (prostate specific antigen)', drugClasses: [],
    indications: [
      { icd10Prefix: 'N40', textMatch: ['prostat'], label: 'prostate disease' },
      { icd10Prefix: 'C61', textMatch: ['prostate cancer'], label: 'prostate cancer' },
    ],
    labTriggers: [], sex: 'male', minAgeDays: 18 * Y, minIntervalHours: 24 * 30,
  },
  { code: 'HCG', kind: 'lab', display: 'Pregnancy test (hCG)', drugClasses: [], indications: [], labTriggers: [], sex: 'female', minAgeDays: 9 * Y, minIntervalHours: 24 },
  {
    code: 'GENEXPERT', kind: 'lab', display: 'GeneXpert MTB/RIF', drugClasses: [],
    indications: [{ icd10Prefix: 'A1', textMatch: ['tuberculosis', 'cough', 'tb '], label: 'suspected TB' }, { icd10Prefix: 'R05', label: 'cough' }],
    labTriggers: [], minIntervalHours: 24,
  },
  { code: 'XR_CHEST', kind: 'imaging', display: 'Chest X-ray', drugClasses: [], indications: [], labTriggers: [], minIntervalHours: 12 },
  {
    code: 'US_OBSTETRIC', kind: 'imaging', display: 'Obstetric ultrasound', drugClasses: [],
    indications: [
      { icd10Prefix: 'O', textMatch: ['pregnan', 'antenatal', 'gestation'], label: 'pregnancy' },
      { icd10Prefix: 'Z3', textMatch: ['pregnan'], label: 'pregnancy' },
    ],
    labTriggers: [{ code: 'HCG', flags: ['POS'], label: 'positive pregnancy test' }],
    sex: 'female', minAgeDays: 9 * Y, minIntervalHours: 24,
  },
  {
    code: 'CT_HEAD', kind: 'imaging', display: 'CT head', drugClasses: [],
    indications: [
      { icd10Prefix: 'S06', textMatch: ['head injury', 'head trauma'], label: 'head injury' },
      { icd10Prefix: 'I6', textMatch: ['stroke'], label: 'stroke' },
      { icd10Prefix: 'R40', textMatch: ['unconscious', 'coma', 'reduced consciousness'], label: 'reduced consciousness' },
      { icd10Prefix: 'R56', textMatch: ['seizure', 'convulsion'], label: 'seizure' },
    ],
    labTriggers: [], minIntervalHours: 12,
  },
  {
    code: 'MAMMOGRAM', kind: 'imaging', display: 'Mammogram', drugClasses: [],
    indications: [
      { icd10Prefix: 'N63', textMatch: ['breast lump'], label: 'breast lump' },
      { icd10Prefix: 'C50', textMatch: ['breast cancer'], label: 'breast cancer' },
    ],
    labTriggers: [], sex: 'female', minAgeDays: 18 * Y, minIntervalHours: 24 * 180,
  },
];

const BY_CODE = new Map(KB.map((e) => [e.code, e]));

export function kbEntry(code: string): KbEntry | undefined {
  return BY_CODE.get(code);
}
