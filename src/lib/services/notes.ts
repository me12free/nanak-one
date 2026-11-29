import type { z } from 'zod';
import type { Session } from '@/lib/auth/types';
import { can } from '@/lib/contracts';
import { db, type Db, type Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { env } from '@/lib/env';
import { sha256 } from '@/lib/crypto';
import { normalizeName } from '@/lib/matching';
import { draftNote } from '@/lib/ai/notes';
import { NOTE_TEMPLATES, emptyFields, fieldDef, noteText, type NoteStatus, type NoteType } from '@/lib/notes/templates';
import { mergeAiStates, signProblemText, signProblems, type AiFields } from '@/lib/notes/rules';
import { compareAiCues, mergeCues, ruleCues, type IdentityCue } from '@/lib/notes/cues';
import { nameTokensOf, restoreTokens, type NotePatientIdentity } from '@/lib/notes/scrub';
import type {
  AmendNoteInput,
  CreateNoteInput,
  DiscardNoteInput,
  NoteDetail,
  NoteListItem,
  NoteView,
  SaveNoteInput,
  SignNoteInput,
  StructureNoteInput,
  StructureOutcome,
} from '@/lib/notes/contracts';
import { ageOf, displayName, fullName, isoReq, iso, notFound } from './_shared';
import { ensureChartAccess } from './records';
import type { PatientCore } from './patients';

const AI_PER_USER_PER_HOUR = 30;
const NAME_CACHE_MS = 5 * 60_000;
const CUE_FLAG_CODE = 'NOTE_IDENTITY_CUE';

const actorOf = (s: Session): AuditActor => ({ userId: s.userId, role: s.role, requestId: s.requestId });

interface NoteRow {
  id: string;
  patient_id: string;
  admission_id: string | null;
  note_type: NoteType;
  status: NoteStatus;
  fields: Record<string, string>;
  ai_fields: AiFields;
  identity_cues: IdentityCue[];
  transcript: string | null;
  consent_given: boolean;
  speaker_note: string | null;
  author_id: string;
  author_role: string;
  author_name: string;
  amends_id: string | null;
  amend_reason: string | null;
  signed_by: string | null;
  signer_name: string | null;
  signed_at: Date | null;
  identity_acknowledged: boolean;
  source_record_id: string | null;
  flag_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}

const SELECT_NOTE = `
  SELECT n.id, n.patient_id, n.admission_id, n.note_type, n.status, n.fields, n.ai_fields, n.identity_cues, n.transcript, n.consent_given,
         n.speaker_note, n.author_id, n.author_role, au.display_name AS author_name, n.amends_id, n.amend_reason, n.signed_by,
         su.display_name AS signer_name, n.signed_at, n.identity_acknowledged, n.source_record_id, n.flag_id, n.version, n.created_at, n.updated_at
  FROM clinical_notes n JOIN users au ON au.id = n.author_id LEFT JOIN users su ON su.id = n.signed_by`;

function toView(r: NoteRow, s: Session): NoteView {
  return {
    id: r.id,
    patientId: r.patient_id,
    type: r.note_type,
    status: r.status,
    fields: { ...emptyFields(r.note_type), ...r.fields },
    aiFields: r.ai_fields,
    identityCues: r.identity_cues,
    transcript: r.status === 'draft' ? (r.transcript ?? '') : '',
    consentGiven: r.consent_given,
    speakerNote: r.speaker_note ?? '',
    author: { id: r.author_id, displayName: r.author_name, role: r.author_role },
    signedBy: r.signed_by ? { id: r.signed_by, displayName: r.signer_name ?? '' } : null,
    signedAt: iso(r.signed_at),
    identityAcknowledged: r.identity_acknowledged,
    amendsId: r.amends_id,
    amendReason: r.amend_reason,
    sourceRecordId: r.source_record_id,
    flagId: r.flag_id,
    createdAt: isoReq(r.created_at),
    updatedAt: isoReq(r.updated_at),
    version: r.version,
    canEdit: r.status === 'draft' && r.author_id === s.userId && can(s.role, 'note.write'),
  };
}

function headline(r: Pick<NoteRow, 'note_type' | 'fields'>): string {
  const t = NOTE_TEMPLATES[r.note_type];
  const pick = [t.anchor, ...t.fields.map((f) => f.key)].map((k) => (r.fields[k] ?? '').trim()).find(Boolean) ?? '';
  const def = fieldDef(r.note_type, t.anchor);
  const shown = def?.kind === 'select' ? (def.options?.find((o) => o.value === pick)?.label ?? pick) : pick;
  return shown.length > 140 ? `${shown.slice(0, 137)}...` : shown;
}

function toListItem(r: NoteRow, s: Session): NoteListItem {
  return {
    id: r.id,
    type: r.note_type,
    status: r.status,
    headline: headline(r),
    author: r.author_name,
    createdAt: isoReq(r.created_at),
    signedAt: iso(r.signed_at),
    amendsId: r.amends_id,
    cues: r.identity_cues.length,
    mine: r.author_id === s.userId,
  };
}

async function loadRow(sql: Db, noteId: string, lock = false): Promise<NoteRow> {
  const rows = await sql.unsafe<NoteRow[]>(`${SELECT_NOTE} WHERE n.id = $1${lock ? ' FOR UPDATE OF n' : ''}`, [noteId]);
  if (!rows[0]) notFound('Note not found.');
  return rows[0];
}

function identityOf(core: PatientCore): NotePatientIdentity {
  const p = core.patient;
  return {
    givenName: p.given_name,
    middleNames: p.middle_names,
    familyName: p.family_name,
    otherNames: p.other_names ?? [],
    sex: p.sex,
    dob: p.dob,
    dobPrecision: p.dob_precision,
    ageYears: ageOf(p.dob, p.dob_precision).ageYears,
  };
}

let nameCache: { at: number; names: Set<string> } | null = null;

/** Every name token in the patient index and staff list, so any of them in a transcript is replaced before it leaves. */
async function knownNames(sql: Db): Promise<Set<string>> {
  if (nameCache && Date.now() - nameCache.at < NAME_CACHE_MS) return nameCache.names;
  const people = await sql<{ g: string; m: string | null; f: string; o: string[] }[]>`
    SELECT given_name AS g, middle_names AS m, family_name AS f, other_names AS o FROM patients`;
  const staff = await sql<{ d: string }[]>`SELECT display_name AS d FROM users`;
  const guardians = await sql<{ g: string }[]>`SELECT guardian_name AS g FROM patient_guardians`;
  const names = new Set<string>();
  for (const p of people) for (const t of nameTokensOf(p.g, p.m, p.f, ...(p.o ?? []))) names.add(t);
  for (const u of staff) for (const t of nameTokensOf(u.d)) names.add(t);
  for (const g of guardians) for (const t of nameTokensOf(g.g)) names.add(t);
  nameCache = { at: Date.now(), names };
  return names;
}

async function historyFor(sql: Db, s: Session, r: NoteRow): Promise<NoteListItem[]> {
  const rows = await sql.unsafe<NoteRow[]>(
    `WITH RECURSIVE up AS (SELECT id, amends_id FROM clinical_notes WHERE id = $1
       UNION SELECT c.id, c.amends_id FROM clinical_notes c JOIN up ON c.id = up.amends_id),
     root AS (SELECT id FROM up WHERE amends_id IS NULL),
     down AS (SELECT id FROM root UNION SELECT c.id FROM clinical_notes c JOIN down ON c.amends_id = down.id)
     ${SELECT_NOTE} WHERE n.id IN (SELECT id FROM down) AND n.status <> 'discarded' ORDER BY n.created_at`,
    [r.id],
  );
  return rows.map((x) => toListItem(x, s));
}

async function detail(sql: Db, s: Session, r: NoteRow): Promise<NoteDetail> {
  return { note: toView(r, s), history: await historyFor(sql, s, r), aiAvailable: env().aiEnabled };
}

function assertEditable(r: NoteRow, s: Session, version?: number): void {
  if (r.status !== 'draft') throw new HttpError(409, 'invalid_state', 'This note is signed and can no longer be changed. Use Amend.');
  if (r.author_id !== s.userId) throw new HttpError(403, 'forbidden', 'Only the author can change this draft.');
  if (version !== undefined && version !== r.version) throw new HttpError(409, 'version_conflict', 'This note changed in another window. Reload to see the latest.');
}

function cleanFields(type: NoteType, input: Record<string, string>): Record<string, string> {
  const out = emptyFields(type);
  for (const [k, v] of Object.entries(input)) {
    const def = fieldDef(type, k);
    if (!def) throw new HttpError(400, 'validation_error', 'Unknown note field.', { fields: [{ path: `fields.${k}`, code: 'unknown' }] });
    if (v.length > def.max) throw new HttpError(400, 'validation_error', `${def.label} is too long.`, { fields: [{ path: `fields.${k}`, code: 'too_big' }] });
    if (def.kind === 'select' && v !== '' && !def.options?.some((o) => o.value === v))
      throw new HttpError(400, 'validation_error', `Choose a ${def.label.toLowerCase()} from the list.`, { fields: [{ path: `fields.${k}`, code: 'invalid_value' }] });
    out[k] = v;
  }
  return out;
}

export async function listNotes(s: Session, patientId: string): Promise<NoteListItem[]> {
  assertCan(s, 'note.view');
  const sql = db();
  await ensureChartAccess(sql, s, patientId, undefined);
  const rows = await sql.unsafe<NoteRow[]>(`${SELECT_NOTE} WHERE n.patient_id = $1 AND n.status <> 'discarded' ORDER BY n.created_at DESC LIMIT 200`, [patientId]);
  return rows.filter((r) => r.status !== 'draft' || r.author_id === s.userId).map((r) => toListItem(r, s));
}

export async function getNote(s: Session, noteId: string): Promise<NoteDetail> {
  assertCan(s, 'note.view');
  const sql = db();
  const r = await loadRow(sql, noteId);
  await ensureChartAccess(sql, s, r.patient_id, undefined);
  if (r.status === 'discarded' || (r.status === 'draft' && r.author_id !== s.userId)) notFound('Note not found.');
  return detail(sql, s, r);
}

export async function createNote(s: Session, patientId: string, input: z.infer<typeof CreateNoteInput>): Promise<NoteDetail> {
  assertCan(s, 'note.write');
  if (input.type === 'discharge' && !can(s.role, 'admission.discharge')) throw new HttpError(403, 'forbidden', 'Only a doctor can write a discharge note.');
  const sql = db();
  const core = await ensureChartAccess(sql, s, patientId, undefined);
  const id = await sql.begin(async (tx) => {
    const [ticket] = await tx<{ id: string }[]>`
      SELECT id FROM queue_tickets WHERE patient_id = ${patientId} AND service_day = current_date ORDER BY created_at DESC LIMIT 1`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO clinical_notes (patient_id, admission_id, encounter_ref, note_type, fields, author_id, author_role)
      VALUES (${patientId}, ${core.admission?.id ?? null}, ${ticket ? `ticket:${ticket.id}` : null}, ${input.type},
              ${tx.json(emptyFields(input.type))}, ${s.userId}, ${s.role})
      RETURNING id`;
    await writeAudit(tx, { actor: actorOf(s), action: 'note.create', entityType: 'clinical_note', entityId: row.id, patientId, details: { type: input.type } });
    return row.id;
  });
  return detail(sql, s, await loadRow(sql, id));
}

export async function saveNote(s: Session, noteId: string, input: z.infer<typeof SaveNoteInput>): Promise<NoteDetail> {
  assertCan(s, 'note.write');
  const sql = db();
  const pre = await loadRow(sql, noteId);
  await ensureChartAccess(sql, s, pre.patient_id, undefined);
  await sql.begin(async (tx) => {
    const r = await loadRow(tx, noteId, true);
    assertEditable(r, s, input.version);
    const fields = cleanFields(r.note_type, input.fields);
    const ai = mergeAiStates(r.ai_fields, input.aiStates, fields);
    await tx`
      UPDATE clinical_notes SET fields = ${tx.json(fields)}, ai_fields = ${tx.json(ai as never)}, transcript = ${input.transcript || null},
        consent_given = ${input.consentGiven}, speaker_note = ${input.speakerNote.trim() || null}, version = version + 1, updated_at = now()
      WHERE id = ${noteId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'note.save',
      entityType: 'clinical_note',
      entityId: noteId,
      patientId: r.patient_id,
      details: { version: r.version + 1, filled: Object.values(fields).filter((v) => v.trim()).length },
    });
  });
  return detail(sql, s, await loadRow(sql, noteId));
}

