import { z } from 'zod';
import { ConditionCategory, GuardianRelation, IdFlag, ObsFlag, OrderKind, Origin, PhotoMime, Sex } from './enums';

const Iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date');
const Text = (max: number) => z.string().trim().min(1).max(max);
const Opt = (max: number) => z.string().trim().max(max).optional();

/**
 * Canonical HMIS record format (architecture 6c). The json adapter reads an array of these
 * (or {records: [...]}); the csv adapter maps columns onto the same shape.
 */
export const SourceRecordInput = z
  .object({
    origin: Origin,
    originRef: Text(120),
    title: Text(200),
    recordedAt: Iso,
    identity: z
      .object({
        rawName: Text(200),
        rawDob: Opt(40),
        rawSex: Sex.optional(),
        phone: Opt(30),
        nationalId: Opt(30),
        shaNumber: Opt(30),
        mrn: Opt(40),
        givenName: Opt(80),
        middleNames: Opt(120),
        familyName: Opt(80),
        otherNames: z.array(Text(80)).max(5).optional(),
        isTemporary: z.boolean().optional(),
      })
      .strict(),
    clinical: z
      .object({
        observations: z
          .array(
            z
              .object({
                code: Text(40),
                rawName: Text(120),
                valueNum: z.number().finite().optional(),
                valueText: Opt(200),
                unit: Opt(30),
                refLow: z.number().finite().optional(),
                refHigh: z.number().finite().optional(),
                flag: ObsFlag.optional(),
                effectiveAt: Iso,
              })
              .strict(),
          )
          .max(200)
          .optional(),
        conditions: z
          .array(
            z
              .object({
                category: ConditionCategory,
                code: Opt(40),
                text: Text(300),
                clinicalStatus: Opt(30),
                onset: Opt(10),
              })
              .strict(),
          )
          .max(100)
          .optional(),
        medications: z
          .array(
            z
              .object({
                drug: Text(120),
                drugCode: Opt(60),
                dose: Opt(60),
                route: Opt(30),
                frequency: Opt(60),
                status: Opt(30),
                startDate: Opt(10),
                endDate: Opt(10),
              })
              .strict(),
          )
          .max(100)
          .optional(),
        notes: z.array(z.object({ kind: Text(40), text: Text(4000) }).strict()).max(50).optional(),
        order: z
          .object({
            kind: OrderKind,
            code: Text(60),
            display: Text(200),
            dose: Opt(60),
            route: Opt(30),
            frequency: Opt(60),
            indicationText: Opt(300),
            orderedByName: Opt(120),
            orderedAt: Iso,
            dueAt: Iso.optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    admission: z
      .object({
        wardCode: Text(20),
        bedLabel: Text(20),
        admittedAt: Iso,
        attending: Opt(120),
        primaryDiagnosis: Opt(200),
        dischargedAt: Iso.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SourceRecordInput = z.infer<typeof SourceRecordInput>;

export type AdapterRow = SourceRecordInput | { error: string; line: number };

/**
 * Seed-only extras that do not come from the HMIS feed: wards, identity profiles, guardians,
 * photos, wristbands and the link decisions a records clerk makes during the demo history.
 * Everything is keyed by MRN or (origin, originRef) so fixtures stay free of uuids.
 */
export const SeedExtras = z
  .object({
    wards: z.array(z.object({ code: Text(20), name: Text(80) }).strict()),
    profiles: z.array(z.object({ mrn: Text(40), flags: z.array(IdFlag) }).strict()).default([]),
    guardians: z
      .array(
        z
          .object({
            mrn: Text(40),
            guardianName: Text(120),
            relation: GuardianRelation,
            guardianMrn: Opt(40),
            phone: Opt(30),
            isPrimary: z.boolean().default(false),
          })
          .strict(),
      )
      .default([]),
    photos: z.array(z.object({ mrn: Text(40), file: Text(200), mime: PhotoMime }).strict()).default([]),
    wristbands: z.array(z.object({ mrn: Text(40), revokedReprints: z.number().int().min(0).max(3).default(0) }).strict()).default([]),
    confirmLinks: z.array(z.object({ origin: Origin, originRef: Text(120), mrn: Text(40) }).strict()).default([]),
    queue: z
      .array(z.object({ servicePoint: z.string().regex(/^[A-Z0-9-]{2,20}$/), mrn: Text(40) }).strict())
      .default([]),
  })
  .strict();
export type SeedExtras = z.infer<typeof SeedExtras>;
export type SeedExtrasInput = z.input<typeof SeedExtras>;
