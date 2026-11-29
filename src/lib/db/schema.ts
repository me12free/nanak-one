import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const roleT = pgEnum('role_t', ['nurse', 'doctor', 'records_clerk', 'lab', 'admin', 'auditor', 'pharmacist']);
export const sexT = pgEnum('sex_t', ['female', 'male', 'other', 'unknown']);
export const dobPrecT = pgEnum('dob_prec_t', ['day', 'month', 'year', 'unknown']);
export const originT = pgEnum('origin_t', ['registration', 'ward', 'lab', 'pharmacy', 'radiology', 'outpatient', 'order_entry']);
export const linkStatusT = pgEnum('link_status_t', ['candidate', 'confirmed', 'rejected', 'undone']);
export const bandT = pgEnum('band_t', ['strong', 'possible']);
export const verifContextT = pgEnum('verif_context_t', ['chart_open', 'med_admin', 'lab_sample', 'imaging', 'registration', 'queue_call', 'transfusion', 'discharge', 'bed_move']);
export const verifResultT = pgEnum('verif_result_t', ['verified', 'failed', 'overridden']);
export const orderKindT = pgEnum('order_kind_t', ['medication', 'lab', 'imaging']);
export const watchdogVerdictT = pgEnum('watchdog_verdict_t', ['pass', 'warn', 'block', 'hard_stop']);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: text('username').notNull().unique(),
    displayName: text('display_name').notNull(),
    role: roleT('role').notNull(),
    passwordHash: text('password_hash').notNull(),
    active: boolean('active').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ts('locked_until'),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [check('users_username_lower', sql`${t.username} = lower(${t.username})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: bytea('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    ip: text('ip'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    username: text('username').notNull(),
    ip: text('ip').notNull(),
    success: boolean('success').notNull(),
    at: ts('at').notNull().defaultNow(),
  },
  (t) => [
    index('login_attempts_user_ip_idx').on(t.username, t.ip, t.at.desc()),
    index('login_attempts_ip_idx').on(t.ip, t.at.desc()),
  ],
);

export const patients = pgTable(
  'patients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    mrn: text('mrn').notNull().unique(),
    givenName: text('given_name').notNull(),
    middleNames: text('middle_names'),
    familyName: text('family_name').notNull(),
    otherNames: text('other_names').array().notNull().default(sql`'{}'`),
    nameSearch: text('name_search').notNull(),
    namePhonetic: text('name_phonetic').array().notNull(),
    dob: date('dob', { mode: 'string' }),
    dobPrecision: dobPrecT('dob_precision').notNull(),
    sex: sexT('sex').notNull(),
    phoneEnc: bytea('phone_enc'),
    phoneBidx: bytea('phone_bidx'),
    nationalIdEnc: bytea('national_id_enc'),
    nationalIdBidx: bytea('national_id_bidx'),
    shaNumberEnc: bytea('sha_number_enc'),
    shaBidx: bytea('sha_bidx'),
    birthCertEnc: bytea('birth_cert_enc'),
    birthCertBidx: bytea('birth_cert_bidx'),
    isTemporary: boolean('is_temporary').notNull().default(false),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('patients_name_trgm').using('gin', t.nameSearch.op('gin_trgm_ops')),
    index('patients_phon').using('gin', t.namePhonetic),
    index('patients_dob_idx').on(t.dob),
    index('patients_phone_bidx_idx').on(t.phoneBidx),
    index('patients_national_id_bidx_idx').on(t.nationalIdBidx).where(sql`${t.nationalIdBidx} IS NOT NULL`),
    index('patients_sha_bidx_idx').on(t.shaBidx).where(sql`${t.shaBidx} IS NOT NULL`),
  ],
);

export const importBatches = pgTable('import_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  adapter: text('adapter').notNull(),
  received: integer('received').notNull(),
  inserted: integer('inserted').notNull(),
  duplicates: integer('duplicates').notNull(),
  rejected: integer('rejected').notNull(),
  startedBy: uuid('started_by').references(() => users.id),
  startedAt: ts('started_at').notNull().defaultNow(),
  finishedAt: ts('finished_at'),
});

export const sourceRecords = pgTable(
  'source_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    origin: originT('origin').notNull(),
    originRef: text('origin_ref').notNull(),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id),
    title: text('title').notNull(),
    recordedAt: ts('recorded_at').notNull(),
    receivedAt: ts('received_at').notNull().defaultNow(),
    rawName: text('raw_name').notNull(),
    rawDob: text('raw_dob'),
    parsedDob: date('parsed_dob', { mode: 'string' }),
    dobPrecision: dobPrecT('dob_precision').notNull().default('unknown'),
    rawSex: sexT('raw_sex').notNull().default('unknown'),
    rawMrn: text('raw_mrn'),
    phoneEnc: bytea('phone_enc'),
    phoneBidx: bytea('phone_bidx'),
    nationalIdEnc: bytea('national_id_enc'),
    nationalIdBidx: bytea('national_id_bidx'),
    shaNumberEnc: bytea('sha_number_enc'),
    shaBidx: bytea('sha_bidx'),
    nameSearch: text('name_search').notNull(),
    namePhonetic: text('name_phonetic').array().notNull(),
  },
  (t) => [
    unique('source_records_origin_origin_ref_key').on(t.origin, t.originRef),
    index('source_records_name_trgm').using('gin', t.nameSearch.op('gin_trgm_ops')),
    index('source_records_phon').using('gin', t.namePhonetic),
  ],
);

export const recordLinks = pgTable(
  'record_links',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    status: linkStatusT('status').notNull().default('candidate'),
    score: smallint('score').notNull(),
    band: bandT('band').notNull(),
    features: jsonb('features').notNull(),
    conflicts: text('conflicts').array().notNull().default(sql`'{}'`),
    engineVersion: text('engine_version').notNull(),
    method: text('method').notNull(),
    suggestedBy: uuid('suggested_by').references(() => users.id),
    suggestedAt: ts('suggested_at').notNull().defaultNow(),
    decidedBy: uuid('decided_by').references(() => users.id),
    decidedAt: ts('decided_at'),
    decisionReason: text('decision_reason'),
    undoneBy: uuid('undone_by').references(() => users.id),
    undoneAt: ts('undone_at'),
    undoReason: text('undo_reason'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    check('record_links_score_check', sql`${t.score} BETWEEN 0 AND 100`),
    check('record_links_method_check', sql`${t.method} IN ('engine','manual','origin')`),
    check(
      'record_links_decided_check',
      sql`${t.status} = 'candidate' OR ${t.method} = 'origin' OR (${t.decidedBy} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)`,
    ),
    check('record_links_decided_at_check', sql`${t.status} = 'candidate' OR ${t.decidedAt} IS NOT NULL`),
    check('record_links_rejected_check', sql`${t.status} <> 'rejected' OR ${t.decisionReason} IS NOT NULL`),
    check('record_links_undone_check', sql`${t.status} <> 'undone' OR (${t.undoneBy} IS NOT NULL AND ${t.undoReason} IS NOT NULL)`),
    uniqueIndex('one_confirmed_per_record').on(t.sourceRecordId).where(sql`${t.status} = 'confirmed'`),
    uniqueIndex('one_open_per_pair').on(t.sourceRecordId, t.patientId).where(sql`${t.status} IN ('candidate','confirmed')`),
    index('record_links_patient_status_idx').on(t.patientId, t.status),
    index('record_links_queue_idx').on(t.status, t.band, t.suggestedAt),
  ],
);

export const wards = pgTable('wards', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
});

export const admissions = pgTable(
  'admissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    wardId: uuid('ward_id')
      .notNull()
      .references(() => wards.id),
    bedLabel: text('bed_label').notNull(),
    admittedAt: ts('admitted_at').notNull(),
    dischargedAt: ts('discharged_at'),
    attending: text('attending'),
    primaryDiagnosis: text('primary_diagnosis'),
    sourceRecordId: uuid('source_record_id').references(() => sourceRecords.id),
  },
  (t) => [
    uniqueIndex('one_bed_occupant').on(t.wardId, t.bedLabel).where(sql`${t.dischargedAt} IS NULL`),
    uniqueIndex('one_open_admission').on(t.patientId).where(sql`${t.dischargedAt} IS NULL`),
  ],
);

export const observations = pgTable(
  'observations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id),
    code: text('code').notNull(),
    rawName: text('raw_name').notNull(),
    valueNum: numeric('value_num', { mode: 'number' }),
    valueText: text('value_text'),
    unit: text('unit'),
    refLow: numeric('ref_low', { mode: 'number' }),
    refHigh: numeric('ref_high', { mode: 'number' }),
    flag: text('flag'),
    effectiveAt: ts('effective_at').notNull(),
  },
  (t) => [
    check('observations_flag_check', sql`${t.flag} IN ('L','H','N','A','POS','NEG')`),
    index('observations_sr_idx').on(t.sourceRecordId),
  ],
);

export const conditions = pgTable(
  'conditions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id),
    category: text('category').notNull(),
    code: text('code'),
    text: text('text').notNull(),
    clinicalStatus: text('clinical_status').notNull().default('active'),
    onset: date('onset', { mode: 'string' }),
  },
  (t) => [
    check('conditions_category_check', sql`${t.category} IN ('problem','diagnosis','allergy')`),
    index('conditions_sr_idx').on(t.sourceRecordId),
  ],
);

export const medications = pgTable(
  'medications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id),
    drug: text('drug').notNull(),
    drugCode: text('drug_code'),
    dose: text('dose'),
    route: text('route'),
    frequency: text('frequency'),
    status: text('status').notNull().default('active'),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
  },
  (t) => [index('medications_sr_idx').on(t.sourceRecordId)],
);

export const notes = pgTable(
  'notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .references(() => sourceRecords.id),
    kind: text('kind').notNull(),
    text: text('text').notNull(),
  },
  (t) => [index('notes_sr_idx').on(t.sourceRecordId)],
);

export const summaries = pgTable(
  'summaries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    inputHash: bytea('input_hash').notNull(),
    model: text('model').notNull(),
    content: jsonb('content').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [unique('summaries_patient_id_input_hash_key').on(t.patientId, t.inputHash)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'bigint' }).primaryKey(),
    at: ts('at').notNull().defaultNow(),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    actorRole: roleT('actor_role'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    patientId: uuid('patient_id'),
    details: jsonb('details').notNull().default(sql`'{}'`),
    requestId: text('request_id'),
    prevHash: bytea('prev_hash'),
    hash: bytea('hash').notNull(),
  },
  (t) => [
    index('audit_patient_idx').on(t.patientId, t.at.desc()),
    index('audit_actor_idx').on(t.actorUserId, t.at.desc()),
    index('audit_action_idx').on(t.action, t.at.desc()),
  ],
);

export const patientIdProfiles = pgTable(
  'patient_id_profiles',
  {
    patientId: uuid('patient_id')
      .primaryKey()
      .references(() => patients.id),
    flags: text('flags').array().notNull().default(sql`'{}'`),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'patient_id_profiles_flags_check',
      sql`${t.flags} <@ ARRAY['no_fingerprint','visual_impairment','unconscious_or_emergency','no_id','non_verbal','hearing_impairment','cognitive_impairment']::text[]`,
    ),
  ],
);

export const patientGuardians = pgTable(
  'patient_guardians',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    guardianPatientId: uuid('guardian_patient_id').references(() => patients.id),
    guardianName: text('guardian_name').notNull(),
    relation: text('relation').notNull(),
    phoneEnc: bytea('phone_enc'),
    phoneBidx: bytea('phone_bidx'),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'patient_guardians_relation_check',
      sql`${t.relation} IN ('mother','father','guardian','spouse','child','sibling','other')`,
    ),
    check('patient_guardians_self_check', sql`${t.guardianPatientId} IS NULL OR ${t.guardianPatientId} <> ${t.patientId}`),
    index('patient_guardians_patient_idx').on(t.patientId),
    index('patient_guardians_guardian_idx').on(t.guardianPatientId),
  ],
);

export const patientPhotos = pgTable(
  'patient_photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    imageEnc: bytea('image_enc').notNull(),
    mime: text('mime').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: bytea('sha256').notNull(),
    synthetic: boolean('synthetic').notNull().default(false),
    consentRecorded: boolean('consent_recorded').notNull(),
    capturedBy: uuid('captured_by').references(() => users.id),
    capturedAt: ts('captured_at').notNull().defaultNow(),
    retiredAt: ts('retired_at'),
  },
  (t) => [
    check('patient_photos_mime_check', sql`${t.mime} IN ('image/jpeg','image/png','image/webp')`),
    check('patient_photos_size_check', sql`${t.byteSize} <= 307200`),
    uniqueIndex('one_current_photo').on(t.patientId).where(sql`${t.retiredAt} IS NULL`),
  ],
);

export const wristbands = pgTable(
  'wristbands',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    token: text('token').notNull().unique(),
    issuedBy: uuid('issued_by')
      .notNull()
      .references(() => users.id),
    issuedAt: ts('issued_at').notNull().defaultNow(),
    revokedAt: ts('revoked_at'),
    revokeReason: text('revoke_reason'),
  },
  (t) => [uniqueIndex('one_active_wristband').on(t.patientId).where(sql`${t.revokedAt} IS NULL`)],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceRecordId: uuid('source_record_id')
      .notNull()
      .unique()
      .references(() => sourceRecords.id),
    patientId: uuid('patient_id').references(() => patients.id),
    kind: orderKindT('kind').notNull(),
    code: text('code').notNull(),
    display: text('display').notNull(),
    dose: text('dose'),
    route: text('route'),
    frequency: text('frequency'),
    indicationText: text('indication_text'),
    orderedByName: text('ordered_by_name'),
    orderedAt: ts('ordered_at').notNull(),
    dueAt: ts('due_at'),
    status: text('status').notNull().default('active'),
  },
  (t) => [
    check('orders_status_check', sql`${t.status} IN ('active','completed','cancelled')`),
    unique('orders_id_patient_id_key').on(t.id, t.patientId),
    index('orders_patient_idx').on(t.patientId, t.status, t.dueAt),
  ],
);

export const verificationEvents = pgTable(
  'verification_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patients.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    context: verifContextT('context').notNull(),
    orderId: uuid('order_id'),
    entry: text('entry').notNull(),
    plan: jsonb('plan').notNull(),
    steps: jsonb('steps').notNull(),
    passes: smallint('passes').notNull(),
    requiredPasses: smallint('required_passes').notNull(),
    result: verifResultT('result').notNull(),
    overrideReason: text('override_reason'),
    secondUserId: uuid('second_user_id').references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    validUntil: ts('valid_until').notNull(),
  },
  (t) => [
    check('verification_events_entry_check', sql`${t.entry} IN ('wristband_scan','ward_board','search','order_list')`),
    check('verification_events_override_check', sql`${t.result} <> 'overridden' OR length(${t.overrideReason}) >= 10`),
    check('verification_events_passes_check', sql`${t.result} <> 'verified' OR ${t.passes} >= ${t.requiredPasses}`),
    check('verification_events_second_user_check', sql`${t.secondUserId} IS NULL OR ${t.secondUserId} <> ${t.userId}`),
    unique('verification_events_id_patient_id_key').on(t.id, t.patientId),
    foreignKey({ name: 'verification_events_order_fk', columns: [t.orderId], foreignColumns: [orders.id] }),
    index('verification_events_lookup_idx').on(t.patientId, t.userId, t.createdAt.desc()),
    index('verification_events_overrides_idx').on(t.createdAt).where(sql`${t.result} = 'overridden'`),
  ],
);

export const watchdogRuns = pgTable(
  'watchdog_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id),
    presentPatientId: uuid('present_patient_id')
      .notNull()
      .references(() => patients.id),
    verificationEventId: uuid('verification_event_id').notNull(),
    verdict: watchdogVerdictT('verdict').notNull(),
    kbVersion: text('kb_version').notNull(),
    engineVersion: text('engine_version').notNull(),
    contextHash: bytea('context_hash').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: ts('created_at').notNull().defaultNow(),
    acknowledgedBy: uuid('acknowledged_by').references(() => users.id),
    acknowledgedAt: ts('acknowledged_at'),
    overriddenBy: uuid('overridden_by').references(() => users.id),
    overrideReason: text('override_reason'),
    overriddenAt: ts('overridden_at'),
  },
  (t) => [
    foreignKey({
      name: 'watchdog_runs_verification_fk',
      columns: [t.verificationEventId, t.presentPatientId],
      foreignColumns: [verificationEvents.id, verificationEvents.patientId],
    }),
    check('watchdog_runs_hard_stop_check', sql`${t.verdict} <> 'hard_stop' OR ${t.overriddenBy} IS NULL`),
    check('watchdog_runs_override_check', sql`${t.overriddenBy} IS NULL OR length(${t.overrideReason}) >= 10`),
    unique('watchdog_runs_id_present_patient_id_key').on(t.id, t.presentPatientId),
    index('watchdog_runs_order_idx').on(t.orderId, t.createdAt.desc()),
    index('watchdog_runs_overridden_idx').on(t.overriddenAt).where(sql`${t.overriddenAt} IS NOT NULL`),
  ],
);

export const watchdogFlags = pgTable(
  'watchdog_flags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => watchdogRuns.id),
    ruleCode: text('rule_code').notNull(),
    severity: watchdogVerdictT('severity').notNull(),
    message: text('message').notNull(),
    evidence: jsonb('evidence').notNull(),
    aiExplanation: jsonb('ai_explanation'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('watchdog_flags_severity_check', sql`${t.severity} <> 'pass'`),
    index('watchdog_flags_run_idx').on(t.runId),
  ],
);

export const orderActions = pgTable(
  'order_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id').notNull(),
    patientId: uuid('patient_id').notNull(),
    verificationEventId: uuid('verification_event_id').notNull(),
    watchdogRunId: uuid('watchdog_run_id').notNull(),
    action: text('action').notNull(),
    notes: text('notes'),
    performedBy: uuid('performed_by')
      .notNull()
      .references(() => users.id),
    performedAt: ts('performed_at').notNull().defaultNow(),
  },
  (t) => [
    check(
      'order_actions_action_check',
      sql`${t.action} IN ('med_given','med_withheld','sample_collected','imaging_done','not_done')`,
    ),
    foreignKey({ name: 'order_actions_order_fk', columns: [t.orderId, t.patientId], foreignColumns: [orders.id, orders.patientId] }),
    foreignKey({
      name: 'order_actions_verification_fk',
      columns: [t.verificationEventId, t.patientId],
      foreignColumns: [verificationEvents.id, verificationEvents.patientId],
    }),
    foreignKey({
      name: 'order_actions_run_fk',
      columns: [t.watchdogRunId, t.patientId],
      foreignColumns: [watchdogRuns.id, watchdogRuns.presentPatientId],
    }),
    index('order_actions_order_idx').on(t.orderId),
  ],
);