async function raiseCueFlag(tx: Tx, s: Session, r: NoteRow, cues: IdentityCue[]): Promise<string | null> {
  const kinds = [...new Set(cues.map((c) => c.kind))].sort();
  const touchpoint = r.note_type === 'triage' ? 'triage' : r.note_type === 'consultation' ? 'consultation' : 'ward';
  const message = `Possible wrong patient in a ${NOTE_TEMPLATES[r.note_type].short.toLowerCase()} note conversation: ${cues
    .slice(0, 3)
    .map((c) => c.reason)
    .join(' ')}`.slice(0, 500);
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO consistency_flags (patient_id, code, severity, message, evidence, evidence_hash, engine_version, touchpoint, recommended_action, details)
    VALUES (${r.patient_id}, ${CUE_FLAG_CODE}, 'high', ${message}, ${tx.json({ sourceRecordIds: [] })}, ${sha256(`${r.id}|${kinds.join(',')}`)}, 'notes-n1',
            ${touchpoint}, 'review', ${tx.json({ noteId: r.id, cueKinds: kinds })})
    ON CONFLICT (patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged') DO NOTHING
    RETURNING id`;
  if (row)
    await writeAudit(tx, { actor: actorOf(s), action: 'note.identity_cue', entityType: 'clinical_note', entityId: r.id, patientId: r.patient_id, details: { kinds: kinds.join(','), flagId: row.id } });
  return row?.id ?? null;
}

export async function structureNote(s: Session, noteId: string, input: z.infer<typeof StructureNoteInput>): Promise<StructureOutcome> {
  assertCan(s, 'note.write');
  const sql = db();
  const pre = await loadRow(sql, noteId);
  const core = await ensureChartAccess(sql, s, pre.patient_id, undefined);
  assertEditable(pre, s, input.version);
  const patient = identityOf(core);
  const e = env();

  let ai: StructureOutcome['ai'] = 'disabled';
  let aiCues: IdentityCue[] = [];
  let drafted: { key: string; value: string; quotes: string[]; confidence: 'high' | 'medium' | 'low' }[] = [];
  let model: string | null = null;
  if (e.aiEnabled && !pre.consent_given) ai = 'no_consent';
  else if (e.aiEnabled) {
    const [{ n }] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id = ${s.userId} AND action = 'note.ai_draft' AND at > now() - interval '1 hour'`;
    if (n >= AI_PER_USER_PER_HOUR) ai = 'rate_limited';
    else {
      const res = await draftNote(pre.note_type, input.transcript, { patient, knownNames: await knownNames(sql) });
      const restore = (t: string) => restoreTokens(t, res.scrubbed.tokens, displayName(core.patient.given_name, core.patient.middle_names, core.patient.family_name));
      if (res.ok) {
        ai = 'ok';
        model = res.value.model;
        drafted = res.value.fields.map((f) => ({ ...f, quotes: f.quotes.map(restore) }));
        aiCues = compareAiCues(res.value.identityCues, res.scrubbed, patient, restore);
      } else ai = res.reason;
    }
  }
  const cues = mergeCues(ruleCues(input.transcript, patient), aiCues);

  let skipped = 0;
  let applied = 0;
  await sql.begin(async (tx) => {
    const r = await loadRow(tx, noteId, true);
    assertEditable(r, s, input.version);
    const fields = { ...emptyFields(r.note_type), ...r.fields };
    const aiFields: AiFields = { ...r.ai_fields };
    for (const d of drafted) {
      const prior = aiFields[d.key];
      const humanText = (fields[d.key] ?? '').trim() !== '' && (!prior || prior.state !== 'ai_draft');
      if (humanText) {
        skipped += 1;
        continue;
      }
      fields[d.key] = d.value;
      aiFields[d.key] = { state: 'ai_draft', original: d.value, quotes: d.quotes, confidence: d.confidence };
      applied += 1;
    }
    const flagId = cues.length ? ((await raiseCueFlag(tx, s, r, cues)) ?? r.flag_id) : r.flag_id;
    await tx`
      UPDATE clinical_notes SET fields = ${tx.json(fields)}, ai_fields = ${tx.json(aiFields as never)}, identity_cues = ${tx.json(cues as never)},
        transcript = ${input.transcript}, flag_id = ${flagId}, ai_model = COALESCE(${model}, ai_model), version = version + 1, updated_at = now()
      WHERE id = ${noteId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'note.ai_draft',
      entityType: 'clinical_note',
      entityId: noteId,
      patientId: r.patient_id,
      details: { outcome: ai, drafted: applied, skipped, cues: cues.length, type: r.note_type },
    });
  });
  return { detail: await detail(sql, s, await loadRow(sql, noteId)), ai, drafted: applied, skipped };
}

const ORIGIN_FOR: Record<NoteType, 'outpatient' | 'ward'> = {
  triage: 'outpatient',
  consultation: 'outpatient',
  ward_round: 'ward',
  handover: 'ward',
  discharge: 'ward',
};

export async function signNote(s: Session, noteId: string, input: z.infer<typeof SignNoteInput>): Promise<NoteDetail> {
  assertCan(s, 'note.write');
  const sql = db();
  const pre = await loadRow(sql, noteId);
  const core = await ensureChartAccess(sql, s, pre.patient_id, undefined);
  await sql.begin(async (tx) => {
    const r = await loadRow(tx, noteId, true);
    assertEditable(r, s, input.version);
    const fields = { ...emptyFields(r.note_type), ...r.fields };
    const problems = signProblems({
      type: r.note_type,
      status: r.status,
      fields,
      aiFields: r.ai_fields,
      attest: input.attest,
      openIdentityCues: r.identity_cues.length,
      identityAcknowledged: input.identityAcknowledged,
    });
    if (problems.length)
      throw new HttpError(422, 'validation_error', signProblemText(problems[0], r.note_type), {
        problems: problems.map((p) => ({ ...p, message: signProblemText(p, r.note_type) })),
      });

    const t = NOTE_TEMPLATES[r.note_type];
    const p = core.patient;
    const name = fullName(p.given_name, p.middle_names, p.family_name);
    const norm = normalizeName(name);
    const head = headline({ note_type: r.note_type, fields });
    const title = `${t.label}${head ? `: ${head}` : ''}`.slice(0, 200);
    const origin = ORIGIN_FOR[r.note_type];
    const [sr] = await tx<{ id: string; recorded_at: Date }[]>`
      INSERT INTO source_records (origin, origin_ref, title, recorded_at, raw_name, raw_dob, parsed_dob, dob_precision, raw_sex, raw_mrn, name_search, name_phonetic)
      VALUES (${origin}, ${`NOTE-${r.id}`}, ${title}, now(), ${name}, ${p.dob}, ${p.dob}::date, ${p.dob_precision}, ${p.sex}, ${p.mrn},
              ${norm.nameSearch}, ${tx.array(norm.phonetic)})
      RETURNING id, recorded_at`;
    await tx`
      INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, decided_by, decided_at, decision_reason)
      VALUES (${sr.id}, ${r.patient_id}, 'confirmed', 100, 'strong', ${tx.json([])}, ${tx.array([] as string[])}, 'notes-n1', 'origin', ${s.userId}, now(),
              'Written and signed on this chart after an identity check')`;
    await tx`INSERT INTO notes (source_record_id, kind, text) VALUES (${sr.id}, 'clinical_note', ${noteText(r.note_type, fields)})`;
    if (r.note_type === 'triage') await tx`INSERT INTO notes (source_record_id, kind, text) VALUES (${sr.id}, 'triage', ${noteText('triage', fields)})`;
    const dx = t.diagnosisField ? (fields[t.diagnosisField] ?? '').trim() : '';
    if (dx) await tx`INSERT INTO conditions (source_record_id, category, text, clinical_status) VALUES (${sr.id}, 'diagnosis', ${dx.slice(0, 300)}, 'active')`;

    if (r.amends_id) {
      const [orig] = await tx<{ source_record_id: string | null }[]>`
        UPDATE clinical_notes SET status = 'amended', updated_at = now(), version = version + 1 WHERE id = ${r.amends_id} AND status = 'signed'
        RETURNING source_record_id`;
      if (!orig) throw new HttpError(409, 'invalid_state', 'The note this amends has already been replaced.');
      if (orig.source_record_id)
        await tx`
          UPDATE record_links SET status = 'undone', undone_by = ${s.userId}, undone_at = now(), undo_reason = 'Replaced by an amended note', version = version + 1
          WHERE source_record_id = ${orig.source_record_id} AND status = 'confirmed'`;
    }
    await tx`
      UPDATE clinical_notes SET status = 'signed', signed_by = ${s.userId}, signed_at = now(), source_record_id = ${sr.id}, transcript = NULL,
        identity_acknowledged = ${input.identityAcknowledged && r.identity_cues.length > 0}, version = version + 1, updated_at = now()
      WHERE id = ${noteId}`;
    const aiStates = Object.values(r.ai_fields);
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'note.sign',
      entityType: 'clinical_note',
      entityId: noteId,
      patientId: r.patient_id,
      details: {
        type: r.note_type,
        sourceRecordId: sr.id,
        amends: r.amends_id,
        aiAccepted: aiStates.filter((a) => a.state === 'accepted').length,
        aiEdited: aiStates.filter((a) => a.state === 'edited').length,
        aiRemoved: aiStates.filter((a) => a.state === 'removed').length,
        identityCues: r.identity_cues.length,
      },
    });
  });
  return detail(sql, s, await loadRow(sql, noteId));
}

export async function amendNote(s: Session, noteId: string, input: z.infer<typeof AmendNoteInput>): Promise<NoteDetail> {
  assertCan(s, 'note.write');
  const sql = db();
  const pre = await loadRow(sql, noteId);
  await ensureChartAccess(sql, s, pre.patient_id, undefined);
  if (pre.note_type === 'discharge' && !can(s.role, 'admission.discharge')) throw new HttpError(403, 'forbidden', 'Only a doctor can amend a discharge note.');
  const id = await sql.begin(async (tx) => {
    const r = await loadRow(tx, noteId, true);
    if (r.status !== 'signed') throw new HttpError(409, 'invalid_state', 'Only the current signed version can be amended.');
    const [open] = await tx<{ id: string }[]>`SELECT id FROM clinical_notes WHERE amends_id = ${noteId} AND status = 'draft'`;
    if (open) throw new HttpError(409, 'conflict', 'An amendment of this note is already in progress.');
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO clinical_notes (patient_id, admission_id, encounter_ref, note_type, fields, author_id, author_role, amends_id, amend_reason, consent_given)
      SELECT patient_id, admission_id, encounter_ref, note_type, fields, ${s.userId}, ${s.role}, id, ${input.reason}, false FROM clinical_notes WHERE id = ${noteId}
      RETURNING id`;
    await writeAudit(tx, { actor: actorOf(s), action: 'note.amend', entityType: 'clinical_note', entityId: row.id, patientId: r.patient_id, details: { amends: noteId, type: r.note_type } });
    return row.id;
  });
  return detail(sql, s, await loadRow(sql, id));
}

export async function discardNote(s: Session, noteId: string, input: z.infer<typeof DiscardNoteInput>): Promise<{ patientId: string }> {
  assertCan(s, 'note.write');
  const sql = db();
  const pre = await loadRow(sql, noteId);
  await ensureChartAccess(sql, s, pre.patient_id, undefined);
  await sql.begin(async (tx) => {
    const r = await loadRow(tx, noteId, true);
    assertEditable(r, s, input.version);
    await tx`UPDATE clinical_notes SET status = 'discarded', transcript = NULL, version = version + 1, updated_at = now() WHERE id = ${noteId}`;
    await writeAudit(tx, { actor: actorOf(s), action: 'note.discard', entityType: 'clinical_note', entityId: noteId, patientId: r.patient_id, details: { type: r.note_type } });
  });
  return { patientId: pre.patient_id };
}
