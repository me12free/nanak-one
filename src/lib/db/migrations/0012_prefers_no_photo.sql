-- Identity need: the patient prefers no photo (religious or cultural reasons, privacy, or simply declines).
ALTER TABLE patient_id_profiles DROP CONSTRAINT IF EXISTS patient_id_profiles_flags_check;
ALTER TABLE patient_id_profiles ADD CONSTRAINT patient_id_profiles_flags_check CHECK (flags <@ ARRAY['no_fingerprint','visual_impairment',
  'unconscious_or_emergency','no_id','non_verbal','hearing_impairment','cognitive_impairment','no_documents','prefers_no_photo']::text[]);
ALTER TABLE patient_id_profiles ADD COLUMN IF NOT EXISTS no_photo_reason text;
ALTER TABLE patient_id_profiles DROP CONSTRAINT IF EXISTS patient_id_profiles_no_photo_reason_check;
ALTER TABLE patient_id_profiles ADD CONSTRAINT patient_id_profiles_no_photo_reason_check
  CHECK (no_photo_reason IS NULL OR no_photo_reason IN ('religious_or_cultural','privacy','other'));
