import { describe, expect, it } from 'vitest';
import {
  buildTokenFreq,
  explainPair,
  nameAlertGroups,
  nameSimilarity,
  normalizeName,
  parseDob,
  scorePair,
  type IdentityInput,
} from '../../src/lib/matching';

const person = (over: Partial<IdentityInput> & { name: string }): IdentityInput => ({
  id: over.id ?? 'p',
  dobPrecision: 'day',
  sex: 'unknown',
  ...over,
});

const feature = (r: { features: { key: string; points: number }[] }, key: string) =>
  r.features.find((f) => f.key === key)!;

describe('normalizeName', () => {
  it('lowercases, strips punctuation, diacritics and honorifics, sorts tokens', () => {
    expect(normalizeName('Mrs. MARY  Wanjiku-Kamau').nameSearch).toBe('kamau mary wanjiku');
    expect(normalizeName('Zoë Akinyi').tokens).toEqual(['akinyi', 'zoe']);
  });
  it('maps known spelling variants to one form', () => {
    expect(normalizeName('Mohammed Ali').nameSearch).toBe(normalizeName('Muhammad Aly').nameSearch);
    expect(normalizeName('Mohamed Ali').nameSearch).toBe('ali mohamed');
  });
  it('marks baby-of names without treating them as the mother', () => {
    expect(normalizeName('Baby of Mary Wanjiku Kamau').nameSearch).toBe('babyof kamau mary wanjiku');
    expect(normalizeName('B/O Amina Yusuf').nameSearch).toBe('babyof amina yusuf');
  });
  it('produces phonetic codes', () => {
    expect(normalizeName('Mohammed').phonetic).toEqual(normalizeName('Muhammad').phonetic);
  });
});

describe('parseDob', () => {
  const now = new Date('2026-11-28T00:00:00Z');
  it.each([
    ['1980-03-04', '1980-03-04', 'day', false],
    ['04/03/1980', '1980-03-04', 'day', false],
    ['1980', '1980-01-01', 'year', true],
    ['01/01/1963', '1963-01-01', 'day', true],
    ['1963-07-01', '1963-07-01', 'day', true],
    ['03/1990', '1990-03-01', 'month', false],
    ['45 years', '1981-01-01', 'year', true],
    ['31/02/1990', null, 'unknown', false],
    ['', null, 'unknown', false],
    ['not a date', null, 'unknown', false],
  ])('%s', (raw, date, precision, estimated) => {
    expect(parseDob(raw, now)).toEqual({ date, precision, estimated });
  });
});

