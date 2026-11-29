const value = (c: string) => (c === "<" ? 0 : /\d/.test(c) ? Number(c) : c.charCodeAt(0) - 55);

export function checkDigit(s: string): string {
  const w = [7, 3, 1];
  let t = 0;
  for (let i = 0; i < s.length; i++) t += value(s[i]) * w[i % 3];
  return String(t % 10);
}

const pad = (s: string, n: number) => s.padEnd(n, "<").slice(0, n);
const nameField = (family: string, given: string, n: number) => pad(`${family.toUpperCase().replace(/ /g, "<")}<<${given.toUpperCase().replace(/ /g, "<")}`, n);

export interface MrzPerson {
  docNumber: string;
  family: string;
  given: string;
  dob: string;
  sex: "F" | "M";
  expiry: string;
  state: string;
  nationality: string;
  optional?: string;
}

export function td1(p: MrzPerson, code = "ID"): string[] {
  const doc = pad(p.docNumber, 9);
  const l1 = pad(`${pad(code, 2)}${p.state}${doc}${checkDigit(doc)}${p.optional ?? ""}`, 30);
  const l2head = `${p.dob}${checkDigit(p.dob)}${p.sex}${p.expiry}${checkDigit(p.expiry)}${p.nationality}`;
  const l2body = pad(l2head, 29);
  const composite = l1.slice(5, 30) + l2body.slice(0, 7) + l2body.slice(8, 15) + l2body.slice(18, 29);
  return [l1, l2body + checkDigit(composite), nameField(p.family, p.given, 30)];
}

export function td3(p: MrzPerson): string[] {
  const l1 = pad(`P<${p.state}${p.family.toUpperCase().replace(/ /g, "<")}<<${p.given.toUpperCase().replace(/ /g, "<")}`, 44);
  const doc = pad(p.docNumber, 9);
  const personal = pad(p.optional ?? "", 14);
  const body = `${doc}${checkDigit(doc)}${p.nationality}${p.dob}${checkDigit(p.dob)}${p.sex}${p.expiry}${checkDigit(p.expiry)}${personal}${checkDigit(personal)}`;
  const composite = body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43);
  return [l1, body + checkDigit(composite)];
}
