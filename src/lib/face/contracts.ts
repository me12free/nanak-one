import { z } from 'zod';

const Jpeg = z.string().min(100).max(400_000).regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const FaceVerifyInput = z.object({ frames: z.array(Jpeg).length(3) }).strict();
export type FaceVerifyInput = z.infer<typeof FaceVerifyInput>;

export const IdCardFaceInput = z.object({ image: Jpeg }).strict();
export type IdCardFaceInput = z.infer<typeof IdCardFaceInput>;

export const FACE_OUTCOMES = ['match', 'no_match', 'inconclusive', 'unavailable'] as const;
export const FACE_REASONS = ['no_face', 'several_faces', 'too_small', 'low_score', 'blurry', 'turned', 'not_enrolled', 'models_missing', 'grey_zone', 'replay_suspected', 'busy'] as const;
export type FaceReason = (typeof FACE_REASONS)[number];

export const FaceCheckOutput = z.object({
  checkId: z.string().nullable(),
  outcome: z.enum(FACE_OUTCOMES),
  advisory: z.boolean(),
  reason: z.enum(FACE_REASONS).nullable(),
  comparedWith: z.enum(['photo_on_file', 'live_capture']).nullable(),
});
export type FaceCheckOutput = z.infer<typeof FaceCheckOutput>;

export const FACE_BODY_MAX = 1_250_000;
