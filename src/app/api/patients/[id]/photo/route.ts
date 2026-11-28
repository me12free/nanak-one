import { IdParams, PhotoUploadInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { getPhoto, uploadPhoto } from '@/lib/services/photos';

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
  return json(await uploadPhoto(s, id, input), 201);
});
