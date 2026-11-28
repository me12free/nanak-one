import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { FACE_BODY_MAX, FaceVerifyInput } from '@/lib/face/contracts';
import { verifyFace } from '@/lib/services/face';

export const runtime = 'nodejs';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, FaceVerifyInput, FACE_BODY_MAX);
  return json(await verifyFace(s, id, input), 201);
});
