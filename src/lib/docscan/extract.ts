import { parse } from "mrz";

export type DocType = "national_id" | "national_id_front" | "passport" | "birth_certificate" | "birth_notification" | "refugee_card" | "sha_card";

export type FormKey = "givenName" | "middleNames" | "familyName" | "sex" | "dob" | "nationalId" | "birthCertificate" | "shaNumber" | "guardianName" | "refugeeNumber" | "passportNumber" | "notificationNumber";

export interface ScannedField {
  key: FormKey;
  label: string;
  value: string;
  verified: boolean;
}

export interface ScanResult {
  engine: "mrz" | "ocr";
  fields: ScannedField[];
  nationality?: string;
}

export const FIELD_LABEL: Record<FormKey, string> = {
  givenName: "Given name",
  middleNames: "Middle names",
  familyName: "Family name",
  sex: "Sex",
  dob: "Date of birth",
  nationalId: "National ID",
  birthCertificate: "Birth certificate",
  shaNumber: "SHA number",
  guardianName: "Guardian's name",
  refugeeNumber: "Refugee or alien number",
  passportNumber: "Passport number",
  notificationNumber: "Birth notification number",
};

const field = (key: FormKey, value: string, verified: boolean): ScannedField => ({ key, label: FIELD_LABEL[key], value, verified });

const titleCase = (s: string) =>
  s
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");

