import type { ConditionCategory, ObsFlag, Origin, Condition, Medication, Note, Observation } from '@/lib/contracts';
import type { ConfirmedRecord } from '@/lib/summary';
import type { Db } from '@/lib/db/client';
import { isoReq } from './_shared';

export interface ClinicalRows {
  observations: Map<string, Observation[]>;
  conditions: Map<string, Condition[]>;
  medications: Map<string, Medication[]>;
  notes: Map<string, Note[]>;
}

function group<T extends { sr: string }, U>(rows: T[], map: (r: T) => U): Map<string, U[]> {
  const m = new Map<string, U[]>();
  for (const r of rows) {
    const list = m.get(r.sr) ?? [];
    list.push(map(r));
    m.set(r.sr, list);
  }
  return m;
}

export async function loadClinical(sql: Db, recordIds: string[]): Promise<ClinicalRows> {
  if (recordIds.length === 0) return { observations: new Map(), conditions: new Map(), medications: new Map(), notes: new Map() };
  const [obs, conds, meds, notes] = await Promise.all([
    sql<{ sr: string; id: string; code: string; raw_name: string; value_num: number | null; value_text: string | null; unit: string | null; ref_low: number | null; ref_high: number | null; flag: ObsFlag | null; effective_at: Date }[]>`
      SELECT source_record_id AS sr, id, code, raw_name, value_num::float8 AS value_num, value_text, unit,
             ref_low::float8 AS ref_low, ref_high::float8 AS ref_high, flag, effective_at
      FROM observations WHERE source_record_id = ANY(${recordIds}::uuid[]) ORDER BY effective_at`,
    sql<{ sr: string; id: string; category: ConditionCategory; code: string | null; text: string; clinical_status: string; onset: string | null }[]>`
      SELECT source_record_id AS sr, id, category, code, text, clinical_status, onset::text AS onset
      FROM conditions WHERE source_record_id = ANY(${recordIds}::uuid[])`,
    sql<{ sr: string; id: string; drug: string; drug_code: string | null; dose: string | null; route: string | null; frequency: string | null; status: string; start_date: string | null; end_date: string | null }[]>`
      SELECT source_record_id AS sr, id, drug, drug_code, dose, route, frequency, status, start_date::text AS start_date, end_date::text AS end_date
      FROM medications WHERE source_record_id = ANY(${recordIds}::uuid[])`,
    sql<{ sr: string; id: string; kind: string; text: string }[]>`
      SELECT source_record_id AS sr, id, kind, text FROM notes WHERE source_record_id = ANY(${recordIds}::uuid[])`,
  ]);
  return {
    observations: group(obs, (o) => ({
      id: o.id,
      code: o.code,
      rawName: o.raw_name,
      valueNum: o.value_num,
      valueText: o.value_text,
      unit: o.unit,
      refLow: o.ref_low,
      refHigh: o.ref_high,
      flag: o.flag,
      effectiveAt: isoReq(o.effective_at),
    })),
    conditions: group(conds, (c) => ({ id: c.id, category: c.category, code: c.code, text: c.text, clinicalStatus: c.clinical_status, onset: c.onset })),
    medications: group(meds, (m) => ({
      id: m.id,
      drug: m.drug,
      drugCode: m.drug_code,
      dose: m.dose,
      route: m.route,
      frequency: m.frequency,
      status: m.status,
      startDate: m.start_date,
      endDate: m.end_date,
    })),
    notes: group(notes, (n) => ({ id: n.id, kind: n.kind, text: n.text })),
  };
}

export interface RecordHeader {
  id: string;
  origin: Origin;
  title: string;
  recorded_at: Date;
  link_id: string;
  link_method: 'engine' | 'manual' | 'origin';
  decided_at: Date | null;
  decided_by_name: string | null;
}

/** The patient's chart: source records with a confirmed link, and nothing else (D9). */
export async function loadConfirmedHeaders(sql: Db, patientIds: string[]): Promise<(RecordHeader & { patient_id: string })[]> {
  if (patientIds.length === 0) return [];
  return sql<(RecordHeader & { patient_id: string })[]>`
    SELECT sr.id, sr.origin, sr.title, sr.recorded_at, l.id AS link_id, l.method AS link_method, l.decided_at,
           u.display_name AS decided_by_name, l.patient_id
    FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
    LEFT JOIN users u ON u.id = l.decided_by
    WHERE l.patient_id = ANY(${patientIds}::uuid[]) AND l.status = 'confirmed'
    ORDER BY sr.recorded_at DESC`;
}

export function toConfirmedRecords(headers: RecordHeader[], c: ClinicalRows): ConfirmedRecord[] {
  return headers.map((h) => ({
    id: h.id,
    origin: h.origin,
    title: h.title,
    recordedAt: isoReq(h.recorded_at),
    observations: (c.observations.get(h.id) ?? []).map(({ id: _id, ...o }) => (void _id, o)),
    conditions: (c.conditions.get(h.id) ?? []).map(({ id: _id, ...o }) => (void _id, o)),
    medications: (c.medications.get(h.id) ?? []).map(({ id: _id, ...o }) => (void _id, o)),
    notes: (c.notes.get(h.id) ?? []).map(({ id: _id, ...o }) => (void _id, o)),
  }));
}

export async function loadConfirmedRecords(sql: Db, patientId: string): Promise<{ headers: RecordHeader[]; records: ConfirmedRecord[]; clinical: ClinicalRows }> {
  const headers = await loadConfirmedHeaders(sql, [patientId]);
  const clinical = await loadClinical(sql, headers.map((h) => h.id));
  return { headers, records: toConfirmedRecords(headers, clinical), clinical };
}
