const EN_DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const SW_DIGITS = ['sifuri', 'moja', 'mbili', 'tatu', 'nne', 'tano', 'sita', 'saba', 'nane', 'tisa'];

function words(text: string, digits: string[]): string {
  return [...text.toUpperCase()]
    .filter((c) => /[A-Z0-9]/.test(c))
    .map((c) => (/[0-9]/.test(c) ? digits[Number(c)] : c))
    .join(' ');
}

function numberWords(text: string, digits: string[]): string {
  return text.replace(/\d+/g, (n) => [...n].map((d) => digits[Number(d)]).join(' '));
}

/** "A001" -> "A zero zero one" */
export function spokenTicketEn(label: string): string {
  return words(label, EN_DIGITS);
}

/** "A001" -> "A sifuri sifuri moja" */
export function spokenTicketSw(label: string): string {
  return words(label, SW_DIGITS);
}

const SW_ROOMS: [RegExp, string][] = [
  [/^consultation room (\d+)$/i, 'chumba cha daktari namba $1'],
  [/^triage desk (\d+)$/i, 'dawati la vipimo namba $1'],
  [/^triage$/i, 'dawati la vipimo'],
  [/^registration desk$/i, 'dawati la usajili'],
  [/^registration$/i, 'dawati la usajili'],
  [/^laboratory$/i, 'maabara'],
  [/^pharmacy window$/i, 'dirisha la dawa'],
  [/^pharmacy$/i, 'duka la dawa'],
  [/^room (\d+)$/i, 'chumba namba $1'],
];

/** Kiswahili room name for the screen, digits kept: "Consultation room 2" -> "chumba cha daktari namba 2". */
export function roomSw(room: string): string {
  for (const [re, out] of SW_ROOMS) {
    const m = room.trim().match(re);
    if (m) return out.replace('$1', m[1] ?? '');
  }
  return room;
}

/** Kiswahili room name for speech, every number spelt: "chumba cha daktari namba mbili". */
export function spokenRoomSw(room: string): string {
  return numberWords(roomSw(room), SW_DIGITS);
}

/** English line keeps the room's own digits ("consultation room 2"); Kiswahili spells every number. */
export function announcementLines(label: string, room: string | null): { en: string; sw: string } {
  const en = `Ticket ${spokenTicketEn(label)}${room ? `, ${room.toLowerCase()}` : ''}`;
  const sw = `Tiketi ${spokenTicketSw(label)}${room ? `, ${spokenRoomSw(room)}` : ''}`;
  return { en, sw };
}
