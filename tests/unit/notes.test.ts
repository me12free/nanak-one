import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { ParseClient } from '../../src/lib/ai';
import { buildNotePayload, draftNote, validateDraft } from '../../src/lib/ai/notes';
import { compareAiCues, mergeCues, ruleCues } from '../../src/lib/notes/cues';
import { mergeAiStates, signProblems, type AiFields } from '../../src/lib/notes/rules';
import { payloadIsIdentifierFree, restoreTokens, scrubTranscript, type NotePatientIdentity, type ScrubContext } from '../../src/lib/notes/scrub';
import { noteText } from '../../src/lib/notes/templates';

const mohamed: NotePatientIdentity = {
  givenName: 'Mohamed',
  middleNames: null,
  familyName: 'Ahmed',
  otherNames: ['Moha'],
  sex: 'male',
  dob: '1958-10-11',
  dobPrecision: 'day',
  ageYears: 68,
};
const knownNames = new Set(['mohamed', 'ahmed', 'gurpreet', 'kaur', 'amina', 'wanjiku', 'otieno', 'grace', 'akinyi']);
const ctx: ScrubContext = { patient: mohamed, knownNames };

const transcript = [
  'Doctor: Good morning Mr Ahmed. Can you confirm your name and date of birth?',
  'Patient: Mohamed Ahmed, born 11 October 1958. My number is 0712 345 678 and my ID number is 23456789.',
  'Doctor: Your file says DEMO-000417, MRN ID-DEMO-1002. Is Amina your wife? Call +254 700 000 002 if worse.',
  'Patient: Ndiyo, Amina ni mke wangu. Nina kifua kinauma tangu jana, na homa.',
  'Doctor: BP 150/90, pulse 96. We will do an ECG and start aspirin 300 mg. Review in 2 days, Dr Otieno will see you.',
].join('\n');

describe('transcript scrubbing (nothing identifying reaches the Claude payload)', () => {
  const { payload, scrubbed } = buildNotePayload('consultation', transcript, ctx);
  const body = JSON.stringify(payload);

  it('removes the patient name, other names, phones, ID numbers and dates of birth', () => {
    for (const leak of ['Mohamed', 'Ahmed', 'Amina', 'Otieno', '0712', '345 678', '23456789', 'DEMO-000417', 'ID-DEMO-1002', '700 000 002', '1958', 'October'])
      expect(body, leak).not.toContain(leak);
    expect(body).toContain('[PATIENT_NAME]');
    expect(body).toMatch(/\[NAME_\d+\]/);
    expect(body).toMatch(/\[PHONE_\d+\]/);
    expect(body).toMatch(/\[ID_\d+\]|\[NUMBER_\d+\]/);
    expect(body).toMatch(/\[DATE_\d+\]/);
  });

  it('keeps clinical content and numbers that are not identifiers', () => {
    for (const keep of ['BP 150/90', 'pulse 96', 'aspirin 300 mg', 'kifua kinauma', 'Review in 2 days']) expect(body).toContain(keep);
    expect(payload.patient).toEqual({ ageBand: '60-69', sex: 'male' });
  });

  it('passes the last-line identifier check, which refuses a raw transcript', () => {
    expect(payloadIsIdentifierFree(body, mohamed)).toBe(true);
    expect(payloadIsIdentifierFree(JSON.stringify({ transcript }), mohamed)).toBe(false);
    expect(payloadIsIdentifierFree('call 0722 111 222', mohamed)).toBe(false);
    expect(payloadIsIdentifierFree('seen on 11/10/1958', mohamed)).toBe(false);
  });

  it('marks whether a spoken date fits the record DOB and can restore tokens locally', () => {
    expect(scrubbed.dates.length).toBeGreaterThan(0);
    expect(scrubbed.dates.every((d) => d.sameAsRecordDob)).toBe(true);
    expect(restoreTokens(scrubbed.text, scrubbed.tokens, 'Mohamed Ahmed')).toContain('0712 345 678');
  });

  it('scrubs names after a title even when not in the index, and keeps the title', () => {
    const s = scrubTranscript('Good morning Mrs Zawadi, how is Bwana Kiprono?', ctx);
    expect(s.text).toContain('Mrs [NAME_1]');
    expect(s.text).toContain('Bwana [NAME_2]');
    expect(s.text).not.toMatch(/Zawadi|Kiprono/);
  });

  it('never calls Claude when AI is off, and refuses to send when a name slips through', async () => {
    const parse = vi.fn();
    const client = { messages: { parse } } as unknown as ParseClient;
    const off = await draftNote('consultation', transcript, ctx, { config: { enabled: false, apiKey: '', model: 'm' }, client });
    expect(off.ok).toBe(false);
    expect(parse).not.toHaveBeenCalled();
    const sent: string[] = [];
    const spy = {
      messages: {
        parse: vi.fn(async (req: { messages: { content: string }[] }) => {
          sent.push(req.messages[0].content);
          return { stop_reason: 'end_turn', parsed_output: { fields: [], identityCues: [] }, usage: { input_tokens: 1, output_tokens: 1 } };
        }),
      },
    } as unknown as ParseClient;
    await draftNote('consultation', transcript, ctx, { config: { enabled: true, apiKey: 'test-key-not-real', model: 'm' }, client: spy, log: () => undefined });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toMatch(/Mohamed|Ahmed|Amina|0712|23456789|DEMO-000417|1958/);
  });
});

