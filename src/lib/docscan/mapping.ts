import type { DocType, FormKey, ScannedField } from "./extract";

export type ScanFormKey = Exclude<FormKey, "refugeeNumber" | "passportNumber" | "notificationNumber">;

export interface FormPatch {
  values: Partial<Record<ScanFormKey, string>>;
  noKenyanDocuments: boolean;
}

/** A refugee card or a foreign passport has no Kenyan identifier, so its number is the only ID the form can hold. */
export function toFormPatch(fields: ScannedField[], doc: DocType, nationality?: string): FormPatch {
  const values: FormPatch["values"] = {};
  const foreignPassport = doc === "passport" && !!nationality && nationality !== "KEN";
  for (const f of fields) {
    if (f.key === "sex" && f.value !== "female" && f.value !== "male") continue;
    // A birth notification number is not the certificate number; it is shown for checking, never compared with the certificate.
    if (f.key === "notificationNumber") continue;
    if (f.key === "refugeeNumber") values.nationalId = f.value;
    else if (f.key === "passportNumber") {
      if (foreignPassport) values.nationalId = f.value;
    } else values[f.key] = f.value;
  }
  return { values, noKenyanDocuments: doc === "refugee_card" || foreignPassport };
}
