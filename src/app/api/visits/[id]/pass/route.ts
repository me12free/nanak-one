import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { assertMutationOrigin, handle, json, parseParams } from '@/lib/http/route';
import { sendVisitPass } from '@/lib/services/visitPass';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('patient.search');
  assertMutationOrigin(req);
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await sendVisitPass(s, id), 201);
});