describe('nameSimilarity', () => {
  it('golden: name order swap is the same name', () => {
    expect(nameSimilarity('Wanjiku Mary Kamau', 'Mary Wanjiku Kamau')).toBe(1);
    expect(nameSimilarity('Gurpreet Kaur', 'Kaur Gurpreet')).toBe(1);
  });
  it('golden: Mohammed Ali vs Mohamed Aly vs Muhammad Ali', () => {
    expect(nameSimilarity('Mohammed Ali', 'Mohamed Aly')).toBe(1);
    expect(nameSimilarity('Mohammed Ali', 'Muhammad Ali')).toBe(1);
  });
  it('golden: Achieng vs Akinyi must not match', () => {
    expect(nameSimilarity('Achieng', 'Akinyi')).toBeLessThan(0.8);
    expect(nameSimilarity('Mary Achieng', 'Mary Akinyi')).toBeLessThan(0.8);
  });
  it('Wanjiku vs Wanjiru are different names despite close spelling', () => {
    const plain = nameSimilarity('Wanjiku', 'Wanjiru');
    expect(plain).toBeLessThanOrEqual(0.5);
    expect(nameSimilarity('Grace Wanjiku Kamau', 'Grace Wanjiru Kamau')).toBeLessThan(0.95);
  });
  it('dropped middle name scores high but below a full match', () => {
    const s = nameSimilarity('John Otieno Ochieng', 'John Ochieng');
    expect(s).toBeGreaterThanOrEqual(0.88);
    expect(s).toBeLessThan(1);
  });
  it('subset with order swap: Mary Wanjiku Njoroge vs Wanjiku Mary', () => {
    expect(nameSimilarity('Mary Wanjiku Njoroge', 'Wanjiku Mary')).toBeGreaterThanOrEqual(0.88);
  });
  it('lab typo Otiyeno Brian vs Brian Otieno', () => {
    expect(nameSimilarity('Otiyeno Brian', 'Brian Otieno')).toBe(1);
    expect(nameSimilarity('Brain Otieno', 'Brian Otieno')).toBeGreaterThanOrEqual(0.88);
  });
  it('initials pair with a full given name', () => {
    expect(nameSimilarity('G. Kaur', 'Gurpreet Kaur')).toBeGreaterThanOrEqual(0.88);
  });
  it('Kaur and Singh carry little weight: shared Kaur alone is not a match', () => {
    expect(nameSimilarity('Harpreet Kaur', 'Gurpreet Kaur')).toBeLessThan(0.8);
    expect(nameSimilarity('Jaspal Kaur', 'Gurpreet Kaur')).toBeLessThan(0.8);
    expect(nameSimilarity('Harjit Singh', 'Amarjit Singh')).toBeLessThan(0.88);
  });
  it('rarity weights also come from the token frequency table', () => {
    const names = Array.from({ length: 40 }, (_, i) => (i < 8 ? `Person${'abcdefgh'[i]} Sandhu` : `Other${i} Name${i}`));
    const ctx = buildTokenFreq(names);
    const withCtx = nameSimilarity('Jaspreet Sandhu', 'Manpreet Sandhu', ctx);
    const without = nameSimilarity('Jaspreet Sandhu', 'Manpreet Sandhu');
    expect(withCtx).toBeLessThan(without);
  });
  it('mother and baby-of names are not treated as the same name', () => {
    expect(nameSimilarity('Baby of Mary Wanjiku Kamau', 'Mary Wanjiku Kamau')).toBeLessThan(0.85);
  });
  it('uses other names (married name)', () => {
    expect(nameSimilarity('Jane Wairimu Kamau', 'Jane Wairimu Mwangi', undefined, { bOthers: ['Jane Wairimu Kamau'] })).toBe(1);
  });
});

