import { IdParams, PhotoUploadInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { z } from 'zod';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { getPhoto, uploadPhoto } from '@/lib/services/photos';
import { enrolFromPhoto, removePhotoAndFace } from '@/lib/services/face';
import { db } from '@/lib/db/client';

export const GET = handle(async (_req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('photo.view');
  const { id } = await parseParams(ctx.params, IdParams);
  const photo = await getPhoto(s, id);
  return new Response(Buffer.from(photo.bytes), {
    status: 200,
    headers: { 'Content-Type': photo.mime, 'Cache-Control': 'no-store', 'Content-Disposition': 'inline' },
  });
});

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('photo.capture');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, PhotoUploadInput, 450 * 1024);
  const out = await uploadPhoto(s, id, input);
  await enrolFromPhoto(db(), id, { userId: s.userId, role: s.role, requestId: s.requestId });
  return json(out, 201);
});

const RemovePhotoInput = z.object({ reason: z.string().trim().min(10).max(300) }).strict();

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('photo.capture');
  const { id } = await parseParams(ctx.params, IdParams);
  const { reason } = await parseBody(req, RemovePhotoInput);
  return json(await removePhotoAndFace(s, id, reason));
});
