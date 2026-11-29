import { describe, expect, it } from "vitest";
import { correctDocNumber, extract, findMrzLines, fromMrz, fromText, mrzDate, parseLooseDate, type ScannedField } from "@/lib/docscan/extract";
import { toFormPatch } from "@/lib/docscan/mapping";
import { bestMrz, readDocument } from "@/lib/docscan/pipeline";
import { mergeSides } from "@/lib/docscan/merge";
import { td1IdNumber } from "@/lib/docscan/extract";
import { checkDigit, td1, td3 } from "../../scripts/docscan/mrz-build";

const person = { docNumber: "DEMO10012", family: "Wanjiku", given: "Amani Njeri", dob: "900514", sex: "F" as const, expiry: "301231", state: "KEN", nationality: "KEN" };
const get = (fields: ScannedField[], key: string) => fields.find((f) => f.key === key);

describe("MRZ check digits", () => {
  it("matches the ICAO 9303 worked example", () => {
    expect(checkDigit("L898902C3")).toBe("6");
    expect(checkDigit("740812")).toBe("2");
    expect(checkDigit("120415")).toBe("9");
  });
});

describe("TD1 national ID", () => {
  const lines = td1(person);
  it("reads every field and verifies the check digits", () => {
    const r = fromMrz(lines, "national_id");
    expect(r?.engine).toBe("mrz");
    const f = r!.fields;
    expect(get(f, "givenName")?.value).toBe("Amani");
    expect(get(f, "middleNames")?.value).toBe("Njeri");
    expect(get(f, "familyName")?.value).toBe("Wanjiku");
    expect(get(f, "sex")?.value).toBe("female");
    expect(get(f, "dob")).toMatchObject({ value: "1990-05-14", verified: true });
    expect(get(f, "nationalId")).toMatchObject({ value: "DEMO10012", verified: true });
  });
  it("never marks names or sex as verified", () => {
    const f = fromMrz(lines, "national_id")!.fields;
    for (const k of ["givenName", "middleNames", "familyName", "sex"]) expect(get(f, k)?.verified).toBe(false);
  });
  it("marks a field whose check digit fails as check, not verified", () => {
    const bad = [lines[0], lines[1].slice(0, 5) + "3" + lines[1].slice(6), lines[2]];
    const f = fromMrz(bad, "national_id")!.fields;
    expect(get(f, "dob")).toMatchObject({ value: "1990-05-13", verified: false });
    expect(get(f, "nationalId")?.verified).toBe(true);
  });
  it("finds the MRZ inside noisy OCR text with spaces and junk lines", () => {
    const text = `SPECIMEN, SYNTHETIC\nsome header\n${lines[0].replace(/<</, "< <")}\n ${lines[1]} \n${lines[2]}\n`;
    const found = findMrzLines(text);
    expect(found?.map((l) => l.slice(0, 30))).toEqual(lines);
    expect(extract(text, "national_id").engine).toBe("mrz");
  });
  it("puts a refugee card number in the refugee field", () => {
    const f = fromMrz(td1({ ...person, docNumber: "RDEMO4401", nationality: "SSD" }, "IR"), "refugee_card")!.fields;
    expect(get(f, "refugeeNumber")).toMatchObject({ value: "RDEMO4401", verified: true });
  });
});

describe("document number correction", () => {
  it("fixes O and 0 confusion using the check digit, but never marks it verified", () => {
    const lines = td1(person);
    const misread = [lines[0].replace("DEMO10012", "DEM010012"), lines[1], lines[2]];
    expect(correctDocNumber("DEM010012", checkDigit("DEMO10012"))).toBe("DEMO10012");
    const f = fromMrz(misread, "national_id")!.fields;
    expect(get(f, "nationalId")).toMatchObject({ value: "DEMO10012", verified: false });
  });
  it("repairs one extra character inside the document number, unverified", () => {
    const lines = td1(person);
    const shifted = [lines[0].replace("DEMO10012", "DEMO010012"), lines[1], lines[2]];
    expect(get(fromMrz(shifted, "national_id")!.fields, "nationalId")).toMatchObject({ value: "DEMO10012", verified: false });
    const r1 = td1({ ...person, docNumber: "RDEMO4401", nationality: "SSD" }, "IR");
    const early = [r1[0].replace("KEN", "KENN"), r1[1], r1[2]];
    expect(get(fromMrz(early, "refugee_card")!.fields, "refugeeNumber")).toMatchObject({ value: "RDEMO4401", verified: false });
    const p3 = td3({ ...person, docNumber: "DEMO77311" });
    const s3 = [p3[0], p3[1].slice(0, 4) + "0" + p3[1].slice(4)];
    const r3 = fromMrz(s3, "passport")!;
    expect(get(r3.fields, "passportNumber")).toMatchObject({ value: "DEMO77311", verified: false });
    expect(get(r3.fields, "dob")).toMatchObject({ value: "1990-05-14", verified: true });
  });
  it("gives up when no reading satisfies the check digit", () => {
    const wrong = String((Number(checkDigit("DEMO10012")) + 1) % 10);
    const c = correctDocNumber("DEM010012", wrong);
    if (c) expect(checkDigit(c.padEnd(9, "<"))).toBe(wrong);
    expect(correctDocNumber("A1", "3")).toBeNull();
  });
});