describe('scorePair', () => {
  it('golden: order swap + same DOB + same SHA is strong', () => {
    const r = scorePair(
      person({ name: 'Wanjiku Mary Kamau', dob: '1990-05-12', shaBidx: 'sha1', sex: 'female' }),
      person({ id: 'P1', name: 'Mary Wanjiku Kamau', dob: '1990-05-12', shaBidx: 'sha1', sex: 'female' }),
    );
    expect(r?.band).toBe('strong');
    expect(r?.patientId).toBe('P1');
    expect(r?.score).toBe(35 + 28 + 5 + 22 + 3);
    expect(r?.engineVersion).toBe('m1');
  });
  it('golden: DOB day and month transposed', () => {
    const r = scorePair(
      person({ name: 'Wanjiku Mary Kamau', dob: '1990-04-03', sex: 'female' }),
      person({ name: 'Mary Wanjiku Kamau', dob: '1990-03-04', sex: 'female' }),
    )!;
    expect(feature(r, 'dob').points).toBe(12);
    expect(r.band).toBe('possible');
  });
  it('golden: year-only DOB gets year credit only', () => {
    const r = explainPair(
      person({ name: 'Harjit Singh', dob: '1963-01-01', dobPrecision: 'year' }),
      person({ name: 'Harjit Singh', dob: '1963-06-14' }),
    );
    expect(feature(r, 'dob').points).toBe(5);
  });
  it('1 Jan placeholder DOB is treated as estimated, not exact', () => {
    const r = explainPair(
      person({ name: 'Harjit Singh', dob: '1963-01-01' }),
      person({ name: 'Harjit Singh', dob: '1963-01-01' }),
    );
    expect(feature(r, 'dob').points).toBe(5);
    const r2 = explainPair(person({ name: 'A B', dob: '1963-01-01' }), person({ name: 'A B', dob: '1964-03-02' }));
    expect(feature(r2, 'dob').points).toBe(5);
  });
  it('golden: same name with a different national ID is a conflict', () => {
    const r = explainPair(
      person({ name: 'Grace Wanjiku Kamau', nationalIdBidx: 'id-a', dob: '1986-02-02', sex: 'female' }),
      person({ name: 'Grace Wanjiku Kamau', nationalIdBidx: 'id-b', dob: '1985-09-09', sex: 'female' }),
    );
    expect(r.conflicts).toContain('same_name_different_id');
    expect(scorePair(
      person({ name: 'Grace Wanjiku Kamau', nationalIdBidx: 'id-a', dob: '1986-02-02', sex: 'female' }),
      person({ name: 'Grace Wanjiku Kamau', nationalIdBidx: 'id-b', dob: '1985-09-09', sex: 'female' }),
    )).toBeNull();
  });
  it('same national ID but a different name is never suggested', () => {
    const rec = person({ name: 'John Kamau', nationalIdBidx: 'same' });
    const pat = person({ name: 'Samuel Ouma', nationalIdBidx: 'same' });
    expect(explainPair(rec, pat).conflicts).toContain('same_id_different_name');
    expect(scorePair(rec, pat)).toBeNull();
  });
  it('golden: shared family phone alone does not link mother and daughter', () => {
    const r = scorePair(
      person({ name: 'Fatuma Abdi', dob: '2000-04-10', phoneBidx: 'ph1', sex: 'female' }),
      person({ name: 'Fatuma Abdi', dob: '1968-08-21', phoneBidx: 'ph1', sex: 'female' }),
    );
    expect(r).toBeNull();
  });
  it('golden: Kaur rarity; two different Kaur women with a shared phone are not suggested', () => {
    const r = scorePair(
      person({ name: 'Harpreet Kaur', dob: '1945-03-03', phoneBidx: 'ph2', sex: 'female' }),
      person({ name: 'Gurpreet Kaur', dob: '1992-03-03', phoneBidx: 'ph2', sex: 'female' }),
    );
    expect(r).toBeNull();
  });
  it('two Gurpreet Kaur, 34 and 71: same name but never linked', () => {
    const r = explainPair(
      person({ name: 'Gurpreet Kaur', dob: '1992-06-01', sex: 'female' }),
      person({ name: 'Gurpreet Kaur', dob: '1955-02-17', sex: 'female' }),
    );
    expect(r.conflicts).toContain('dob_far');
    expect(r.score).toBeLessThan(35);
  });
  it('Muslim spelling variant with same DOB is suggested; strong needs an identifier too', () => {
    const r = scorePair(
      person({ name: 'Muhamed Ali Hasan', dob: '1974-09-30', sex: 'male' }),
      person({ name: 'Mohammed Ali Hassan', dob: '1974-09-30', sex: 'male' }),
    );
    expect(r?.band).toBe('possible');
    expect(r?.score).toBe(58);
  });
  it('sex mismatch is a conflict', () => {
    const r = explainPair(person({ name: 'Ali Mohamed', sex: 'male' }), person({ name: 'Ali Mohamed', sex: 'female' }));
    expect(r.conflicts).toContain('sex_mismatch');
    expect(feature(r, 'sex').points).toBe(-12);
  });
  it('Christian vs vernacular name with the same national ID is a strong candidate', () => {
    const r = scorePair(
      person({ name: 'Kiprotich Cheruiyot', nationalIdBidx: 'nid7', sex: 'male' }),
      person({ name: 'Peter Kiprotich Cheruiyot', nationalIdBidx: 'nid7', sex: 'male', dob: '1979-01-15' }),
    );
    expect(r?.band).toBe('strong');
  });
  it('twins Kevin and Kelvin Omondi with the same DOB and phone are not linked', () => {
    const r = scorePair(
      person({ name: 'Kevin Omondi', dob: '2019-08-14', phoneBidx: 'ph9', sex: 'male' }),
      person({ name: 'Kelvin Omondi', dob: '2019-08-14', phoneBidx: 'ph9', sex: 'male' }),
    );
    expect(r === null || r.band === 'possible').toBe(true);
    expect(explainPair(
      person({ name: 'Kevin Omondi', dob: '2019-08-14', phoneBidx: 'ph9', sex: 'male' }),
      person({ name: 'Kelvin Omondi', dob: '2019-08-14', phoneBidx: 'ph9', sex: 'male' }),
    ).score).toBeLessThan(60);
  });
  it('score is clamped to 0..100', () => {
    const r = explainPair(
      person({ name: 'Aaa Bbb', nationalIdBidx: 'x', shaBidx: 'y', dob: '1950-01-02', sex: 'male' }),
      person({ name: 'Ccc Ddd', nationalIdBidx: 'z', shaBidx: 'w', dob: '2010-05-05', sex: 'female' }),
    );
    expect(r.score).toBe(0);
  });
  it('golden: determinism', () => {
    const a = person({ name: 'Mary Wanjiku Njoroge', dob: '1991-11-02', shaBidx: 's', phoneBidx: 'p', sex: 'female' });
    const b = person({ id: 'Q', name: 'Wanjiku Mary', dob: '1991-11-02', shaBidx: 's', sex: 'female' });
    const runs = Array.from({ length: 5 }, () => JSON.stringify(scorePair(a, b)));
    expect(new Set(runs).size).toBe(1);
    expect(scorePair(a, b)?.band).toBe('strong');
  });
});

