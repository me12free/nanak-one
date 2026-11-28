import type { JourneyEvent, JourneyOutput, JourneyQuery, OrderKind, Origin, VerifEntry } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { ensureChartAccess } from './records';

const ORIGIN_TOUCHPOINT: Record<Origin, JourneyEvent['touchpoint']> = {
  registration: 'registration',
  outpatient: 'consultation',
  ward: 'ward',
  lab: 'lab',
  pharmacy: 'pharmacy',
  radiology: 'imaging',
  order_entry: 'order',
};
const ACTION_TOUCHPOINT: Record<OrderKind, JourneyEvent['touchpoint']> = { medication: 'ward', lab: 'lab', imaging: 'imaging' };
const ACTION_TITLE: Record<string, string> = {
  med_given: 'Medication given',
  med_withheld: 'Medication withheld',
  sample_collected: 'Sample collected',
  imaging_done: 'Imaging done',
  not_done: 'Not done',
};

/** Hospital day boundaries in East Africa Time (UTC+3, no daylight saving). */
function dayRange(date: string | undefined): { day: string; from: Date; to: Date } {
  const day = date ?? new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  const from = new Date(`${day}T00:00:00+03:00`);
  return { day, from, to: new Date(from.getTime() + 86_400_000) };
}

export async function getJourney(s: Session, patientId: string, q: JourneyQuery & { entry?: VerifEntry }): Promise<JourneyOutput> {
  const sql = db();
  await ensureChartAccess(sql, s, patientId, q.entry);
  const { day, from, to } = dayRange(q.date);

  const records = await sql<{ id: string; origin: Origin; title: string; recorded_at: Date; triage: boolean; decided_by_name: string | null }[]>`
    SELECT sr.id, sr.origin, sr.title, sr.recorded_at,
      EXISTS (SELECT 1 FROM notes n WHERE n.source_record_id = sr.id AND n.kind = 'triage') AS triage, u.display_name AS decided_by_name
    FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id LEFT JOIN users u ON u.id = l.decided_by
    WHERE l.patient_id = ${patientId} AND l.status = 'confirmed' AND sr.recorded_at >= ${from} AND sr.recorded_at < ${to}`;
  const flags = await sql<{ id: string; severity: string; message: string; status: string; ids: string[] }[]>`
    SELECT id, severity, message, status, ARRAY(SELECT jsonb_array_elements_text(evidence->'sourceRecordIds')) AS ids
    FROM consistency_flags WHERE patient_id = ${patientId}`;
  const tickets = await sql<{ id: string; service_point: string; ticket_label: string; status: string; created_at: Date; called_at: Date | null }[]>`
    SELECT id, service_point, ticket_label, status, created_at, called_at FROM queue_tickets
    WHERE patient_id = ${patientId} AND created_at >= ${from} AND created_at < ${to}`;
  const checks = await sql<{ id: string; context: string; result: string; passes: number; required_passes: number; created_at: Date; staff: string }[]>`
    SELECT v.id, v.context, v.result, v.passes, v.required_passes, v.created_at, u.display_name AS staff
    FROM verification_events v JOIN users u ON u.id = v.user_id
    WHERE v.patient_id = ${patientId} AND v.created_at >= ${from} AND v.created_at < ${to}`;
  const runs = await sql<{ id: string; verdict: string; created_at: Date; staff: string; display: string; overridden: boolean }[]>`
    SELECT r.id, r.verdict, r.created_at, u.display_name AS staff, o.display, (r.overridden_at IS NOT NULL) AS overridden
    FROM watchdog_runs r JOIN users u ON u.id = r.created_by JOIN orders o ON o.id = r.order_id
    WHERE r.present_patient_id = ${patientId} AND r.created_at >= ${from} AND r.created_at < ${to}`;
  const runFlags = runs.length
    ? await sql<{ id: string; run_id: string; severity: string; message: string }[]>`
        SELECT id, run_id, severity, message FROM watchdog_flags WHERE run_id = ANY(${runs.map((r) => r.id)}::uuid[])`
    : [];
  const actions = await sql<{ id: string; action: string; performed_at: Date; staff: string; display: string; kind: OrderKind; source_record_id: string }[]>`
    SELECT oa.id, oa.action, oa.performed_at, u.display_name AS staff, o.display, o.kind, o.source_record_id
    FROM order_actions oa JOIN users u ON u.id = oa.performed_by JOIN orders o ON o.id = oa.order_id
    WHERE oa.patient_id = ${patientId} AND oa.performed_at >= ${from} AND oa.performed_at < ${to}`;

  const events: JourneyEvent[] = [
    ...records.map((r) => ({
      id: `rec:${r.id}`,
      touchpoint: r.triage ? ('triage' as const) : ORIGIN_TOUCHPOINT[r.origin],
      at: r.recorded_at.toISOString(),
      title: r.title,
      detail: null,
      sourceRecordId: r.id,
      origin: r.origin,
      orderKind: null,
      staff: r.decided_by_name,
      flags: flags
        .filter((f) => f.ids.includes(r.id))
        .map((f) => ({ id: f.id, kind: 'consistency' as const, severity: f.severity, message: f.message, status: f.status })),
    })),
    ...tickets.map((t) => ({
      id: `ticket:${t.id}`,
      touchpoint: 'queue' as const,
      at: (t.called_at ?? t.created_at).toISOString(),
      title: `Queue ${t.service_point}, ticket ${t.ticket_label}`,
      detail: t.status.replace('_', ' '),
      sourceRecordId: null,
      origin: null,
      orderKind: null,
      staff: null,
      flags: [],
    })),
    ...checks.map((c) => ({
      id: `verify:${c.id}`,
      touchpoint: 'identity' as const,
      at: c.created_at.toISOString(),
      title: `Identity check (${c.context.replace('_', ' ')}): ${c.result}`,
      detail: `${c.passes} of ${c.required_passes} checks passed`,
      sourceRecordId: null,
      origin: null,
      orderKind: null,
      staff: c.staff,
      flags: [],
    })),
    ...runs.map((r) => ({
      id: `run:${r.id}`,
      touchpoint: 'order' as const,
      at: r.created_at.toISOString(),
      title: `Safety check before ${r.display}: ${r.verdict.replace('_', ' ')}`,
      detail: r.overridden ? 'Overridden with a reason' : null,
      sourceRecordId: null,
      origin: null,
      orderKind: null,
      staff: r.staff,
      flags: runFlags.filter((f) => f.run_id === r.id).map((f) => ({ id: f.id, kind: 'watchdog' as const, severity: f.severity, message: f.message, status: null })),
    })),
    ...actions.map((a) => ({
      id: `action:${a.id}`,
      touchpoint: ACTION_TOUCHPOINT[a.kind],
      at: a.performed_at.toISOString(),
      title: `${ACTION_TITLE[a.action] ?? a.action}: ${a.display}`,
      detail: null,
      sourceRecordId: a.source_record_id,
      origin: null,
      orderKind: a.kind,
      staff: a.staff,
      flags: [],
    })),
  ].sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));

  return { patientId, date: day, events };
}
