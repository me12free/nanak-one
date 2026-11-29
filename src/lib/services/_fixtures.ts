import type {
  IdPlan,
  LinkItem,
  OrderDetail,
  PatientDetail,
  StructuredSummary,
  WardBoard,
  WardListItem,
} from '@/lib/contracts';

// Temporary typed fixtures used by service stubs until the DB-backed versions land.
const W1 = '00000000-0000-4000-8000-000000000001';
const P1 = '00000000-0000-4000-8000-000000000101';
const P2 = '00000000-0000-4000-8000-000000000102';
const R1 = '00000000-0000-4000-8000-000000000201';
const O1 = '00000000-0000-4000-8000-000000000301';
const L1 = '00000000-0000-4000-8000-000000000401';
const now = new Date('2026-11-29T00:00:00+03:00').toISOString();

export const fxWards: WardListItem[] = [{ id: W1, code: 'MW2', name: 'Medical Ward 2', occupiedBeds: 2, alertCount: 2, dueOrders: 2 }];

export const fxBoard: WardBoard = {
  ward: { id: W1, code: 'MW2', name: 'Medical Ward 2' },
  beds: [
    {
      bedLabel: '3',
      admissionId: '00000000-0000-4000-8000-000000000501',
      admittedAt: now,
      patient: {
        id: P1,
        displayName: 'Mohammed Ali',
        initials: 'MA',
        hasPhoto: true,
        mrnTail: '0311',
        ageYears: 44,
        ageBand: 'adult',
        sex: 'male',
        primaryDiagnosis: 'Malaria',
        idFlags: [],
        isTemporary: false,
      },
      nameAlert: { groupId: 'g1', reason: 'sounds_alike', others: [{ patientId: P2, displayName: 'Mohamed Aly', bedLabel: '9' }] },
      pendingReviewCount: 1,
      dueOrderCount: 1,
      openFlagCount: 0,
    },
    {
      bedLabel: '9',
      admissionId: '00000000-0000-4000-8000-000000000502',
      admittedAt: now,
      patient: {
        id: P2,
        displayName: 'Mohamed Aly',
        initials: 'MA',
        hasPhoto: true,
        mrnTail: '0417',
        ageYears: 58,
        ageBand: 'adult',
        sex: 'male',
        primaryDiagnosis: 'Type 2 diabetes',
        idFlags: [],
        isTemporary: false,
      },
      nameAlert: { groupId: 'g1', reason: 'sounds_alike', others: [{ patientId: P1, displayName: 'Mohammed Ali', bedLabel: '3' }] },
      pendingReviewCount: 0,
      dueOrderCount: 1,
      openFlagCount: 0,
    },
  ],
};

export const fxPatient: PatientDetail = {
  id: P1,
  mrn: 'DEMO-000311',
  givenName: 'Mohammed',
  middleNames: null,
  familyName: 'Ali',
  otherNames: [],
  displayName: 'Mohammed Ali',
  dob: '1982-03-14',
  dobPrecision: 'day',
  ageYears: 44,
  ageBand: 'adult',
  sex: 'male',
  isTemporary: false,
  phoneMasked: '07** *** 012',
  nationalIdMasked: '****0311',
  shaMasked: null,
  admission: {
    id: '00000000-0000-4000-8000-000000000501',
    wardId: W1,
    wardCode: 'MW2',
    wardName: 'Medical Ward 2',
    bedLabel: '3',
    admittedAt: now,
    attending: 'Dr Demo Otieno',
    primaryDiagnosis: 'Malaria',
  },
  nameAlert: fxBoard.beds[0].nameAlert,
  idProfile: { flags: [], guardians: [] },
  hasPhoto: true,
  wristband: { issuedAt: now },
  verification: null,
  verificationRequired: true,
};

export const fxPlan: IdPlan = {
  version: 'p1',
  ageBand: 'adult',
  context: 'med_admin',
  requiredPasses: 2,
  methods: [
    { method: 'patient_states_name_dob', why: 'Ask the patient to say their full name and date of birth.' },
    { method: 'id_document', why: 'National ID on file.' },
    { method: 'photo_compare', why: 'Photo on file.' },
  ],
  excluded: [],
  unavailable: [{ method: 'biometric', why: 'Not available on this system: no certified biometric engine is connected. Compare the photo on file instead.' }],
  enoughMethods: true,
  overrideExpected: false,
  overrideAllowed: true,
  notes: ['Two checks are needed before giving medication.'],
  risk: { level: 'high', reasons: ['medication'] },
  supportOnly: ['biometric'],
};

export const fxSummary: StructuredSummary = {
  patientId: P1,
  generatedAt: now,
  photo: true,
  allergies: [],
  problems: [{ text: 'Malaria (B54)', sourceRecordIds: [R1], at: now }],
  medications: [{ text: 'Artemether-lumefantrine 80/480 mg oral twice daily', sourceRecordIds: [R1], at: now }],
  results: [
    {
      text: 'Malaria RDT positive',
      code: 'MALARIA_RDT',
      testName: 'Malaria RDT',
      value: 'Positive',
      unit: null,
      flag: 'POS',
      previous: [],
      sourceRecordIds: [R1],
      at: now,
    },
  ],
  events: [{ text: 'Admitted to Medical Ward 2, bed 3', sourceRecordIds: [R1], at: now }],
  orders: [
    { id: O1, kind: 'medication', display: 'Insulin soluble 10 units SC', status: 'active', dueAt: now, text: 'Insulin soluble 10 units SC', sourceRecordIds: [R1], at: now },
  ],
  contradictions: [],
  recordCount: 1,
  sourceRecordIds: [R1],
};

export const fxLink: LinkItem = {
  id: L1,
  status: 'candidate',
  score: 72,
  band: 'strong',
  version: 1,
  features: [
    { key: 'name', outcome: 'match', points: 28, detail: 'Same names, different order' },
    { key: 'dob', outcome: 'partial', points: 12, detail: 'Day and month swapped' },
  ],
  conflicts: [],
  engineVersion: 'm1',
  method: 'engine',
  suggestedAt: now,
  suggestedBy: null,
  decidedAt: null,
  decidedBy: null,
  decisionReason: null,
  undoneAt: null,
  undoReason: null,
  sourceRecord: {
    id: R1,
    origin: 'lab',
    originRef: 'LAB-DEMO-0001',
    title: 'Full blood count',
    recordedAt: now,
    rawName: 'Wanjiku Mary Kamau',
    rawDob: '04/03/1990',
    dobPrecision: 'day',
    sex: 'female',
    phoneMasked: null,
    nationalIdMasked: null,
    shaMasked: null,
  },
  patient: {
    id: P2,
    mrn: 'DEMO-000512',
    displayName: 'Mary Wanjiku Kamau',
    dob: '1990-04-03',
    dobPrecision: 'day',
    sex: 'female',
    wardBed: 'Ward 4, bed 2',
    phoneMasked: null,
    nationalIdMasked: null,
    shaMasked: null,
    hasPhoto: false,
  },
};

export const fxOrder: OrderDetail = {
  id: O1,
  kind: 'medication',
  code: 'INSULIN_SOLUBLE',
  display: 'Insulin soluble',
  dose: '10 units',
  route: 'SC',
  frequency: 'before meals',
  orderedAt: now,
  dueAt: now,
  status: 'active',
  patient: { id: P1, displayName: 'Mohammed Ali', bedLabel: '3', mrnTail: '0311' },
  identityUnresolved: false,
  indicationText: null,
  orderedByName: 'Dr Demo Otieno',
  sourceRecordId: R1,
  lastRun: null,
  actions: [],
};
