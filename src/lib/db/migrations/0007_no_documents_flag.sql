-- Identity profile flag for patients with no Kenyan documents (refugee, alien or passport holders).
ALTER TABLE patient_id_profiles DROP CONSTRAINT IF EXISTS patient_id_profiles_flags_check;
ALTER TABLE patient_id_profiles ADD CONSTRAINT patient_id_profiles_flags_check CHECK (flags <@ ARRAY['no_fingerprint','visual_impairment',
  'unconscious_or_emergency','no_id','non_verbal','hearing_impairment','cognitive_impairment','no_documents']::text[]);