describe("TD3 passport", () => {
  const lines = td3({ ...person, docNumber: "DEMO77311", family: "Otieno", given: "Brian Ochieng", dob: "850102", sex: "M" });
  it("reads and verifies", () => {
    const r = fromMrz(lines, "passport")!;
    expect(r.nationality).toBe("KEN");
    expect(get(r.fields, "familyName")?.value).toBe("Otieno");
    expect(get(r.fields, "givenName")?.value).toBe("Brian");
    expect(get(r.fields, "sex")?.value).toBe("male");
    expect(get(r.fields, "dob")).toMatchObject({ value: "1985-01-02", verified: true });
    expect(get(r.fields, "passportNumber")).toMatchObject({ value: "DEMO77311", verified: true });
  });
  it("is found in OCR text", () => {
    expect(findMrzLines(`PASSPORT\n${lines[0]}\n${lines[1]}`)).toEqual(lines);
  });
});

describe("dates", () => {
  it("picks the century for MRZ birth dates", () => {
    const now = new Date("2026-11-29T00:00:00Z");
    expect(mrzDate("900514", now)).toBe("1990-05-14");
    expect(mrzDate("190301", now)).toBe("2019-03-01");
    expect(mrzDate("991301", now)).toBeNull();
  });
  it("parses printed date styles", () => {
    expect(parseLooseDate("14.05.1990")).toBe("1990-05-14");
    expect(parseLooseDate("14/05/1990")).toBe("1990-05-14");
    expect(parseLooseDate("1990-05-14")).toBe("1990-05-14");
    expect(parseLooseDate("14th May 1990")).toBe("1990-05-14");
    expect(parseLooseDate("3 SEPT 2021")).toBe("2021-09-03");
    expect(parseLooseDate("31/13/1990")).toBeNull();
  });
});

describe("printed text documents", () => {
  it("reads a birth certificate with the guardian", () => {
    const text = [
      "BIRTH CERTIFICATE",
      "SPECIMEN, SYNTHETIC",
      "Entry No: DEMO-4521",
      "Name: AMANI NJERI WANJIKU",
      "Date of Birth: 14 March 2019",
      "Sex: Female",
      "Name and Surname of Mother: GRACE WANJIKU",
      "Name and Surname of Father: PETER KAMAU",
    ].join("\n");
    const f = fromText(text, "birth_certificate").fields;
    expect(get(f, "givenName")?.value).toBe("Amani");
    expect(get(f, "middleNames")?.value).toBe("Njeri");
    expect(get(f, "familyName")?.value).toBe("Wanjiku");
    expect(get(f, "dob")?.value).toBe("2019-03-14");
    expect(get(f, "sex")?.value).toBe("female");
    expect(get(f, "birthCertificate")?.value).toBe("DEMO-4521");
    expect(get(f, "guardianName")?.value).toBe("Grace Wanjiku");
    expect(f.every((x) => !x.verified)).toBe(true);
  });
  it("reads an older ID front without an MRZ", () => {
    const text = "SPECIMEN, SYNTHETIC\nID NUMBER: 30012345\nFULL NAMES\nJOHN OTIENO ODHIAMBO\nDATE OF BIRTH 02.07.1988\nSEX MALE";
    const r = extract(text, "national_id");
    expect(r.engine).toBe("ocr");
    expect(get(r.fields, "nationalId")?.value).toBe("30012345");
    expect(get(r.fields, "familyName")?.value).toBe("Odhiambo");
    expect(get(r.fields, "dob")?.value).toBe("1988-07-02");
    expect(get(r.fields, "sex")?.value).toBe("male");
  });
  it("cuts a name at the next label on the same line", () => {
    const f = fromText("Name: MARY ATIENO  Sex: F", "birth_notification").fields;
    expect(get(f, "familyName")?.value).toBe("Atieno");
    expect(get(f, "sex")?.value).toBe("female");
  });
  it("reads SHA and NHIF numbers and ignores a card title", () => {
    expect(get(fromText("SHA MEMBER CARD\nSHA Number: SHA-DEMO-2001", "sha_card").fields, "shaNumber")?.value).toBe("SHA-DEMO-2001");
    expect(get(fromText("NHIF No. DEMO123456", "sha_card").fields, "shaNumber")?.value).toBe("DEMO123456");
    expect(get(fromText("SHA MEMBER CARD", "sha_card").fields, "shaNumber")).toBeUndefined();
  });
  it("reads a refugee card front", () => {
    expect(get(fromText("Refugee ID No: RDEMO-4401", "refugee_card").fields, "refugeeNumber")?.value).toBe("RDEMO-4401");
  });
  it("returns nothing for unrelated text", () => {
    expect(fromText("hello world", "birth_certificate").fields).toEqual([]);
  });
});

