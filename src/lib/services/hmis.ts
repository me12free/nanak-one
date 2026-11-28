import { createHmac, timingSafeEqual } from 'node:crypto';
import type { HmisDecision, HmisEventInput, HmisEventOutput, SourceRecordInput, Touchpoint } from '@/lib/contracts';
import type { ConsistencyRecord } from '@/lib/consistency';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { HttpError } from '@/lib/http/errors';
import { explainPair } from '@/lib/matching';
import { importRecords } from '@/lib/adapters';
import { evaluatePatientConsistency } from './consistency';
import { getMatchContext } from './_shared';
import { patientIdentity, recordIdentity } from './matching';

export const SIGNATURE_WINDOW_S = 300;
const HOLD_AT: Touchpoint[] = ['lab', 'pharmacy', 'imaging'];

/**
 * Service-to-service authentication for the HMIS hook: HMAC-SHA256 over `${timestamp}.${rawBody}` with the hook's own
 * secret, compared in constant time, within a 5-minute window. Rejects before any parsing or business logic.
 */
export function guardHmisHook(req: Request, rawBody: string): void {
  const e = env();
  if (!e.hmisHookEnabled) throw new HttpError(404, 'not_found');
  const ts = req.headers.get('x-rr-timestamp') ?? '';
  const sig = (req.headers.get('x-rr-signature') ?? '').replace(/^sha256=/, '');
  if (!/^\d{9,11}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) throw new HttpError(401, 'unauthenticated', 'Missing or malformed signature.');
  if (Math.abs(Date.now() / 1000 - Number(ts)) > SIGNATURE_WINDOW_S) throw new HttpError(401, 'unauthenticated', 'Signature timestamp outside the allowed window.');
  const expected = createHmac('sha256', e.hmisHookSecret).update(`${ts}.${rawBody}`).digest();
  const given = Buffer.from(sig, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, 'unauthenticated', 'Bad signature.');
}

async function* one(r: SourceRecordInput) {
  yield r;
}

function asConsistencyRecord(id: string, r: SourceRecordInput): ConsistencyRecord {
  const c = r.clinical ?? {};
  return {
    id,
    origin: r.origin,
    title: r.title,
    recordedAt: new Date(r.recordedAt).toISOString(),
    recordedSex: r.identity.rawSex ?? 'unknown',
    observations: (c.observations ?? []).map((o) => ({
      code: o.code,
      rawName: o.rawName,
      valueNum: o.valueNum ?? null,
      valueText: o.valueText ?? null,
      unit: o.unit ?? null,
      refLow: o.refLow ?? null,
      refHigh: o.refHigh ?? null,
      flag: o.flag ?? null,
      effectiveAt: new Date(o.effectiveAt).toISOString(),
    })),
    conditions: (c.conditions ?? []).map((x) => ({ category: x.category, code: x.code ?? null, text: x.text, clinicalStatus: x.clinicalStatus ?? 'active', onset: x.onset ?? null })),
    medications: (c.medications ?? []).map((m) => ({
      drug: m.drug,
      drugCode: m.drugCode ?? null,
      dose: m.dose ?? null,
      route: m.route ?? null,
      frequency: m.frequency ?? null,
      status: m.status ?? 'active',
      startDate: m.startDate ?? null,
      endDate: m.endDate ?? null,
    })),
    notes: (c.notes ?? []).map((n) => ({ kind: n.kind, text: n.text })),
  };
}

const rank: Record<HmisDecision, number> = { allow: 0, warn: 1, hold: 2 };

