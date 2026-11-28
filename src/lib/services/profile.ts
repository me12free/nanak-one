import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { writeAuditStandalone } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { ensureChartAccess } from './records';
import { patientAlert, isoReq, iso } from './_shared';

export interface TrendPoint {
  at: string;
  value: number;
  sourceRecordId: string;
}
export interface ProfileExtras {
  preferredLanguage: string | null;
  careTeam: { attending: string | null; ward: string; bed: string; admittedAt: string; lengthOfStayDays: number; diagnosis: string | null } | null;
  vitals: { code: string; name: string; value: string; unit: string | null; at: string; sourceRecordId: string }[];
  trends: { code: string; name: string; unit: string | null; points: TrendPoint[] }[];
  appointments: { date: string; servicePoint: string; reason: string; status: string }[];
  visits: { at: string; origin: string; title: string; sourceRecordId: string }[];
  identityChecks: { at: string; context: string; result: string; passes: number; required: number; staff: string; methods: string[] }[];
  nameAlertWith: { displayName: string; bedLabel: string | null }[];
  openFlags: { severity: string; message: string; status: string }[];
  faceEnrolled: boolean;
}

const VITALS = ['BP_SYS', 'BP_DIA', 'PULSE', 'WEIGHT', 'TEMP', 'SPO2', 'RR'];
const TRENDS = ['HBA1C', 'HB', 'CREAT'];

/** The profile parts the summary does not already provide. Same gate as the chart; audited as a patient view. */
export async function getPatientProfile(s: Session, patientId: string): Promise<ProfileExtras> {
  assertCan(s, 'summary.view');
  const sql = db();
  await ensureChartAccess(sql, s, patientId, undefined);
  const [p] = await sql<{ preferred_language: string | null; face: boolean }[]>`
    SELECT preferred_language, EXISTS (SELECT 1 FROM face_templates f WHERE f.patient_id = p.id) AS face FROM patients p WHERE id = ${patientId}`;
  const [adm] = await sql<{ attending: string | null; ward: string; bed_label: string; admitted_at: Date; primary_diagnosis: string | null }[]>`
    SELECT a.attending, w.name AS ward, a.bed_label, a.admitted_at, a.primary_diagnosis FROM admissions a JOIN wards w ON w.id = a.ward_id
    WHERE a.patient_id = ${patientId} AND a.discharged_at IS NULL`;
  const obs = await sql<{ code: string; raw_name: string; value_num: string | null; value_text: string | null; unit: string | null; effective_at: Date; sr: string }[]>`
    SELECT o.code, o.raw_name, o.value_num::text AS value_num, o.value_text, o.unit, o.effective_at, o.source_record_id AS sr
    FROM observations o JOIN record_links l ON l.source_record_id = o.source_record_id AND l.status = 'confirmed'
    WHERE l.patient_id = ${patientId} AND o.code = ANY(${[...VITALS, ...TRENDS]}) ORDER BY o.effective_at`;
  const vitals = VITALS.flatMap((c) => {
    const last = obs.filter((o) => o.code === c).at(-1);
    return last ? [{ code: c, name: last.raw_name, value: last.value_num ?? last.value_text ?? '', unit: last.unit, at: isoReq(last.effective_at), sourceRecordId: last.sr }] : [];
  });
  const trends = TRENDS.map((c) => {
    const rows = obs.filter((o) => o.code === c && o.value_num !== null);
    return { code: c, name: rows[0]?.raw_name ?? c, unit: rows[0]?.unit ?? null, points: rows.map((r) => ({ at: isoReq(r.effective_at), value: Number(r.value_num), sourceRecordId: r.sr })) };
  }).filter((t) => t.points.length > 0);
  const appts = await sql<{ appt_date: string; service_point: string; reason: string; status: string }[]>`
    SELECT appt_date::text, service_point, reason, status FROM appointments WHERE patient_id = ${patientId}
    ORDER BY (appt_date >= current_date) DESC, abs(appt_date - current_date) LIMIT 5`;
  const visits = await sql<{ recorded_at: Date; origin: string; title: string; id: string }[]>`
    SELECT sr.recorded_at, sr.origin::text AS origin, sr.title, sr.id FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
    WHERE l.patient_id = ${patientId} AND l.status = 'confirmed' AND sr.origin IN ('outpatient','ward','radiology')
    ORDER BY sr.recorded_at DESC LIMIT 8`;
  const checks = await sql<{ created_at: Date; context: string; result: string; passes: number; required_passes: number; staff: string; steps: unknown }[]>`
    SELECT v.created_at, v.context::text AS context, v.result::text AS result, v.passes, v.required_passes, u.display_name AS staff, v.steps
    FROM verification_events v JOIN users u ON u.id = v.user_id WHERE v.patient_id = ${patientId} ORDER BY v.created_at DESC LIMIT 6`;
  const flags = await sql<{ severity: string; message: string; status: string }[]>`
    SELECT severity, message, status FROM consistency_flags WHERE patient_id = ${patientId} AND status IN ('open','acknowledged') ORDER BY created_at DESC LIMIT 8`;
  const alert = await patientAlert(sql, patientId);
  await writeAuditStandalone(sql, {
    actor: { userId: s.userId, role: s.role, requestId: s.requestId },
    action: 'patient.view',
    entityType: 'patient',
    entityId: patientId,
    patientId,
    details: { view: 'profile' },
  });
  const now = Date.now();
  return {
    preferredLanguage: p?.preferred_language ?? null,
    careTeam: adm
      ? {
          attending: adm.attending,
          ward: adm.ward,
          bed: adm.bed_label,
          admittedAt: isoReq(adm.admitted_at),
          lengthOfStayDays: Math.max(0, Math.floor((now - adm.admitted_at.getTime()) / 86_400_000)),
          diagnosis: adm.primary_diagnosis,
        }
      : null,
    vitals,
    trends,
    appointments: appts.map((a) => ({ date: a.appt_date, servicePoint: a.service_point, reason: a.reason, status: a.status })),
    visits: visits.map((v) => ({ at: isoReq(v.recorded_at), origin: v.origin, title: v.title, sourceRecordId: v.id })),
    identityChecks: checks.map((c) => ({
      at: iso(c.created_at) ?? '',
      context: c.context,
      result: c.result,
      passes: c.passes,
      required: c.required_passes,
      staff: c.staff,
      methods: Array.isArray(c.steps) ? (c.steps as { method?: unknown }[]).map((x) => (typeof x.method === 'string' ? x.method : '')).filter(Boolean) : [],
    })),
    nameAlertWith: alert?.others.map((o) => ({ displayName: o.displayName, bedLabel: o.bedLabel })) ?? [],
    openFlags: [...flags],
    faceEnrolled: p?.face ?? false,
  };
}