export function mrzDate(yymmdd: string, now = new Date()): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const century = yy > now.getUTCFullYear() % 100 ? 1900 : 2000;
  return `${century + yy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
}

const MRZ_CHARS = /[^A-Z0-9<]/g;

/**
 * OCR miscounts long runs of the filler "<". Lines that end in filler are re-padded to their fixed length, and
 * lines with filler inside are rebuilt from their fixed-position fields around it.
 */
function refill(l: string, len: number): string {
  const core = l.replace(/<+$/, "");
  return core.length <= len && core.length < l.length ? core.padEnd(len, "<") : l;
}

function td1Line2(l: string): string {
  if (l.length === 30) return l;
  const m = /^(.{18})([A-Z0-9]*)<*(\d)$/.exec(l);
  return m && m[2].length <= 11 ? m[1] + m[2].padEnd(11, "<") + m[3] : l;
}

function td3Line2(l: string): string {
  if (l.length === 44) return l;
  const m = /^(.{28})([A-Z0-9]*)<*(\d|<)(\d)$/.exec(l);
  return m && m[2].length <= 14 ? m[1] + m[2].padEnd(14, "<") + m[3] + m[4] : l;
}

export function findMrzLines(text: string): string[] | null {
  const lines = text
    .toUpperCase()
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, "").replace(/[«‹]/g, "<").replace(/[\]|!]$/, "1").replace(MRZ_CHARS, ""))
    .filter((l) => l.length >= 25 && (l.match(/</g)?.length ?? 0) >= 1);
  // A stray character before the document code (I, A or C on cards, P on passports) shifts the whole line.
  const lead = (l: string, codes: string) => (l.length > 30 && !codes.includes(l[0]) && codes.includes(l[1]) ? l.slice(1) : l);
  for (let i = 0; i + 1 < lines.length; i++) {
    const first = lead(lines[i], "P");
    if (first.length >= 42 && lines[i + 1].length >= 42 && first.startsWith("P")) return [refill(first, 44), td3Line2(lines[i + 1])].map((l) => l.slice(0, 45).padEnd(44, "<"));
  }
  for (let i = 0; i + 2 < lines.length; i++) {
    if ([0, 1, 2].every((k) => lines[i + k].length >= 25 && lines[i + k].length <= 32))
      return [refill(lead(lines[i], "IAC"), 30), td1Line2(lines[i + 1]), refill(lines[i + 2], 30)].map((l) => l.slice(0, 31).padEnd(30, "<"));
  }
  return null;
}

const TO_DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", S: "5", G: "6", B: "8" };
const TO_LETTER: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "6": "G", "8": "B" };

export function mrzCheckDigit(s: string): string {
  const w = [7, 3, 1];
  let t = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    t += (c === "<" ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55) * w[i % 3];
  }
  return String(t % 10);
}

/**
 * Document numbers are a letter prefix followed by digits, and OCR confuses O/0, I/1 and similar pairs.
 * Returns the only prefix/digits reading that satisfies the check digit, or null when none or several do.
 * A corrected value is a best guess, so callers never mark it verified.
 */
export function correctDocNumber(raw: string, check: string): string | null {
  const v = raw.replace(/</g, "");
  if (!/^[A-Z0-9]{5,9}$/.test(v) || !/^\d$/.test(check)) return null;
  const found = new Set<string>();
  for (let cut = 0; cut <= Math.min(5, v.length - 3); cut++) {
    const head = [...v.slice(0, cut)].map((c) => TO_LETTER[c] ?? c).join("");
    const tail = [...v.slice(cut)].map((c) => TO_DIGIT[c] ?? c).join("");
    const cand = head + tail;
    if (/^[A-Z]*\d+$/.test(cand) && cand !== v && mrzCheckDigit(cand.padEnd(9, "<")) === check) found.add(cand);
  }
  return found.size === 1 ? [...found][0] : null;
}

/** OCR reads the "<" filler after a name as K, L or C; runs of them, and short ones at the end, are filler, not names. */
export function cleanName(v: string): string {
  const tokens = v
    .trim()
    .split(/\s+/)
    .filter((t) => t && !/^[KLC<]{3,}$/.test(t));
  while (tokens.length > 1 && /^[KLC<]{1,2}$/.test(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

function tryParse(lines: string[]) {
  try {
    return parse(lines);
  } catch {
    return null;
  }
}

const valid = (r: ReturnType<typeof parse>, ...names: string[]) => names.every((n) => r.details.some((d) => d.field === n && d.valid));

/**
 * OCR sometimes reads one extra character inside the document number (for example "O" as "O0"), shifting the rest of the line.
 * Tries dropping one character there (plus the O/0 style correction); accepted only when every repair that satisfies
 * both the document and composite check digits gives the same number. A repaired number is never marked verified.
 */
export function repairInsertion(lines: string[]): string[] | null {
  return repairPass(lines, false) ?? repairPass(lines, true);
}

function repairPass(lines: string[], fixConfusions: boolean): string[] | null {
  const td3 = lines.length === 2;
  const li = td3 ? 1 : 0;
  const start = td3 ? 0 : 5;
  const len = td3 ? 44 : 30;
  const found: { lines: string[]; doc: string; validCount: number }[] = [];
  for (let p = 0; p < start + 10; p++) {
    const fixed = lines.map((l) => l.slice(0, len));
    fixed[li] = (lines[li].slice(0, p) + lines[li].slice(p + 1)).padEnd(len, "<").slice(0, len);
    let r = tryParse(fixed);
    if (fixConfusions && r && !valid(r, "documentNumber", "documentNumberCheckDigit")) {
      const cand = correctDocNumber(fixed[li].slice(start, start + 9), fixed[li][start + 9]);
      if (!cand) continue;
      fixed[li] = fixed[li].slice(0, start) + cand.padEnd(9, "<") + fixed[li].slice(start + 9);
      r = tryParse(fixed);
    }
    if (r && valid(r, "documentNumber", "documentNumberCheckDigit", "compositeCheckDigit")) found.push({ lines: fixed, doc: r.fields.documentNumber ?? "", validCount: r.details.filter((d) => d.valid).length });
  }
  if (new Set(found.map((f) => f.doc)).size !== 1) return null;
  return found.sort((a, b) => b.validCount - a.validCount)[0].lines;
}

export function fromMrz(input: string[], doc: DocType): ScanResult | null {
  const len = input.length === 2 ? 44 : 30;
  let lines = input.map((l) => l.slice(0, len));
  let r = tryParse(lines);
  if (!r) return null;
  let repaired = false;
  if (!valid(r, "documentNumber", "documentNumberCheckDigit")) {
    const fixed = repairInsertion(input);
    const rr = fixed ? tryParse(fixed) : null;
    if (fixed && rr) {
      lines = fixed;
      r = rr;
      repaired = true;
    }
  }
  const res = r;
  const ok = (name: string) => res.details.some((d) => d.field === name && d.valid);
  const raw = (name: string) => {
    const d = res.details.find((x) => x.field === name);
    return d ? lines[d.line].slice(d.start, d.end).replace(/</g, "") : "";
  };
  const f = { ...res.fields, birthDate: res.fields.birthDate ?? raw("birthDate"), documentNumber: res.fields.documentNumber ?? raw("documentNumber") };
  const out: ScannedField[] = [];
  const names = cleanName(f.firstName ?? "").split(" ").filter(Boolean);
  if (names[0]) out.push(field("givenName", titleCase(names[0]), false));
  if (names.length > 1) out.push(field("middleNames", titleCase(names.slice(1).join(" ")), false));
  const family = cleanName(f.lastName ?? "");
  if (family) out.push(field("familyName", titleCase(family), false));
  if (f.sex === "female" || f.sex === "male") out.push(field("sex", f.sex, false));
  const dob = f.birthDate ? mrzDate(f.birthDate) : null;
  if (dob) out.push(field("dob", dob, ok("birthDate") && ok("birthDateCheckDigit")));
  let docNo = (f.documentNumber ?? "").replace(/</g, "");
  const docOk = !repaired && ok("documentNumber") && ok("documentNumberCheckDigit");
  if (docNo && !docOk) docNo = correctDocNumber(docNo, raw("documentNumberCheckDigit")) ?? docNo;
  if (docNo) {
    if (doc === "refugee_card") out.push(field("refugeeNumber", docNo, docOk));
    else if (doc === "passport") out.push(field("passportNumber", docNo, docOk));
    else if (doc === "national_id") {
      const personal = td1IdNumber(lines);
      out.push(personal ? field("nationalId", personal.value, personal.verified) : field("nationalId", docNo, docOk));
    }
  }
  if (!out.length) return null;
  const nationality = f.nationality && /^[A-Z]{3}$/.test(f.nationality) ? f.nationality : undefined;
  return { engine: "mrz", fields: out, ...(nationality ? { nationality } : {}) };
}

function td1Composite(lines: string[]): boolean {
  const [l1, l2] = lines;
  if (l1.length !== 30 || l2.length !== 30) return false;
  return mrzCheckDigit(l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29)) === l2[29];
}

/**
 * On the national ID the card serial is the document number and the ID number sits in the optional field of line 1,
 * which only the composite check digit covers. Tries the printed value, then the letter-prefix/digit readings.
 */
export function td1IdNumber(lines: string[]): { value: string; verified: boolean } | null {
  if (lines.length !== 3) return null;
  const field15 = lines[0].slice(15, 30);
  const raw = field15.replace(/<+$/, "");
  if (!/^[A-Z0-9]{6,15}$/.test(raw)) return null;
  // Two misreads (for example O/0 in both the serial and the ID number) can cancel out in the composite sum, so the
  // composite alone never verifies: the serial must also pass its own check digit as read.
  const serialOk = mrzCheckDigit(lines[0].slice(5, 14)) === lines[0][14];
  if (td1Composite(lines)) return { value: raw, verified: serialOk };
  // The composite also covers the card serial, so fix that first with its own check digit.
  let head = lines[0].slice(0, 15);
  const serial = head.slice(5, 14);
  if (mrzCheckDigit(serial) !== head[14]) {
    const fixed = correctDocNumber(serial, head[14]);
    if (fixed) head = head.slice(0, 5) + fixed.padEnd(9, "<") + head[14];
  }
  const found = new Set<string>();
  for (let cut = 0; cut <= Math.min(6, raw.length - 2); cut++) {
    const cand = [...raw.slice(0, cut)].map((c) => TO_LETTER[c] ?? c).join("") + [...raw.slice(cut)].map((c) => TO_DIGIT[c] ?? c).join("");
    if (!/^[A-Z]*\d+$/.test(cand)) continue;
    if (td1Composite([head + cand.padEnd(15, "<"), lines[1], lines[2]])) found.add(cand);
  }
  return { value: found.size === 1 ? [...found][0] : raw, verified: false };
}

const STOP_WORDS = /(?:^|\s)(?:SEX|GENDER|DATE|D\.?O\.?B|ID|NO|PLACE|ENTRY|DISTRICT|COUNTY)\b/i;

const NAME_CHARS = "([A-Z][A-Z' \\-]{1,60})";

/** OCR noise next to a photo: symbols, digits and one or two letter fragments before a label or a value. */
const NOISE = "(?:[^A-Za-z\\n]|\\b[A-Za-z]{1,2}\\b)*";

function labelled(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const m = text.match(new RegExp(`(?:^|\\n)${NOISE}${label}[^\\S\\n]*[:.\\-]?(?:[^\\S\\n]*\\n){0,3}${NOISE}${NAME_CHARS}`, "i"));
    if (m) {
      const segments = m[1].split(STOP_WORDS)[0].split(/\s{2,}/).map((x) => x.trim()).filter(Boolean);
      const v = (segments[segments.length - 1] ?? "").replace(/\s+/g, " ");
      if (v.length >= 2) return v.toUpperCase();
    }
  }
  return null;
}

const ID_VALUE = "((?=[A-Z-]*\\d)[A-Z0-9-]{4,20})";

function number(text: string, labels: string): string | null {
  const m = text.match(new RegExp(`(?:${labels})[^\\S\\n]*\\.?[^\\S\\n]*[:\\-]?[^\\S\\n]*(?:\\n+(?:[^\\n]*?[^\\S\\n])?)?${ID_VALUE}`, "i"));
  return m ? m[1].toUpperCase() : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function parseLooseDate(s: string): string | null {
  const iso = s.match(/\b(19|20)(\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) return `${iso[1]}${iso[2]}-${iso[3].padStart(2, "0")}-${iso[4].padStart(2, "0")}`;
  const dmy = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/);
  if (dmy && Number(dmy[2]) <= 12) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const word = s.match(/\b(\d{1,2})\s*(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?\s+((?:19|20)\d{2})\b/);
  if (word) {
    const mi = MONTHS.indexOf(word[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return `${word[3]}-${String(mi + 1).padStart(2, "0")}-${word[1].padStart(2, "0")}`;
  }
  return null;
}

export function fromText(raw: string, doc: DocType): ScanResult {
  const text = raw.replace(/\r/g, "").replace(/[\][|{}]/g, "");
  const out: ScannedField[] = [];
  const surname = labelled(text, ["SURNAME", "FAMILY NAME"]);
  const given = labelled(text, ["GIVEN NAMES?", "OTHER NAMES?", "FIRST NAMES?"]);
  const full = surname || given ? null : labelled(text, ["FULL NAMES?", "NAME OF CHILD", "CHILD'?S NAME", "NAMES?(?!\\s+(?:OF|AND)\\b)"]);
  if (given) {
    const g = given.split(" ");
    out.push(field("givenName", titleCase(g[0]), false));
    if (g.length > 1) out.push(field("middleNames", titleCase(g.slice(1).join(" ")), false));
  }
  if (surname) out.push(field("familyName", titleCase(surname), false));
  if (full) {
    const parts = full.split(" ");
    if (parts.length >= 2) {
      out.push(field("givenName", titleCase(parts[0]), false));
      if (parts.length > 2) out.push(field("middleNames", titleCase(parts.slice(1, -1).join(" ")), false));
      out.push(field("familyName", titleCase(parts[parts.length - 1]), false));
    } else out.push(field("givenName", titleCase(parts[0]), false));
  }
  const sex = text.match(/\b(?:SEX|GENDER)[^\S\n]*[:.\-]?[^\S\n]*(FEMALE|MALE|F|M)\b/i) ?? text.match(/\b(?:SEX|GENDER)\b[\s\S]{0,60}?\b(FEMALE|MALE)\b/i);
  if (sex) out.push(field("sex", sex[1].toUpperCase().startsWith("F") ? "female" : "male", false));
  const dobLine = text.match(/(?:DATE OF BIRTH|D\.?O\.?B\.?|BORN ON)[^\S\n]*[:.\-]?[^\S\n]*([^\n]{6,30}|\n[^\n]{6,40})/i);
  const dob = dobLine ? parseLooseDate(dobLine[1]) : null;
  if (dob) out.push(field("dob", dob, false));
  if (doc === "national_id" || doc === "national_id_front") {
    const id = number(text, "ID[^\\S\\n]*(?:NO|NUMBER)|ID\\/NO");
    if (id) out.push(field("nationalId", id, false));
  }
  if (doc === "birth_certificate" || doc === "birth_notification") {
    const bc = number(text, "ENTRY[^\\S\\n]*(?:NO|NUMBER)|NOTIFICATION[^\\S\\n]*(?:NO|NUMBER)|CERTIFICATE[^\\S\\n]*(?:NO|NUMBER)");
    if (bc) out.push(field(doc === "birth_notification" ? "notificationNumber" : "birthCertificate", bc, false));
    const guardian = labelled(text, ["NAME AND SURNAME OF MOTHER", "NAME OF MOTHER", "MOTHER'?S NAME", "NAME AND SURNAME OF FATHER", "NAME OF FATHER", "FATHER'?S NAME", "GUARDIAN'?S NAME"]);
    if (guardian) out.push(field("guardianName", titleCase(guardian), false));
  }
  if (doc === "sha_card") {
    const sha = number(text, "SHA[^\\S\\n]*(?:NO|NUMBER)|NHIF[^\\S\\n]*(?:NO|NUMBER)|MEMBER(?:SHIP)?[^\\S\\n]*(?:NO|NUMBER)");
    if (sha) out.push(field("shaNumber", sha, false));
  }
  if (doc === "refugee_card") {
    const rn = number(text, "(?:REFUGEE|ALIEN|INDIVIDUAL)[^\\S\\n]*(?:ID[^\\S\\n]*)?(?:NO|NUMBER)");
    if (rn) out.push(field("refugeeNumber", rn, false));
  }
  return { engine: "ocr", fields: out };
}

export function extract(text: string, doc: DocType): ScanResult {
  if (doc === "national_id" || doc === "passport" || doc === "refugee_card") {
    const lines = findMrzLines(text);
    const r = lines ? fromMrz(lines, doc) : null;
    if (r) return r;
  }
  return fromText(text, doc);
}