/** Evaluates one touchpoint event. It stores the record like any import and never links it automatically. */
export async function handleHmisEvent(input: HmisEventInput): Promise<HmisEventOutput> {
  const sql = db();
  const [seen] = await sql<{ response: HmisEventOutput }[]>`SELECT response FROM hmis_events WHERE event_id = ${input.eventId}`;
  if (seen) return { ...seen.response, replayed: true };

  await importRecords(one(input.record), { adapter: 'json', actor: null, startedBy: null, runSweep: false });
  const [rec] = await sql<{ id: string; confirmed_patient_id: string | null }[]>`
    SELECT sr.id, (SELECT patient_id FROM record_links l WHERE l.source_record_id = sr.id AND l.status = 'confirmed') AS confirmed_patient_id
    FROM source_records sr WHERE sr.origin = ${input.record.origin} AND sr.origin_ref = ${input.record.originRef}`;

  let patientId: string | null = rec?.confirmed_patient_id ?? null;
  if (input.patientMrn) {
    const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${input.patientMrn}`;
    patientId = p?.id ?? null;
  }

  const flags: HmisEventOutput['flags'] = [];
  const holdable = HOLD_AT.includes(input.touchpoint);
  if (!patientId) {
    flags.push({
      code: 'IDENTITY_UNRESOLVED',
      severity: holdable ? 'high' : 'medium',
      message: 'No confirmed patient for this event. Confirm the identity with two identifiers before continuing.',
      recommendedAction: holdable ? 'hold' : 'ask_identifier',
      askForIdentifier: null,
    });
  } else if (rec) {
    const [pr] = await sql<Parameters<typeof patientIdentity>[0][]>`
      SELECT id, given_name, middle_names, family_name, other_names, dob::text AS dob, dob_precision, sex, national_id_bidx, sha_bidx, phone_bidx
      FROM patients WHERE id = ${patientId}`;
    const [rr] = await sql<Parameters<typeof recordIdentity>[0][]>`
      SELECT id, raw_name, name_search, name_phonetic, parsed_dob::text AS dob, dob_precision, raw_sex, national_id_bidx, sha_bidx, phone_bidx
      FROM source_records WHERE id = ${rec.id}`;
    const fit = explainPair(recordIdentity(rr), patientIdentity(pr), await getMatchContext(sql));
    const hard = fit.conflicts.filter((c) => c === 'sex_mismatch' || c === 'same_name_different_id' || c === 'dob_far');
    if (fit.score < 35 || hard.length > 0) {
      flags.push({
        code: 'IDENTITY_MISMATCH',
        severity: 'high',
        message: `The identity on this event does not fit the patient it was sent for${hard.length ? ` (${hard.join(', ').replace(/_/g, ' ')})` : ''}.`,
        recommendedAction: holdable ? 'hold' : 'ask_identifier',
        askForIdentifier: null,
      });
    }
    const result = await evaluatePatientConsistency(sql, patientId, asConsistencyRecord(rec.id, input.record));
    for (const f of result.flags) {
      if (!f.evidence.sourceRecordIds.includes(rec.id)) continue;
      const action = f.severity === 'high' && holdable ? 'hold' : f.recommendedAction;
      flags.push({ code: f.ruleCode, severity: f.severity, message: f.message, recommendedAction: action, askForIdentifier: f.askForIdentifier });
    }
  }

  const decision = flags.reduce<HmisDecision>((d, f) => {
    const x: HmisDecision = f.recommendedAction === 'hold' ? 'hold' : f.recommendedAction === 'allow' ? 'allow' : 'warn';
    return rank[x] > rank[d] ? x : d;
  }, 'allow');
  const out: HmisEventOutput = {
    eventId: input.eventId,
    decision,
    sourceRecordId: rec?.id ?? null,
    patientResolved: patientId !== null,
    flags,
    replayed: false,
  };
  await sql.begin(async (tx) => {
    const r = await tx`
      INSERT INTO hmis_events (event_id, touchpoint, source_record_id, patient_id, decision, response)
      VALUES (${input.eventId}, ${input.touchpoint}, ${rec?.id ?? null}, ${patientId}, ${decision}, ${tx.json(out as never)})
      ON CONFLICT (event_id) DO NOTHING`;
    if (r.count)
      await writeAudit(tx, {
        actor: null,
        action: 'hmis.event',
        entityType: 'hmis_event',
        entityId: input.eventId,
        patientId,
        details: { touchpoint: input.touchpoint, decision, flags: flags.map((f) => f.code) },
      });
  });
  return out;
}
