import type { BoardBed, IdFlag, Sex, WardBoard, WardListItem, DobPrecision } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { assertCan } from '@/lib/rbac/guard';
import { recentMovesForWard, type RecentMove } from './patientFlow';
import { ageOf, displayName, initials, isoReq, mrnTail, notFound, wardAlerts } from './_shared';

export async function listWards(s: Session): Promise<WardListItem[]> {
  assertCan(s, 'ward.view');
  const sql = db();
  const wards = await sql<{ id: string; code: string; name: string; occupied: number; due: number }[]>`
    SELECT w.id, w.code, w.name,
      (SELECT count(*)::int FROM admissions a WHERE a.ward_id = w.id AND a.discharged_at IS NULL) AS occupied,
      (SELECT count(*)::int FROM orders o JOIN admissions a ON a.patient_id = o.patient_id AND a.discharged_at IS NULL
        WHERE a.ward_id = w.id AND o.status = 'active' AND (o.due_at IS NULL OR o.due_at <= now() + interval '4 hours')) AS due
    FROM wards w ORDER BY w.name`;
  const out: WardListItem[] = [];
  for (const w of wards) {
    const { alerts } = await wardAlerts(sql, w.id);
    out.push({ id: w.id, code: w.code, name: w.name, occupiedBeds: w.occupied, alertCount: alerts.size, dueOrders: w.due });
  }
  return out;
}

function boardMove(m: RecentMove | undefined): BoardBed['recentMove'] {
  if (!m) return null;
  return { fromWard: m.fromWard, fromBed: m.fromBed, toWard: m.toWard, toBed: m.toBed, movedAt: m.movedAt, reason: m.reason };
}

function bedSort(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export async function getWardBoard(s: Session, wardId: string): Promise<WardBoard> {
  assertCan(s, 'ward.view');
  const sql = db();
  const [ward] = await sql<{ id: string; code: string; name: string }[]>`SELECT id, code, name FROM wards WHERE id = ${wardId}`;
  if (!ward) notFound('Ward not found.');

  const rows = await sql<
    {
      admission_id: string;
      bed_label: string;
      admitted_at: Date;
      primary_diagnosis: string | null;
      patient_id: string;
      mrn: string;
      given_name: string;
      middle_names: string | null;
      family_name: string;
      dob: string | null;
      dob_precision: DobPrecision;
      sex: Sex;
      is_temporary: boolean;
      flags: IdFlag[] | null;
      has_photo: boolean;
      pending: number;
      due: number;
      open_flags: number;
    }[]
  >`
    SELECT a.id AS admission_id, a.bed_label, a.admitted_at, a.primary_diagnosis,
      p.id AS patient_id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex, p.is_temporary,
      pr.flags,
      EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS has_photo,
      COALESCE(pend.n, 0)::int AS pending,
      COALESCE(due.n, 0)::int AS due,
      COALESCE(cf.n, 0)::int AS open_flags
    FROM admissions a
    JOIN patients p ON p.id = a.patient_id
    LEFT JOIN patient_id_profiles pr ON pr.patient_id = p.id
    LEFT JOIN (SELECT patient_id, count(*) AS n FROM record_links WHERE status = 'candidate' GROUP BY patient_id) pend ON pend.patient_id = p.id
    LEFT JOIN (SELECT patient_id, count(*) AS n FROM orders WHERE status = 'active' AND (due_at IS NULL OR due_at <= now() + interval '4 hours')
               GROUP BY patient_id) due ON due.patient_id = p.id
    LEFT JOIN (SELECT patient_id, count(*) AS n FROM consistency_flags WHERE status IN ('open','acknowledged') GROUP BY patient_id) cf ON cf.patient_id = p.id
    WHERE a.ward_id = ${wardId} AND a.discharged_at IS NULL`;

  const { alerts } = await wardAlerts(sql, wardId);
  const moves = await recentMovesForWard(sql, wardId);
  const now = new Date();
  const beds = rows
    .map((r) => {
      const age = ageOf(r.dob, r.dob_precision, now);
      return {
        bedLabel: r.bed_label,
        admissionId: r.admission_id,
        admittedAt: isoReq(r.admitted_at),
        patient: {
          id: r.patient_id,
          displayName: displayName(r.given_name, r.middle_names, r.family_name),
          initials: initials(r.given_name, r.family_name),
          hasPhoto: r.has_photo,
          mrnTail: mrnTail(r.mrn),
          ageYears: age.ageYears,
          ageBand: age.ageBand,
          sex: r.sex,
          primaryDiagnosis: r.primary_diagnosis,
          idFlags: r.flags ?? [],
          isTemporary: r.is_temporary,
        },
        nameAlert: alerts.get(r.patient_id) ?? null,
        pendingReviewCount: r.pending,
        dueOrderCount: r.due,
        openFlagCount: r.open_flags,
        recentMove: boardMove(moves.get(r.patient_id)),
      };
    })
    .sort((a, b) => bedSort(a.bedLabel, b.bedLabel));
  return { ward, beds };
}
