import type { DobPrecision, Sex, IdFlag, NameAlert as WireNameAlert } from '@/lib/contracts';
import type { MatchContext } from '@/lib/matching';
import { buildTokenFreq, nameAlertGroups } from '@/lib/matching';
import { ageBandFor } from '@/lib/identity';
import type { Db } from '@/lib/db/client';
import { decryptText, maskId, maskPhone } from '@/lib/crypto';
import { HttpError } from '@/lib/http/errors';

export function displayName(given: string, middle: string | null, family: string): string {
  const rest = [given, middle].filter((x): x is string => !!x && !!x.trim()).join(' ');
  return rest ? `${family.toUpperCase()}, ${rest}` : family.toUpperCase();
}

export function fullName(given: string, middle: string | null, family: string): string {
  return [given, middle, family].filter((x): x is string => !!x && !!x.trim()).join(' ');
}

export function initials(given: string, family: string): string {
  return `${given.trim()[0] ?? ''}${family.trim()[0] ?? ''}`.toUpperCase();
}

export function mrnTail(mrn: string): string {
  return mrn.replace(/[^A-Za-z0-9]/g, '').slice(-4);
}

export function ageOf(dob: string | null, precision: DobPrecision, now = new Date()) {
  return ageBandFor(dob, precision, now);
}

export function iso(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

export function isoReq(d: Date | string): string {
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

export function safeDecrypt(blob: Buffer | null, purpose: 'phone' | 'national_id' | 'sha_number'): string | null {
  if (!blob) return null;
  try {
    return decryptText(blob, purpose);
  } catch {
    return null;
  }
}

export const maskedPhone = (b: Buffer | null) => maskPhone(safeDecrypt(b, 'phone'));
export const maskedNationalId = (b: Buffer | null) => maskId(safeDecrypt(b, 'national_id'));
export const maskedSha = (b: Buffer | null) => maskId(safeDecrypt(b, 'sha_number'));

export const hex = (b: Buffer | null | undefined): string | null => (b ? Buffer.from(b).toString('hex') : null);

export function notFound(what = 'Not found.'): never {
  throw new HttpError(404, 'not_found', what);
}

let ctxCache: { at: number; ctx: MatchContext } | undefined;

/** Token frequencies over the patient index, for rarity weighting. Cached for a minute. */
export async function getMatchContext(sql: Db): Promise<MatchContext> {
  if (ctxCache && Date.now() - ctxCache.at < 60_000) return ctxCache.ctx;
  const rows = await sql<{ name: string }[]>`
    SELECT concat_ws(' ', given_name, middle_names, family_name) AS name FROM patients`;
  const ctx = buildTokenFreq(rows.map((r) => r.name));
  ctxCache = { at: Date.now(), ctx };
  return ctx;
}

export function invalidateMatchContext(): void {
  ctxCache = undefined;
}

export interface WardOccupant {
  patientId: string;
  given: string;
  middle: string | null;
  family: string;
  otherNames: string[];
  dob: string | null;
  sex: Sex;
  bedLabel: string;
}

/** Name alert groups among the current occupants of one ward. */
export async function wardAlerts(sql: Db, wardId: string): Promise<{ occupants: WardOccupant[]; alerts: Map<string, WireNameAlert> }> {
  const occupants = await sql<WardOccupant[]>`
    SELECT p.id AS "patientId", p.given_name AS given, p.middle_names AS middle, p.family_name AS family,
           p.other_names AS "otherNames", p.dob::text AS dob, p.sex, a.bed_label AS "bedLabel"
    FROM admissions a JOIN patients p ON p.id = a.patient_id
    WHERE a.ward_id = ${wardId} AND a.discharged_at IS NULL`;
  const ctx = await getMatchContext(sql);
  const groups = nameAlertGroups(
    occupants.map((o) => ({ id: o.patientId, name: fullName(o.given, o.middle, o.family), dob: o.dob, sex: o.sex })),
    ctx,
  );
  const byId = new Map(occupants.map((o) => [o.patientId, o]));
  const alerts = new Map<string, WireNameAlert>();
  for (const [pid, g] of groups) {
    alerts.set(pid, {
      groupId: g.groupId,
      reason: g.reason,
      others: g.others.map((oid) => {
        const o = byId.get(oid);
        return { patientId: oid, displayName: o ? displayName(o.given, o.middle, o.family) : '', bedLabel: o?.bedLabel ?? null };
      }),
    });
  }
  return { occupants, alerts };
}

/** The alert group of one patient, computed among the occupants of the ward the patient is in. */
export async function patientAlert(sql: Db, patientId: string): Promise<WireNameAlert | null> {
  const [adm] = await sql<{ ward_id: string }[]>`
    SELECT ward_id FROM admissions WHERE patient_id = ${patientId} AND discharged_at IS NULL`;
  if (!adm) return null;
  const { alerts } = await wardAlerts(sql, adm.ward_id);
  return alerts.get(patientId) ?? null;
}

export async function loadFlags(sql: Db, patientId: string): Promise<IdFlag[]> {
  const [r] = await sql<{ flags: IdFlag[] }[]>`SELECT flags FROM patient_id_profiles WHERE patient_id = ${patientId}`;
  return r?.flags ?? [];
}

export async function confirmedRecordIds(sql: Db, patientId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT source_record_id AS id FROM record_links WHERE patient_id = ${patientId} AND status = 'confirmed' ORDER BY source_record_id`;
  return rows.map((r) => r.id);
}