describe('AI draft validation', () => {
  const { scrubbed } = buildNotePayload('consultation', transcript, ctx);
  it('keeps grounded fields and drops invented ones', () => {
    const v = validateDraft(
      'consultation',
      {
        fields: [
          { key: 'chiefComplaint', value: 'Chest pain since yesterday with fever', quotes: ['Nina kifua kinauma tangu jana, na homa.'], confidence: 'high' },
          { key: 'plan', value: 'ECG, aspirin 300 mg, review in 2 days', quotes: ['We will do an ECG and start aspirin 300 mg'], confidence: 'high' },
          { key: 'examination', value: 'BP 180/110', quotes: ['BP 150/90'], confidence: 'high' },
          { key: 'assessment', value: 'Myocardial infarction', quotes: ['this quote was never said'], confidence: 'low' },
          { key: 'notAField', value: 'x', quotes: ['pulse 96'], confidence: 'low' },
        ],
        identityCues: [],
      },
      scrubbed.text,
    );
    expect(v.fields.map((f) => f.key)).toEqual(['chiefComplaint', 'plan']);
    expect(v.dropped).toBe(3);
  });
});

describe('identity cues against the verified patient', () => {
  it('flags "Mrs Kaur" for a male patient as a sex and a name cue', () => {
    const cues = ruleCues('Nurse: Mrs Kaur, please sit down. How is the knee today?', mohamed);
    expect(cues.map((c) => c.kind).sort()).toEqual(['name', 'sex']);
  });

  it('flags a DOB, an age and a relative\'s results that do not fit', () => {
    const cues = ruleCues('I was born on 3 March 1990. I am 35 years old. These are my wife\'s results from last week.', mohamed);
    expect(cues.map((c) => c.kind).sort()).toEqual(['age', 'dob', 'third_party']);
  });

  it('flags Kiswahili third-party statements', () => {
    expect(ruleCues('Daktari, haya ni matokeo ya mke wangu.', mohamed).map((c) => c.kind)).toEqual(['third_party']);
  });

  it('raises nothing for a conversation that fits the record', () => {
    expect(ruleCues('Good morning Mr Ahmed. You were born 11 October 1958, so you are 68. Chest pain since yesterday.', mohamed)).toEqual([]);
  });

  it('decides AI cues on the server, against the record, not on the model\'s say-so', () => {
    const s = scrubTranscript('Mrs Kaur says she was born 3 March 1990.', { patient: mohamed, knownNames });
    const restore = (t: string) => restoreTokens(t, s.tokens, 'Mohamed Ahmed');
    const date = s.dates[0].token;
    const cues = compareAiCues(
      [
        { kind: 'sex', statement: 'Mrs [NAME_1]', claimed: 'female' },
        { kind: 'sex', statement: 'x', claimed: 'male' },
        { kind: 'age', statement: 'x', claimed: '67' },
        { kind: 'dob', statement: `born ${date}`, claimed: date },
        { kind: 'name', statement: 'x', claimed: '[PATIENT_NAME]' },
        { kind: 'name', statement: 'Mrs [NAME_1]', claimed: '[NAME_1]' },
      ],
      s,
      mohamed,
      restore,
    );
    expect(cues.map((c) => c.kind)).toEqual(['sex', 'dob', 'name']);
    expect(cues[0].quote).toBe('Mrs Kaur');
    expect(mergeCues(ruleCues('Mrs Kaur', mohamed), cues).filter((c) => c.kind === 'sex')).toHaveLength(1);
  });
});