describe("form mapping", () => {
  it("maps a national ID", () => {
    const r = fromMrz(td1(person), "national_id")!;
    const p = toFormPatch(r.fields, "national_id", r.nationality);
    expect(p).toEqual({ values: { givenName: "Amani", middleNames: "Njeri", familyName: "Wanjiku", sex: "female", dob: "1990-05-14", nationalId: "DEMO10012" }, noKenyanDocuments: false });
  });
  it("ticks No Kenyan documents for a refugee card and keeps its number", () => {
    const r = fromMrz(td1({ ...person, docNumber: "RDEMO4401", nationality: "SSD" }, "IR"), "refugee_card")!;
    const p = toFormPatch(r.fields, "refugee_card", r.nationality);
    expect(p.noKenyanDocuments).toBe(true);
    expect(p.values.nationalId).toBe("RDEMO4401");
  });
  it("keeps a Kenyan passport number out of the form but uses a foreign one", () => {
    const ken = fromMrz(td3(person), "passport")!;
    expect(toFormPatch(ken.fields, "passport", ken.nationality)).toMatchObject({ noKenyanDocuments: false });
    expect(toFormPatch(ken.fields, "passport", ken.nationality).values.nationalId).toBeUndefined();
    const ug = fromMrz(td3({ ...person, nationality: "UGA", state: "UGA" }), "passport")!;
    expect(toFormPatch(ug.fields, "passport", ug.nationality)).toMatchObject({ noKenyanDocuments: true, values: { nationalId: "DEMO10012" } });
  });
  it("maps a birth certificate to the birth certificate and guardian fields", () => {
    const f = fromText("Entry No: DEMO-4521\nName: AMANI WANJIKU\nName of Mother: GRACE WANJIKU", "birth_certificate").fields;
    expect(toFormPatch(f, "birth_certificate").values).toMatchObject({ birthCertificate: "DEMO-4521", guardianName: "Grace Wanjiku", givenName: "Amani", familyName: "Wanjiku" });
  });
  it("drops anything that is not female or male for sex", () => {
    expect(toFormPatch([{ key: "sex", label: "Sex", value: "x", verified: false }], "national_id").values.sex).toBeUndefined();
  });
});

describe("pipeline", () => {
  it("prefers the MRZ crop, then falls back to printed text", async () => {
    const lines = td1(person);
    const engine = (full: string, mrz: string) => ({ readText: async () => full, readMrz: async () => mrz });
    const img = { full: 1, mrzCrop: 1 };
    expect((await readDocument(engine("junk", lines.join("\n")), img, "national_id")).engine).toBe("mrz");
    expect((await readDocument(engine(lines.join("\n"), "junk"), img, "national_id")).engine).toBe("mrz");
    const r = await readDocument(engine("ID NUMBER: 30012345", "junk"), img, "national_id");
    expect(r.engine).toBe("ocr");
    expect(get(r.fields, "nationalId")?.value).toBe("30012345");
  });
  it("retries at an angle only when the first read finds too little, and keeps the better read", async () => {
    const lines = td1(person).join("\n");
    const angles: number[] = [];
    const byImage = (img: number) => (img === 9 ? lines : "junk");
    const engine = { readText: async (i: number) => byImage(i), readMrz: async (i: number) => byImage(i) };
    const r = await readDocument(engine, { full: 0, mrzCrop: 0 }, "national_id", async (deg) => {
      angles.push(deg);
      return { full: deg, mrzCrop: deg };
    });
    expect(r.engine).toBe("mrz");
    expect(angles).toEqual([9]);
    angles.length = 0;
    await readDocument(engine, { full: 9, mrzCrop: 9 }, "national_id", async (deg) => {
      angles.push(deg);
      return { full: deg, mrzCrop: deg };
    });
    expect(angles).toEqual([]);
  });
});

