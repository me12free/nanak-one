import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { td1, td3 } from "./mrz-build";
import { DEMO_BIRTH_CERTIFICATES, DEMO_BIRTH_NOTIFICATIONS, seedPatient, type SeedPatient } from "./specimen-patients";

export type SpecimenType = "national_id" | "national_id_front" | "passport" | "birth_certificate" | "birth_notification" | "sha_card" | "refugee_card";

export interface Truth {
  [key: string]: string;
}

export interface Specimen {
  type: SpecimenType;
  name: string;
  mrn: string;
  png: Buffer;
  truth: Truth;
  /** Document tile and side staff pick in the scanner. */
  pick: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const upper = (s: string) => s.toUpperCase();
const givenNames = (p: SeedPatient) => [p.given, p.middle].filter(Boolean).join(" ");
const dotted = (iso: string) => iso.split("-").reverse().join(".");
const slashed = (iso: string) => iso.split("-").reverse().join("/");
const yymmdd = (iso: string) => iso.slice(2).replace(/-/g, "");
const idNorm = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
const longDate = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en-GB", { month: "long", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};

function nameTruth(p: SeedPatient): Truth {
  return { givenName: p.given, ...(p.middle ? { middleNames: p.middle } : {}), familyName: p.family };
}

function watermark(w: number, h: number): string {
  const size = Math.round(Math.min(w / 12, h / 9));
  return `<text x="${w / 2}" y="${h * 0.42}" font-family="DejaVu Sans" font-weight="bold" font-size="${size}" fill="#c0392b" fill-opacity="0.16" text-anchor="middle" transform="rotate(-14 ${w / 2} ${h * 0.42})">SPECIMEN, SYNTHETIC</text>
<text x="${w - 24}" y="36" font-family="DejaVu Sans" font-weight="bold" font-size="22" fill="#c0392b" text-anchor="end">SPECIMEN, SYNTHETIC</text>`;
}

function stacked(x: number, y: number, gap: number, items: [string, string][], size: number): string {
  return items
    .map(
      ([k, v], i) =>
        `<text x="${x}" y="${y + i * gap}" font-family="DejaVu Sans" font-size="${Math.round(size * 0.72)}" fill="#52606d">${esc(k)}</text><text x="${x}" y="${y + i * gap + Math.round(size * 1.1)}" font-family="DejaVu Sans" font-weight="bold" font-size="${size}" fill="#1f2933">${esc(v)}</text>`,
    )
    .join("\n");
}

function inline(x: number, y: number, gap: number, items: [string, string][], size: number): string {
  return items.map(([k, v], i) => `<text x="${x}" y="${y + i * gap}" font-family="DejaVu Sans" font-size="${size}" fill="#1f2933">${esc(k)} <tspan font-weight="bold">${esc(v)}</tspan></text>`).join("\n");
}

function mono(lines: string[], x: number, y: number, size: number, gap: number): string {
  return lines.map((l, i) => `<text x="${x}" y="${y + i * gap}" font-family="${process.env.MRZ_FONT ?? "Liberation Mono"}" font-size="${size}" fill="#111" xml:space="preserve">${esc(l)}</text>`).join("\n");
}

async function photoTag(p: SeedPatient, x: number, y: number, w: number, h: number): Promise<string> {
  if (!p.photo || !fs.existsSync(p.photo)) return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#d9e2ec" rx="8"/>`;
  const jpg = await sharp(p.photo).resize(w, h, { fit: "cover" }).jpeg({ quality: 88 }).toBuffer();
  return `<image x="${x}" y="${y}" width="${w}" height="${h}" href="data:image/jpeg;base64,${jpg.toString("base64")}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#9aa5b1" stroke-width="2" rx="6"/>`;
}

async function render(w: number, h: number, body: string, bg: string): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/><rect x="10" y="10" width="${w - 20}" height="${h - 20}" fill="none" stroke="#9aa5b1" stroke-width="3" rx="18"/>${body}${watermark(w, h)}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const CARD = { w: 1012, h: 638 };
const serial = (p: SeedPatient, prefix: string) => `${prefix}${p.mrn.replace(/\D/g, "").slice(-6)}1`.slice(0, 9);
const sexLetter = (p: SeedPatient) => (p.sex === "female" ? "F" : "M");

export async function idFront(p: SeedPatient): Promise<Specimen> {
  if (!p.nationalId) throw new Error(`${p.mrn} has no national ID on file`);
  const body = `<text x="40" y="78" font-family="DejaVu Sans" font-weight="bold" font-size="28" fill="#1f2933">NATIONAL IDENTITY CARD (DEMO LAYOUT)</text>
${await photoTag(p, 40, 120, 250, 310)}
${stacked(330, 120, 82, [["Surname", upper(p.family)], ["Given names", upper(givenNames(p))], ["ID number", p.nationalId], ["Date of birth", dotted(p.dob)]], 30)}
${stacked(330, 448, 82, [["Sex", p.sex === "female" ? "FEMALE" : "MALE"]], 30)}
${stacked(600, 448, 82, [["Place of birth", "DEMO COUNTY"]], 30)}`;
  return {
    type: "national_id_front",
    name: `id-front-${p.mrn}`,
    mrn: p.mrn,
    png: await render(CARD.w, CARD.h, body, "#f4f1ea"),
    truth: { ...nameTruth(p), sex: p.sex, dob: p.dob, nationalId: idNorm(p.nationalId) },
    pick: "National ID, Front",
  };
}

export async function idBack(p: SeedPatient): Promise<Specimen> {
  if (!p.nationalId) throw new Error(`${p.mrn} has no national ID on file`);
  const lines = td1({ docNumber: serial(p, "DM"), family: p.family, given: givenNames(p), dob: yymmdd(p.dob), sex: sexLetter(p), expiry: "351231", state: "KEN", nationality: "KEN", optional: idNorm(p.nationalId) });
  const body = `<text x="40" y="78" font-family="DejaVu Sans" font-weight="bold" font-size="28" fill="#1f2933">NATIONAL IDENTITY CARD, BACK (DEMO LAYOUT)</text>
${stacked(40, 120, 80, [["Date of issue", "01.02.2025"], ["Card serial", serial(p, "DM")]], 26)}
<rect x="20" y="${CARD.h - 230}" width="${CARD.w - 40}" height="210" fill="#ffffff"/>
${mono(lines, 40, CARD.h - 165, 40, 62)}`;
  return {
    type: "national_id",
    name: `id-back-${p.mrn}`,
    mrn: p.mrn,
    png: await render(CARD.w, CARD.h, body, "#f4f1ea"),
    truth: { ...nameTruth(p), sex: p.sex, dob: p.dob, nationalId: idNorm(p.nationalId) },
    pick: "National ID, Back",
  };
}

export async function passportPage(p: SeedPatient, passportNo: string): Promise<Specimen> {
  const w = 1476;
  const h = 1039;
  const lines = td3({ docNumber: passportNo, family: p.family, given: givenNames(p), dob: yymmdd(p.dob), sex: sexLetter(p), expiry: "330630", state: "KEN", nationality: "KEN" });
  const body = `<text x="60" y="90" font-family="DejaVu Sans" font-weight="bold" font-size="36" fill="#1f2933">PASSPORT, DATA PAGE (DEMO LAYOUT)</text>
${await photoTag(p, 60, 130, 300, 380)}
${stacked(420, 140, 84, [["Surname", upper(p.family)], ["Given names", upper(givenNames(p))], ["Nationality", "KEN"], ["Date of birth", dotted(p.dob)], ["Sex", sexLetter(p)], ["Passport No.", passportNo]], 30)}
<rect x="20" y="${h - 220}" width="${w - 40}" height="200" fill="#ffffff"/>
${mono(lines, 46, h - 140, 52, 80)}`;
  return {
    type: "passport",
    name: `passport-${p.mrn}`,
    mrn: p.mrn,
    png: await render(w, h, body, "#eef4f0"),
    truth: { ...nameTruth(p), sex: p.sex, dob: p.dob, passportNumber: passportNo },
    pick: "Passport",
  };
}

export async function birthCertificate(p: SeedPatient): Promise<Specimen> {
  const entry = DEMO_BIRTH_CERTIFICATES[p.mrn];
  if (!entry || !p.guardian) throw new Error(`${p.mrn} needs a demo birth certificate number and a guardian`);
  const w = 1240;
  const h = 1754;
  const body = `<text x="${w / 2}" y="150" font-family="DejaVu Serif" font-weight="bold" font-size="54" fill="#1f2933" text-anchor="middle">BIRTH CERTIFICATE</text>
<text x="${w / 2}" y="210" font-family="DejaVu Sans" font-size="26" fill="#52606d" text-anchor="middle">Demonstration layout, not an official form</text>
${inline(110, 330, 120, [["Entry No:", entry], ["Name:", upper(`${givenNames(p)} ${p.family}`)], ["Date of Birth:", longDate(p.dob)], ["Sex:", p.sex === "female" ? "Female" : "Male"], ["Place of Birth:", "DEMO HOSPITAL"], ["Name and Surname of Mother:", upper(p.guardian)], ["Name and Surname of Father:", "NOT STATED"]], 34)}`;
  return {
    type: "birth_certificate",
    name: `birth-certificate-${p.mrn}`,
    mrn: p.mrn,
    png: await render(w, h, body, "#fbf8ef"),
    truth: { ...nameTruth(p), dob: p.dob, sex: p.sex, birthCertificate: entry, guardianName: p.guardian },
    pick: "Birth certificate",
  };
}

export async function birthNotification(p: SeedPatient): Promise<Specimen> {
  const serialNo = DEMO_BIRTH_NOTIFICATIONS[p.mrn];
  if (!serialNo || !p.guardian) throw new Error(`${p.mrn} needs a demo notification number and a guardian`);
  const w = 1240;
  const h = 1200;
  const body = `<text x="${w / 2}" y="140" font-family="DejaVu Serif" font-weight="bold" font-size="50" fill="#1f2933" text-anchor="middle">BIRTH NOTIFICATION</text>
<text x="${w / 2}" y="200" font-family="DejaVu Sans" font-size="26" fill="#52606d" text-anchor="middle">Demonstration layout, not an official form</text>
${inline(110, 310, 110, [["Notification No:", serialNo], ["Name of Child:", upper(`${givenNames(p)} ${p.family}`)], ["Date of Birth:", slashed(p.dob)], ["Sex:", p.sex === "female" ? "Female" : "Male"], ["Name of Mother:", upper(p.guardian)], ["Place of Birth:", "DEMO HOSPITAL"]], 34)}`;
  return {
    type: "birth_notification",
    name: `birth-notification-${p.mrn}`,
    mrn: p.mrn,
    png: await render(w, h, body, "#f6f8fb"),
    truth: { ...nameTruth(p), dob: p.dob, sex: p.sex, notificationNumber: serialNo, guardianName: p.guardian },
    pick: "Birth notification",
  };
}

export async function shaCard(p: SeedPatient): Promise<Specimen> {
  if (!p.sha) throw new Error(`${p.mrn} has no SHA number on file`);
  const body = `<text x="40" y="80" font-family="DejaVu Sans" font-weight="bold" font-size="30" fill="#1f2933">HEALTH COVER CARD (DEMO LAYOUT)</text>
${inline(40, 180, 80, [["Full Names:", upper(`${givenNames(p)} ${p.family}`)], ["SHA Number:", p.sha], ["Date of Birth:", slashed(p.dob)], ["Sex:", p.sex === "female" ? "Female" : "Male"]], 30)}`;
  return {
    type: "sha_card",
    name: `sha-card-${p.mrn}`,
    mrn: p.mrn,
    png: await render(CARD.w, CARD.h, body, "#eef6f6"),
    truth: { ...nameTruth(p), shaNumber: idNorm(p.sha), dob: p.dob, sex: p.sex },
    pick: "SHA or NHIF card",
  };
}

export async function refugeeBack(p: SeedPatient, cardNo: string, nationality: string): Promise<Specimen> {
  const lines = td1({ docNumber: cardNo, family: p.family, given: givenNames(p), dob: yymmdd(p.dob), sex: sexLetter(p), expiry: "300101", state: "KEN", nationality }, "IR");
  const body = `<text x="40" y="78" font-family="DejaVu Sans" font-weight="bold" font-size="28" fill="#1f2933">REFUGEE IDENTITY CARD, BACK (DEMO LAYOUT)</text>
${stacked(40, 120, 80, [["Card number", cardNo]], 26)}
<rect x="20" y="${CARD.h - 230}" width="${CARD.w - 40}" height="210" fill="#ffffff"/>
${mono(lines, 40, CARD.h - 165, 40, 62)}`;
  return {
    type: "refugee_card",
    name: `refugee-card-${p.mrn}`,
    mrn: p.mrn,
    png: await render(CARD.w, CARD.h, body, "#eef2f5"),
    truth: { ...nameTruth(p), sex: p.sex, dob: p.dob, nationalId: cardNo },
    pick: "Refugee or alien card",
  };
}

export const ID_PATIENTS = ["DEMO-000401", "DEMO-000417", "DEMO-000302"];

export async function allSpecimens(): Promise<Specimen[]> {
  const out: Specimen[] = [];
  for (const mrn of ID_PATIENTS) {
    const p = seedPatient(mrn);
    out.push(await idFront(p), await idBack(p));
  }
  out.push(await passportPage(seedPatient("DEMO-000233"), "AK0233001"));
  const child = seedPatient("DEMO-000407");
  out.push(await birthCertificate(child), await birthNotification(child));
  out.push(await shaCard(seedPatient("DEMO-000401")));
  out.push(await refugeeBack(seedPatient("DEMO-000708"), "RD0708001", "SSD"));
  return out;
}

async function main() {
  const dirs = process.argv.slice(2);
  if (!dirs.length) throw new Error("usage: specimens.ts <out-dir> [more-dirs]");
  const all = await allSpecimens();
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
    for (const s of all) fs.writeFileSync(path.join(dir, `${s.name}.png`), s.png);
  }
  const index = all.map((s) => ({ file: `${s.name}.png`, type: s.type, pick: s.pick, mrn: s.mrn, truth: s.truth }));
  fs.writeFileSync(path.join(dirs[0], "specimens.json"), JSON.stringify(index, null, 2));
  console.log(`${all.length} specimens in ${dirs.join(", ")}`);
}

if (process.argv[1]?.endsWith("specimens.ts")) void main();