describe('AI field review and signing rules', () => {
  const stored: AiFields = {
    chiefComplaint: { state: 'ai_draft', original: 'Chest pain', quotes: ['kifua kinauma'], confidence: 'high' },
    plan: { state: 'ai_draft', original: 'ECG', quotes: ['ECG'], confidence: 'high' },
    allergies: { state: 'ai_draft', original: 'None', quotes: ['no allergies'], confidence: 'medium' },
  };
  const fields = { chiefComplaint: 'Chest pain', plan: 'ECG and troponin', allergies: '', assessment: 'Possible ACS' };

  it('the state follows the value: accept, edit and remove cannot be faked', () => {
    const m = mergeAiStates(stored, { chiefComplaint: 'accepted', plan: 'accepted', allergies: 'removed' }, fields);
    expect(m.chiefComplaint.state).toBe('accepted');
    expect(m.plan.state).toBe('edited');
    expect(m.allergies.state).toBe('removed');
    const sneaky = mergeAiStates(stored, { allergies: 'removed' }, { ...fields, allergies: 'None' });
    expect(sneaky.allergies.state).toBe('edited');
    expect(Object.keys(mergeAiStates(stored, {}, fields))).toEqual(Object.keys(stored));
    expect(mergeAiStates(stored, { extra: 'accepted' } as never, fields)).not.toHaveProperty('extra');
  });

  it('blocks signing until every AI field is reviewed, the anchor is filled and the clinician attests', () => {
    const base = { type: 'consultation' as const, status: 'draft', fields, aiFields: stored, attest: false, openIdentityCues: 0, identityAcknowledged: false };
    expect(signProblems(base).map((p) => p.code)).toEqual(['unreviewed_ai_fields', 'attestation_required']);
    const reviewed = mergeAiStates(stored, { chiefComplaint: 'accepted', plan: 'edited', allergies: 'removed' }, fields);
    expect(signProblems({ ...base, aiFields: reviewed, attest: true })).toEqual([]);
    expect(signProblems({ ...base, aiFields: reviewed, attest: true, fields: { ...fields, assessment: '' } }).map((p) => p.code)).toEqual(['anchor_missing']);
    expect(signProblems({ ...base, aiFields: reviewed, attest: true, status: 'signed' }).map((p) => p.code)).toEqual(['not_draft']);
  });

  it('a possible wrong patient must be acknowledged before signing', () => {
    const reviewed = mergeAiStates(stored, { chiefComplaint: 'accepted', plan: 'accepted', allergies: 'removed' }, { ...fields, plan: 'ECG' });
    const n = { type: 'consultation' as const, status: 'draft', fields, aiFields: reviewed, attest: true, openIdentityCues: 2, identityAcknowledged: false };
    expect(signProblems(n).map((p) => p.code)).toEqual(['identity_ack_required']);
    expect(signProblems({ ...n, identityAcknowledged: true })).toEqual([]);
  });

  it('renders the signed text with labels and triage category names', () => {
    expect(noteText('triage', { complaint: 'Fever', vitals: '', triageCategory: 'orange', triageNotes: '' })).toBe(
      'Presenting complaint: Fever\nTriage category: Orange: very urgent, within 10 minutes',
    );
  });
});

describe('synthetic transcript fixtures (e2e/fixtures/notes)', () => {
  const chege: NotePatientIdentity = { givenName: 'Charles', middleNames: null, familyName: 'Chege', otherNames: [], sex: 'male', dob: '1962-05-05', dobPrecision: 'day', ageYears: 64 };
  const read = (f: string) => readFileSync(path.join(__dirname, '../../e2e/fixtures/notes', f), 'utf8');
  const names = new Set([...knownNames, 'charles', 'chege', 'wanjiru']);

  it.each(['consultation-en.txt', 'consultation-sw-en.txt'])('%s: no identifier in the payload and no identity cue', (f) => {
    const text = read(f);
    const body = JSON.stringify(buildNotePayload('consultation', text, { patient: chege, knownNames: names }).payload);
    expect(body).not.toMatch(/Charles|Chege|Wanjiru|0700 000 133|1962|Mei|May 1962/);
    expect(payloadIsIdentifierFree(body, chege)).toBe(true);
    expect(ruleCues(text, chege)).toEqual([]);
  });

  it('the Mrs Kaur conversation raises sex, name and age cues for a male patient aged 64', () => {
    expect([...new Set(ruleCues(read('wrong-patient-mrs-kaur.txt'), chege).map((c) => c.kind))].sort()).toEqual(['age', 'name', 'sex']);
  });
});
