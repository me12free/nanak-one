import { z } from 'zod';

export const ROLES = ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist', 'admin', 'auditor'] as const;
export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

export const Sex = z.enum(['female', 'male', 'other', 'unknown']);
export type Sex = z.infer<typeof Sex>;

export const DobPrecision = z.enum(['day', 'month', 'year', 'unknown']);
export type DobPrecision = z.infer<typeof DobPrecision>;

export const Origin = z.enum(['registration', 'ward', 'lab', 'pharmacy', 'radiology', 'outpatient', 'order_entry']);
export type Origin = z.infer<typeof Origin>;

export const LinkStatus = z.enum(['candidate', 'confirmed', 'rejected', 'undone']);
export type LinkStatus = z.infer<typeof LinkStatus>;

export const Band = z.enum(['strong', 'possible']);
export type Band = z.infer<typeof Band>;

export const LinkMethod = z.enum(['engine', 'manual', 'origin']);
export type LinkMethod = z.infer<typeof LinkMethod>;

export const VerifContext = z.enum(['chart_open', 'med_admin', 'lab_sample', 'imaging', 'registration', 'queue_call', 'transfusion', 'discharge', 'bed_move']);
export type VerifContext = z.infer<typeof VerifContext>;

export const VerifResult = z.enum(['verified', 'failed', 'overridden']);
export type VerifResult = z.infer<typeof VerifResult>;

export const VerifEntry = z.enum(['wristband_scan', 'ward_board', 'search', 'order_list', 'queue']);
export type VerifEntry = z.infer<typeof VerifEntry>;

export const OrderKind = z.enum(['medication', 'lab', 'imaging']);
export type OrderKind = z.infer<typeof OrderKind>;

export const OrderStatus = z.enum(['active', 'completed', 'cancelled']);
export type OrderStatus = z.infer<typeof OrderStatus>;

export const WatchdogVerdict = z.enum(['pass', 'warn', 'block', 'hard_stop']);
export type WatchdogVerdict = z.infer<typeof WatchdogVerdict>;

export const FlagSeverity = z.enum(['warn', 'block', 'hard_stop']);
export type FlagSeverity = z.infer<typeof FlagSeverity>;

export const RuleCode = z.enum([
  'IDENTITY_UNRESOLVED',
  'PATIENT_MISMATCH',
  'ALLERGY',
  'SEX',
  'AGE',
  'DUPLICATE',
  'NO_INDICATION',
  'BETTER_FIT_OTHER',
]);
export type RuleCode = z.infer<typeof RuleCode>;

export const OrderActionKind = z.enum(['med_given', 'med_withheld', 'sample_collected', 'imaging_done', 'not_done']);
export type OrderActionKind = z.infer<typeof OrderActionKind>;

export const IdFlag = z.enum([
  'no_fingerprint',
  'visual_impairment',
  'unconscious_or_emergency',
  'no_id',
  'non_verbal',
  'hearing_impairment',
  'cognitive_impairment',
  'no_documents',
  'prefers_no_photo',
]);
export type IdFlag = z.infer<typeof IdFlag>;

export const NoPhotoReason = z.enum(['religious_or_cultural', 'privacy', 'other']);
export type NoPhotoReason = z.infer<typeof NoPhotoReason>;

export const IdMethod = z.enum([
  'patient_states_name_dob',
  'id_document',
  'phone_stated',
  'phone_code',
  'mother_mrn',
  'guardian_confirms',
  'photo_compare',
  'second_staff_attest',
  'biometric',
]);
export type IdMethod = z.infer<typeof IdMethod>;

export const AgeBand = z.enum(['neonate_lt_3m', 'child', 'adult', 'elderly']);
export type AgeBand = z.infer<typeof AgeBand>;

export const StepOutcome = z.enum(['pass', 'fail', 'unavailable', 'skipped']);
export type StepOutcome = z.infer<typeof StepOutcome>;

export const GuardianRelation = z.enum(['mother', 'father', 'guardian', 'spouse', 'child', 'sibling', 'other']);
export type GuardianRelation = z.infer<typeof GuardianRelation>;

export const ObsFlag = z.enum(['L', 'H', 'N', 'A', 'POS', 'NEG']);
export type ObsFlag = z.infer<typeof ObsFlag>;

export const ConditionCategory = z.enum(['problem', 'diagnosis', 'allergy']);
export type ConditionCategory = z.infer<typeof ConditionCategory>;

export const NameAlertReason = z.enum(['same_name', 'sounds_alike']);
export type NameAlertReason = z.infer<typeof NameAlertReason>;

