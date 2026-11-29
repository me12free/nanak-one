import type { PhotoUploadInput } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac';
import { decrypt, encrypt, sha256 } from '@/lib/crypto';
import { HttpError } from '@/lib/http/errors';
import { notFound } from './_shared';

export const MAX_PHOTO_BYTES = 307_200;

export function magicMatches(bytes: Buffer, mime: PhotoUploadInput['mime']): boolean {
  if (mime === 'image/jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') return bytes.length > 4 && bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return bytes.length > 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
}

export async function getPhoto(s: Session, patientId: string): Promise<{ bytes: Uint8Array; mime: string }> {
  assertCan(s, 'photo.view');
  const sql = db();
  const [row] = await sql<{ id: string; image_enc: Buffer; mime: string }[]>`
    SELECT id, image_enc, mime FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL`;
  if (!row) notFound('No photo on file.');
  const bytes = decrypt(row.image_enc, 'photo');
  await sql.begin(async (tx) => {
    const [seen] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
      WHERE action = 'photo.view' AND actor_user_id = ${s.userId} AND patient_id = ${patientId}
        AND at > now() - interval '10 minutes'`;
    if (seen.n > 0) return;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'photo.view',
      entityType: 'patient_photo',
      entityId: row.id,
      patientId,
    });
  });
  return { bytes: new Uint8Array(bytes), mime: row.mime };
}

export async function uploadPhoto(s: Session, patientId: string, input: PhotoUploadInput): Promise<{ photoId: string }> {
  assertCan(s, 'photo.capture');
  const bytes = Buffer.from(input.dataBase64, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'payload_too_large', 'Photo is too large. Use a smaller image.');
  if (!magicMatches(bytes, input.mime)) throw new HttpError(400, 'validation_error', 'The file is not a valid image of the stated type.');
  const enc = encrypt(bytes, 'photo');
  const digest = sha256(bytes);
  return db().begin(async (tx) => {
    const [p] = await tx<{ id: string; no_photo: boolean }[]>`
      SELECT id, EXISTS (SELECT 1 FROM patient_id_profiles WHERE patient_id = ${patientId} AND 'prefers_no_photo' = ANY(flags)) AS no_photo
      FROM patients WHERE id = ${patientId}`;
    if (!p) notFound('Patient not found.');
    if (p.no_photo) throw new HttpError(409, 'invalid_state', 'The patient prefers no photo. Change the identity needs first, with the patient\'s consent.');
    await tx`UPDATE patient_photos SET retired_at = now() WHERE patient_id = ${patientId} AND retired_at IS NULL`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO patient_photos (patient_id, image_enc, mime, byte_size, sha256, synthetic, consent_recorded, captured_by)
      VALUES (${patientId}, ${enc}, ${input.mime}, ${bytes.length}, ${digest}, false, true, ${s.userId})
      RETURNING id`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'photo.capture',
      entityType: 'patient_photo',
      entityId: row.id,
      patientId,
      details: { photoId: row.id, byteSize: bytes.length },
    });
    return { photoId: row.id };
  });
}
