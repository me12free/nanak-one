import QRCode from 'qrcode';
import type { WristbandInput, WristbandOutput, WristbandScanOutput } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac';
import { randomToken } from '@/lib/crypto';
import { WRISTBAND_QR, macMatches, parseWristbandPayload, wristbandMac, wristbandPayload } from '@/lib/crypto/wristband';
import { HttpError } from '@/lib/http/errors';
import { notFound } from './_shared';

const NOT_A_WRISTBAND = 'This code is not a recognised wristband.';

function signingKey(): Buffer {
  const k = env().wristbandKey;
  // Fail closed: without the key no wristband is printed or accepted, never an unsigned fallback.
  if (!k) throw new HttpError(503, 'internal_error', 'Wristbands are not set up on this server yet.');
  return k;
}

export async function issueWristband(s: Session, patientId: string, input: WristbandInput): Promise<WristbandOutput> {
  assertCan(s, 'wristband.issue');
  const serial = randomToken(16);
  return db().begin(async (tx) => {
    const [p] = await tx<{ id: string; mrn: string }[]>`SELECT id, mrn FROM patients WHERE id = ${patientId} FOR UPDATE`;
    if (!p) notFound('Patient not found.');
    const payload = wristbandPayload(signingKey(), p.mrn, serial);
    await tx`
      UPDATE wristbands SET revoked_at = now(), revoke_reason = ${input.reason?.trim() || 'reprint'}
      WHERE patient_id = ${patientId} AND revoked_at IS NULL`;
    const [w] = await tx<{ id: string }[]>`
      INSERT INTO wristbands (patient_id, token, issued_by) VALUES (${patientId}, ${serial}, ${s.userId}) RETURNING id`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'wristband.issue',
      entityType: 'wristband',
      entityId: w.id,
      patientId,
      details: { wristbandId: w.id },
    });
    const qrSvg = await QRCode.toString(payload, { type: 'svg', ...WRISTBAND_QR });
    return { wristbandId: w.id, qrSvg, payload };
  });
}

type BandMatch = { kind: 'unknown' } | { kind: 'revoked' | 'active'; wristbandId: string; patientId: string };

/** Verifies a scanned payload against every band issued for that MRN. Pure apart from the lookup, so it is unit tested. */
export function matchWristband(
  key: Buffer,
  raw: string,
  bands: { id: string; patient_id: string; mrn: string; token: string; revoked_at: Date | null }[],
): BandMatch {
  const parsed = parseWristbandPayload(raw);
  if (!parsed) return { kind: 'unknown' };
  let hit: BandMatch = { kind: 'unknown' };
  for (const b of bands) {
    if (b.mrn !== parsed.mrn) continue;
    // Compare against every band without stopping early so timing does not reveal how many reprints exist.
    if (macMatches(wristbandMac(key, b.mrn, b.token), parsed.mac) && hit.kind === 'unknown') {
      hit = { kind: b.revoked_at ? 'revoked' : 'active', wristbandId: b.id, patientId: b.patient_id };
    }
  }
  return hit;
}

/** Locates a record only (I4): never creates or extends a verification. The scanned text is never echoed back. */
export async function resolveWristband(s: Session, raw: string): Promise<WristbandScanOutput> {
  assertCan(s, 'patient.search');
  const actor = { userId: s.userId, role: s.role, requestId: s.requestId };
  const parsed = parseWristbandPayload(raw);
  const outcome = await db().begin(async (tx) => {
    const bands = parsed
      ? await tx<{ id: string; patient_id: string; mrn: string; token: string; revoked_at: Date | null }[]>`
          SELECT w.id, w.patient_id, p.mrn, w.token, w.revoked_at FROM wristbands w JOIN patients p ON p.id = w.patient_id WHERE p.mrn = ${parsed.mrn}`
      : [];
    const m = matchWristband(signingKey(), raw, bands);
    if (m.kind === 'unknown') {
      await writeAudit(tx, { actor, action: 'wristband.scan', entityType: 'wristband', entityId: null, details: { outcome: 'unknown' } });
      return m;
    }
    await writeAudit(tx, {
      actor,
      action: m.kind === 'revoked' ? 'wristband.scan_revoked' : 'wristband.scan',
      entityType: 'wristband',
      entityId: m.wristbandId,
      patientId: m.patientId,
      details: { outcome: m.kind },
    });
    return m;
  });
  if (outcome.kind === 'unknown') throw new HttpError(404, 'not_found', NOT_A_WRISTBAND);
  if (outcome.kind === 'revoked')
    throw new HttpError(410, 'revoked', 'This wristband has been replaced. Do not use it. Find the patient another way and check identity.');
  return { patientId: outcome.patientId };
}
