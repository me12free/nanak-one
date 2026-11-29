import type { Session } from '@/lib/auth/types';
import type { VisitPassScanOutput, VisitPassSentOutput } from '@/lib/contracts';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { decryptText } from '@/lib/crypto';
import { verifyVisitPass, visitPassCode, visitPassKey } from '@/lib/crypto/visitPass';
import { maskLast4 } from '@/lib/sms/code';
import { smsAdapter, SmsDeliveryError } from '@/lib/sms';
import { BRAND } from '@/lib/brand';
import { codeTarget } from './phoneCode';

const SENDS_PER_VISIT_PER_10_MIN = 3;
const NOT_A_PASS = 'This code is not a valid visit pass for today.';

function key(): Buffer {
  const k = env().wristbandKey;
  // Fail closed like wristbands: without the key no pass is sent or accepted.
  if (!k) throw new HttpError(503, 'internal_error', 'Visit passes are not set up on this server yet.');
  return visitPassKey(k);
}

export function visitPassUrl(code: string): string {
  return `${env().appBaseUrl}/p/${code}`;
}

export function visitPassText(ticketLabel: string, url: string): string {
  return `${BRAND.name}: your ${BRAND.smsHospital} visit pass, ticket ${ticketLabel}. Show it at any desk: ${url} . Staff will still check who you are.`;
}

interface ActiveVisit {
  id: string;
  patient_id: string;
  ticket_label: string;
}

async function activeVisit(visitId: string): Promise<ActiveVisit | null> {
  const [v] = await db()<ActiveVisit[]>`
    SELECT id, patient_id, ticket_label FROM opd_visits WHERE id = ${visitId} AND status = 'active' AND service_day = current_date`;
  return v ?? null;
}

export async function sendVisitPass(s: Session, visitId: string): Promise<VisitPassSentOutput> {
  assertCan(s, 'patient.search');
  const sql = db();
  const visit = await activeVisit(visitId);
  if (!visit) throw new HttpError(404, 'not_found', 'No active visit today.');
  const { target } = await codeTarget(sql, visit.patient_id);
  if (!target) throw new HttpError(409, 'invalid_state', 'There is no phone number on file to send the pass to.');
  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM visit_passes WHERE visit_id = ${visitId} AND created_at > now() - interval '10 minutes'`;
  if (n >= SENDS_PER_VISIT_PER_10_MIN) throw new HttpError(429, 'rate_limited', 'The pass was sent several times already. Wait a few minutes.');
  const to = decryptText(target.phoneEnc, 'phone');
  const sentTo = maskLast4(to);
  const adapter = smsAdapter();
  const body = visitPassText(visit.ticket_label, visitPassUrl(visitPassCode(key(), visit.id)));
  await sql.begin(async (tx) => {
    await tx`INSERT INTO visit_passes (visit_id, sent_by) VALUES (${visitId}, ${s.userId})`;
    try {
      await adapter.send(tx, { to, toMasked: sentTo, body, sentBy: s.userId });
    } catch (err) {
      if (err instanceof SmsDeliveryError) throw new HttpError(502, 'delivery_failed', 'The SMS could not be sent.');
      throw err;
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'visit_pass.send',
      entityType: 'opd_visit',
      entityId: visit.id,
      patientId: visit.patient_id,
      details: { to: sentTo, recipient: target.recipient, provider: adapter.name },
    });
  });
  return { sentTo, recipient: target.recipient, ticketLabel: visit.ticket_label, demoOutbox: adapter.showsMessages };
}

/** Finds the visit and patient, like a wristband scan. It never creates or extends an identity check. */
export async function resolveVisitPass(s: Session, raw: string): Promise<VisitPassScanOutput> {
  assertCan(s, 'patient.search');
  const visitId = verifyVisitPass(key(), raw);
  const visit = visitId ? await activeVisit(visitId) : null;
  await db().begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'visit_pass.scan',
      entityType: 'opd_visit',
      entityId: visit?.id ?? null,
      ...(visit ? { patientId: visit.patient_id } : {}),
      details: { outcome: visit ? 'found' : visitId ? 'not_active' : 'invalid' },
    }),
  );
  if (!visit) throw new HttpError(404, 'not_found', NOT_A_PASS);
  return { patientId: visit.patient_id, visitId: visit.id, ticketLabel: visit.ticket_label };
}

/** For the public pass page: the ticket label only, and only for a valid pass for an active visit today. */
export async function publicVisitPass(raw: string): Promise<{ ticketLabel: string; code: string } | null> {
  const k = env().wristbandKey;
  if (!k) return null;
  const visitId = verifyVisitPass(visitPassKey(k), raw);
  const visit = visitId ? await activeVisit(visitId) : null;
  return visit ? { ticketLabel: visit.ticket_label, code: raw.trim() } : null;
}
