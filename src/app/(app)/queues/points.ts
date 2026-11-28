export const SERVICE_POINTS = [
  { code: "OPD-GENERAL", name: "General outpatients" },
  { code: "OPD-MCH", name: "Mother and child clinic" },
  { code: "OPD-1", name: "Outpatient clinic 1" },
  { code: "TRIAGE", name: "Triage" },
  { code: "LAB", name: "Lab" },
  { code: "PHARMACY", name: "Pharmacy" },
] as const;

export function servicePointName(code: string): string {
  return SERVICE_POINTS.find((p) => p.code === code)?.name ?? code;
}