export const PhotoMime = z.enum(['image/jpeg', 'image/png', 'image/webp']);
export type PhotoMime = z.infer<typeof PhotoMime>;

export const AdapterId = z.enum(['json', 'csv']);
export type AdapterId = z.infer<typeof AdapterId>;

export const AiFallbackReason = z.enum(['disabled', 'timeout', 'refused', 'validation_failed', 'error', 'rate_limited']);
export type AiFallbackReason = z.infer<typeof AiFallbackReason>;

export const ACTIONS = [
  'ward.view',
  'patient.search',
  'identity.verify',
  'identity.override',
  'identity.profile.edit',
  'photo.view',
  'photo.capture',
  'wristband.issue',
  'summary.view',
  'identifiers.reveal',
  'link.suggest',
  'link.decide',
  'link.undo',
  'order.view',
  'order.act.medication',
  'order.act.lab',
  'order.act.imaging',
  'watchdog.override',
  'watchdog.review',
  'summary.generate_ai',
  'ai.explain',
  'import.run',
  'audit.view',
  'users.manage',
  'duplicate.decide',
  'flag.view',
  'flag.resolve',
  'queue.call',
  'case_review.run',
  'impact.view',
  'admission.transfer',
  'admission.discharge',
  'monitoring.view',
  'note.view',
  'note.write',
  'visit.view',
] as const;
export const Action = z.enum(ACTIONS);
export type Action = z.infer<typeof Action>;

export const AUDIT_ACTIONS = [
  'auth.login',
  'auth.demo_login',
  'auth.login_failed',
  'auth.lockout',
  'auth.logout',
  'access.denied',
  'access.break_glass',
  'patient.view',
  'identity.verify',
  'identity.verify_failed',
  'identity.override',
  'identity.face',
  'identity.face_suspected_replay',
  'identity.id_face',
  'identity.phone_code_sent',
  'identity.phone_code_verified',
  'identity.phone_code_failed',
  'face.enrol',
  'face.remove',
  'identity.profile_update',
  'photo.view',
  'photo.capture',
  'wristband.issue',
  'wristband.scan',
  'wristband.scan_revoked',
  'visit_pass.send',
  'visit_pass.scan',
  'identifiers.reveal',
  'summary.view',
  'summary.ai_generate',
  'link.suggest',
  'link.confirm',
  'identity.confirm_card_view',
  'identity.patient_confirmed',
  'identity.patient_denied',
  'link.confirm_refused',
  'link.reject',
  'link.undo',
  'matching.run',
  'order.check',
  'order.action',
  'watchdog.ack',
  'watchdog.override',
  'watchdog.ai_explain',
  'import.run',
  'user.create',
  'user.update',
  'duplicate.scan',
  'duplicate.same_person',
  'duplicate.different_people',
  'duplicate.undo',
  'consistency.run',
  'flag.acknowledge',
  'flag.resolve',
  'flag.false_alarm',
  'flag.reopen',
  'queue.ticket_create',
  'queue.call',
  'queue.served',
  'queue.no_show',
  'case_review.run',
  'impact.view',
  'link.reassign',
  'registration.check',
  'hmis.event',
  'admission.transfer',
  'admission.discharge',
  'appointment.book',
  'appointment.arrived',
  'ai.handover',
  'ai.discharge_summary',
  'ai.verification_review',
  'monitoring.view',
  'monitoring.export',
  'monitoring.insights',
  'note.create',
  'note.save',
  'note.ai_draft',
  'note.identity_cue',
  'note.sign',
  'note.amend',
  'note.discard',
  'visit.start',
  'visit.advance',
  'visit.transfer',
  'visit.complete',
  'visit.left',
  'visit.cancel',
  'visit.priority',
  'queue.recall',
  'queue.not_here',
  'queue.missed',
  'queue.return',
  'queue.arrived',
  'queue.identity_failed',
  'queue.skip',
  'queue.pause',
  'queue.resume',
  'queue.settings',
  'queue.display_mode',
] as const;
export const AuditAction = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof AuditAction>;

export const ErrorCode = z.enum([
  'validation_error',
  'unauthenticated',
  'forbidden',
  'not_found',
  'identity_check_required',
  'already_confirmed',
  'version_conflict',
  'invalid_state',
  'run_stale',
  'hard_stop',
  'override_reason_required',
  'ack_required',
  'verification_failed',
  'verification_mismatch',
  'identity_unresolved',
  'rate_limited',
  'locked',
  'revoked',
  'bad_origin',
  'unsupported_media_type',
  'payload_too_large',
  'conflict',
  'delivery_failed',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;
