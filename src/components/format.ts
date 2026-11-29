const TZ = "Africa/Nairobi";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
const shortDateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: TZ });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
const dateTimeFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TZ,
});

function toDate(v: string | Date | null | undefined): Date | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtDate(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? dateFmt.format(d) : "Not recorded";
}
export function fmtShortDate(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? shortDateFmt.format(d) : "";
}
export function fmtTime(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? timeFmt.format(d) : "";
}
export function fmtDateTime(v: string | Date | null | undefined): string {
  const d = toDate(v);
  return d ? dateTimeFmt.format(d) : "";
}

export function fmtDob(dob: string | null | undefined, precision: "day" | "month" | "year" | "unknown"): string {
  if (!dob || precision === "unknown") return "Not known";
  const d = toDate(dob);
  if (!d) return "Not known";
  if (precision === "year") return `${d.getUTCFullYear()} (year only)`;
  if (precision === "month")
    return new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(d);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}

const SEX_SHORT: Record<string, string> = { female: "F", male: "M", other: "X", unknown: "?" };
const SEX_LONG: Record<string, string> = { female: "female", male: "male", other: "other", unknown: "sex not recorded" };

export function sexShort(sex: string): string {
  return SEX_SHORT[sex] ?? "?";
}
export function sexLong(sex: string): string {
  return SEX_LONG[sex] ?? "sex not recorded";
}

export function ageLabel(ageYears: number | null | undefined, ageBand?: string | null, ageDays?: number | null): string {
  if (ageBand === "neonate_lt_3m" && typeof ageDays === "number") return `${ageDays} d`;
  if (ageYears === null || ageYears === undefined) return "Age ?";
  if (ageYears === 0) return ageBand === "neonate_lt_3m" ? "Newborn" : "<1 y";
  return `${ageYears} y`;
}

export function mrnTail(tail: string | null | undefined): string {
  return tail ? `..${tail}` : "..----";
}

export function formatPatientName(familyName: string, givenNames: string): string {
  return `${familyName.toUpperCase()}, ${givenNames}`;
}

export function fmtRelative(v: string | Date | null | undefined, now = new Date()): string {
  const d = toDate(v);
  if (!d) return "";
  const mins = Math.round((d.getTime() - now.getTime()) / 60000);
  const abs = Math.abs(mins);
  if (abs < 1) return "now";
  const unit = abs < 60 ? `${abs} min` : abs < 1440 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} d`;
  return mins < 0 ? `${unit} ago` : `in ${unit}`;
}

export const ROLE_LABEL: Record<string, string> = {
  nurse: "Nurse",
  doctor: "Doctor",
  records_clerk: "Records clerk",
  lab: "Lab and imaging",
  pharmacist: "Pharmacist",
  admin: "Administrator",
  auditor: "Auditor",
};

export const ORIGIN_LABEL: Record<string, string> = {
  registration: "Registration",
  ward: "Ward",
  lab: "Lab",
  pharmacy: "Pharmacy",
  radiology: "Radiology",
  outpatient: "Outpatient",
  order_entry: "Order",
};
