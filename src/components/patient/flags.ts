export const FLAG_LABEL: Record<string, string> = {
  no_fingerprint: "No fingerprint",
  visual_impairment: "Low vision",
  unconscious_or_emergency: "Unconscious or emergency",
  no_id: "No ID document",
  non_verbal: "Non-verbal",
  hearing_impairment: "Hearing impairment",
  cognitive_impairment: "Cognitive impairment",
  no_documents: "No Kenyan documents",
  prefers_no_photo: "Prefers no photo",
};

export const METHOD_LABEL: Record<string, string> = {
  patient_states_name_dob: "Patient states name and date of birth",
  id_document: "ID document number",
  phone_stated: "Phone number on file",
  phone_code: "SMS code to the phone on file",
  mother_mrn: "Mother's wristband MRN",
  guardian_confirms: "Guardian confirms",
  photo_compare: "Compare photo on file",
  second_staff_attest: "Second staff member confirms",
  biometric: "Face check",
};

export const METHOD_SHORT: Record<string, string> = {
  patient_states_name_dob: "Name and date of birth",
  id_document: "ID document",
  phone_stated: "Phone number",
  phone_code: "SMS code",
  mother_mrn: "Mother's MRN",
  guardian_confirms: "Guardian",
  photo_compare: "Photo",
  second_staff_attest: "Second staff",
  biometric: "Face check",
};

export const AGE_BAND_LABEL: Record<string, string> = {
  neonate_lt_3m: "Newborn",
  child: "Child",
  adult: "Adult",
  elderly: "Older adult",
};

export const CONTEXT_LABEL: Record<string, string> = {
  chart_open: "Open chart",
  med_admin: "Give medication",
  lab_sample: "Collect sample",
  imaging: "Imaging",
  registration: "Registration",
  queue_call: "Arrival at the desk",
  transfusion: "Blood transfusion",
  discharge: "Discharge",
  bed_move: "Bed move",
};