describe("national ID with the ID number in the optional field", () => {
  const kamau = { docNumber: "DM0004011", family: "Kamau", given: "Mary Wanjiku", dob: "900512", sex: "F" as const, expiry: "351231", state: "KEN", nationality: "KEN", optional: "IDDEMO1101" };
  const lines = td1(kamau);
  it("reads the ID number from the optional field, verified by the composite check digit", () => {
    expect(td1IdNumber(lines)).toEqual({ value: "IDDEMO1101", verified: true });
    expect(get(fromMrz(lines, "national_id")!.fields, "nationalId")).toMatchObject({ value: "IDDEMO1101", verified: true });
  });
  it("fixes O/0 in both the serial and the ID number with the composite check, unverified", () => {
    const misread = [lines[0].replace("DM0004011", "DMOOO4011").replace("IDDEMO1101", "IDDEM01101"), lines[1], lines[2]];
    expect(td1IdNumber(misread)).toEqual({ value: "IDDEMO1101", verified: false });
  });
  it("re-pads filler runs that OCR miscounts and keeps the final check digit", () => {
    const text = [lines[0].replace(/<<<<</, "<<<"), lines[1].replace("<<<<<<<<<<<", "<<<<<<<<"), lines[2] + "<<"].join("\n");
    expect(findMrzLines(text)).toEqual(lines);
  });
  it("drops filler misread as letters after a name", () => {
    const noisy = [lines[0], lines[1], "KAMAU<<MARY<WANJIKU<LKLLL<<<<<"];
    expect(get(fromMrz(noisy, "national_id")!.fields, "middleNames")?.value).toBe("Wanjiku");
  });
  it("never verifies the ID number when the serial fails its own check, even if the composite passes", () => {
    const l1 = lines[0].replace("DM0004011", "DMOOO4011");
    expect(td1IdNumber([l1, lines[1], lines[2]])?.verified).toBe(false);
  });
  it("drops short filler letters at the end of the given names", () => {
    expect(get(fromMrz([lines[0], lines[1], "KAMAU<<MARY<WANJIKU<L<L<<<<<<<"], "national_id")!.fields, "middleNames")?.value).toBe("Wanjiku");
  });
  it("drops a stray character before the document code", () => {
    expect(findMrzLines(["T" + lines[0], lines[1], lines[2]].join("\n"))).toEqual(lines);
  });
  it("combines two OCR passes line by line", () => {
    const broken = [lines[0], lines[1].slice(0, 29), lines[2]];
    const r = bestMrz([broken.map((l) => l.padEnd(30, "<")), lines], "national_id")!;
    expect(get(r.fields, "nationalId")?.verified).toBe(true);
  });
});

describe("national ID front (printed text, noisy photo area)", () => {
  const text = "SPECIMEN, SYNTHETIC\nNATIONAL IDENTITY CARD\na  — Surname\n\nEEREEE TN  KAMAU\n2 X RS Given names\n@ = \\ 5 £7 MARY WANJIKU\n» y ID number\n\nSIA ID-DEMO-1101\n& & | Date of birth\nLos e¥ 12.05.1990\n— © Sex Place of birth\n\nFEMALE DEMO COUNTY";
  it("reads surname, given names, number, date and sex", () => {
    const f = fromText(text, "national_id_front").fields;
    expect(f.map((x) => [x.key, x.value])).toEqual([
      ["givenName", "Mary"],
      ["middleNames", "Wanjiku"],
      ["familyName", "Kamau"],
      ["sex", "female"],
      ["dob", "1990-05-12"],
      ["nationalId", "ID-DEMO-1101"],
    ]);
    expect(f.every((x) => !x.verified)).toBe(true);
  });
  it("never reads the mother's surname label as the patient's surname", () => {
    const f = fromText("Name: KEVIN OMONDI\nName and Surname of Mother: BEATRICE ACHIENG OMONDI", "birth_certificate").fields;
    expect(get(f, "givenName")?.value).toBe("Kevin");
    expect(get(f, "guardianName")?.value).toBe("Beatrice Achieng Omondi");
  });
});

describe("merging the two sides", () => {
  const f = (key: ScannedField["key"], value: string, verified = false): ScannedField => ({ key, label: key, value, verified });
  it("keeps agreeing values from the back with their check-digit status, and fields only one side has", () => {
    const m = mergeSides({ engine: "mrz", fields: [f("dob", "1990-05-12", true), f("nationalId", "IDDEMO1101", true)] }, { engine: "ocr", fields: [f("dob", "1990-05-12"), f("nationalId", "ID-DEMO-1101"), f("familyName", "Kamau")] });
    expect(m.conflicts).toEqual([]);
    expect(m.fields).toEqual([f("dob", "1990-05-12", true), f("nationalId", "IDDEMO1101", true), f("familyName", "Kamau")]);
  });
  it("reports a disagreement and leaves the field out", () => {
    const m = mergeSides({ engine: "mrz", fields: [f("familyName", "Kamau"), f("sex", "female")] }, { engine: "ocr", fields: [f("familyName", "Kaur"), f("sex", "female")] });
    expect(m.conflicts).toEqual([{ key: "familyName", label: "familyName", back: "Kamau", front: "Kaur" }]);
    expect(m.fields.map((x) => x.key)).toEqual(["sex"]);
  });
});