describe('nameAlertGroups', () => {
  const ward = [
    { id: 'p01', name: 'Mohammed Ali', dob: '1971-02-03', sex: 'male' as const },
    { id: 'p02', name: 'Muhammad Ali', dob: '1958-10-11', sex: 'male' as const },
    { id: 'p03', name: 'Gurpreet Kaur', dob: '1992-06-01', sex: 'female' as const },
    { id: 'p04', name: 'Gurpreet Kaur', dob: '1955-02-17', sex: 'female' as const },
    { id: 'p05', name: 'Harpreet Kaur', dob: '1945-03-03', sex: 'female' as const },
    { id: 'p06', name: 'Kevin Omondi', dob: '2019-08-14', sex: 'male' as const },
    { id: 'p07', name: 'Kelvin Omondi', dob: '2019-08-14', sex: 'male' as const },
    { id: 'p08', name: 'Peter Kiprotich', dob: '1979-01-15', sex: 'male' as const },
    { id: 'p09', name: 'Mary Wanjiku Kamau', dob: '1990-05-12', sex: 'female' as const },
    { id: 'p10', name: 'Baby of Mary Wanjiku Kamau', dob: '2026-11-25', sex: 'female' as const },
    { id: 'p11', name: 'Grace Wanjiku Kamau', dob: '1986-02-02', sex: 'female' as const },
    { id: 'p12', name: 'Grace Wanjiru Kamau', dob: '1985-09-09', sex: 'female' as const },
  ];
  const groups = nameAlertGroups(ward);

  it('Mohammed Ali and Muhammad Ali alert as sounds alike', () => {
    expect(groups.get('p01')).toEqual({ groupId: 'na-p01', reason: 'sounds_alike', others: ['p02'] });
    expect(groups.get('p02')?.others).toEqual(['p01']);
  });
  it('two Gurpreet Kaur alert as same name, Harpreet Kaur does not join', () => {
    expect(groups.get('p03')?.reason).toBe('same_name');
    expect(groups.get('p03')?.others).toEqual(['p04']);
    expect(groups.has('p05')).toBe(false);
  });
  it('twins Kevin and Kelvin alert', () => {
    expect(groups.get('p06')?.others).toEqual(['p07']);
  });
  it('mother and baby-of are not a name alert', () => {
    expect(groups.has('p09')).toBe(false);
    expect(groups.has('p10')).toBe(false);
  });
  it('Grace Wanjiku and Grace Wanjiru Kamau alert (clash, not duplicate)', () => {
    expect(groups.get('p11')?.others).toEqual(['p12']);
  });
  it('unrelated patients have no alert', () => {
    expect(groups.has('p08')).toBe(false);
  });
  it('is independent of input order', () => {
    const rev = nameAlertGroups([...ward].reverse());
    expect([...rev.entries()].sort()).toEqual([...groups.entries()].sort());
  });
});
