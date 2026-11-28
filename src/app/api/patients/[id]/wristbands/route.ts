import { IdParams, WristbandInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { issueWristband } from '@/lib/services/wristbands';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('wristband.issue');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, WristbandInput);
  return json(await issueWristband(s, id, input), 201);
});
