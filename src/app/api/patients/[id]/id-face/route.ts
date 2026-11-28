import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { FACE_BODY_MAX, IdCardFaceInput } from '@/lib/face/contracts';
import { verifyIdCardFace } from '@/lib/services/face';

export const runtime = 'nodejs';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identity.verify');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, IdCardFaceInput, FACE_BODY_MAX);
  return json(await verifyIdCardFace(s, id, input), 201);
});
