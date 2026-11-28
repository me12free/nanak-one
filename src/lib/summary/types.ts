import type { Sex } from '../matching/types';
import type { LabFlag, OrderKind } from '../watchdog/types';

export const ORIGINS = ['registration', 'ward', 'lab', 'pharmacy', 'radiology', 'outpatient', 'order_entry'] as const;
export type Origin = (typeof ORIGINS)[number];

/** One confirmed source record with its clinical rows, as loaded by the service layer. */
export interface ConfirmedRecord {
  id: string;
  origin: Origin;
  title: string;
  recordedAt: string;
  observations: {
    code: string;
    rawName: string;
    valueNum: number | null;
    valueText: string | null;
    unit: string | null;
    refLow: number | null;
    refHigh: number | null;
    flag: LabFlag | null;
    effectiveAt: string;
  }[];
  conditions: {
    category: 'problem' | 'diagnosis' | 'allergy';
    code: string | null;
    text: string;
    clinicalStatus: string;
    onset: string | null;
  }[];
  medications: {
    drug: string;
    drugCode: string | null;
    dose: string | null;
    route: string | null;
    frequency: string | null;
    status: string;
    startDate: string | null;
    endDate: string | null;
  }[];
  notes: { kind: string; text: string }[];
  admission?: { wardName: string; bedLabel: string; admittedAt: string; primaryDiagnosis: string | null } | null;
}

export interface SummaryOrderInput {
  id: string;
  kind: OrderKind;
  display: string;
  status: 'active' | 'completed' | 'cancelled';
  dueAt: string | null;
  sourceRecordId: string;
}

export interface SummaryPatientInput {
  id: string;
  ageYears: number | null;
  sex: Sex;
  hasPhoto: boolean;
}

export interface SummaryItem {
  text: string;
  sourceRecordIds: string[];
  at: string | null;
}

export interface SummaryResultItem extends SummaryItem {
  code: string;
  testName: string;
  value: string;
  unit: string | null;
  flag: LabFlag | null;
  /** Earlier values of the same test, newest first. */
  previous: { value: string; at: string; sourceRecordId: string }[];
}

export interface SummaryOrderItem extends SummaryItem {
  id: string;
  kind: OrderKind;
  display: string;
  status: 'active' | 'completed' | 'cancelled';
  dueAt: string | null;
}

export interface StructuredSummary {
  patientId: string;
  generatedAt: string;
  photo: boolean;
  allergies: SummaryItem[];
  problems: SummaryItem[];
  medications: SummaryItem[];
  results: SummaryResultItem[];
  events: SummaryItem[];
  orders: SummaryOrderItem[];
  /** Records whose content conflicts, e.g. an allergy recorded in one source and a drug of that class active in another. */
  contradictions: SummaryItem[];
  recordCount: number;
  sourceRecordIds: string[];
}
