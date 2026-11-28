import { WristbandPayloadParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams } from '@/lib/http/route';
import { resolveWristband } from '@/lib/services/wristbands';

export const GET = handle(async (_req, ctx: { params: Promise<{ token: string }> }) => {
  const s = await guard('patient.search');
  const { token } = await parseParams(ctx.params, WristbandPayloadParams);
  return json(await resolveWristband(s, token));
});
