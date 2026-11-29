import { describe, expect, it } from 'vitest';
import { publicTicketText } from '@/lib/flow/opd';
import { announcementLines, roomSw, spokenRoomSw, spokenTicketEn, spokenTicketSw } from '@/lib/flow/speech';

describe('public display text', () => {
  it('shows the ticket only by default', () => {
    expect(publicTicketText('A001', 'Mohammed', 'Ali', 'ticket_only', false)).toBe('A001');
  });

  it('shows first name and surname initial when the point allows it', () => {
    expect(publicTicketText('A001', 'MOHAMMED Yusuf', 'Ali', 'ticket_first_name', false)).toBe('A001: Mohammed A.');
  });

  it('falls back to ticket only while similar names are waiting', () => {
    expect(publicTicketText('A001', 'Mohammed', 'Ali', 'ticket_first_name', true)).toBe('A001');
  });

  it('never shows a full surname', () => {
    expect(publicTicketText('A007', 'Mary', 'Wanjiku', 'ticket_first_name', false)).not.toContain('Wanjiku');
  });
});

describe('spoken announcements', () => {
  it('reads ticket digits one by one in English and Kiswahili', () => {
    expect(spokenTicketEn('A001')).toBe('A zero zero one');
    expect(spokenTicketSw('A001')).toBe('A sifuri sifuri moja');
    expect(spokenTicketSw('A1029')).toBe('A moja sifuri mbili tisa');
  });

  it('names rooms in Kiswahili, spelt for speech and with digits on screen', () => {
    expect(spokenRoomSw('Consultation room 2')).toBe('chumba cha daktari namba mbili');
    expect(roomSw('Consultation room 2')).toBe('chumba cha daktari namba 2');
    expect(spokenRoomSw('Triage desk 1')).toBe('dawati la vipimo namba moja');
    expect(spokenRoomSw('Pharmacy window')).toBe('dirisha la dawa');
    expect(spokenRoomSw('Laboratory')).toBe('maabara');
    expect(spokenRoomSw('Room 12')).toBe('chumba namba moja mbili');
  });

  it('builds both lines for a call', () => {
    expect(announcementLines('A001', 'Consultation room 2')).toEqual({
      en: 'Ticket A zero zero one, consultation room 2',
      sw: 'Tiketi A sifuri sifuri moja, chumba cha daktari namba mbili',
    });
    expect(announcementLines('A014', null)).toEqual({ en: 'Ticket A zero one four', sw: 'Tiketi A sifuri moja nne' });
  });
});
