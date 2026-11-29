import { DisplayModeInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { setDisplayMode } from '@/lib/services/visits';

// Records clerks and administrators both hold monitoring.view; the service narrows it to those two roles.
export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('monitoring.view');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  const input = await parseBody(req, DisplayModeInput);
  return json(await setDisplayMode(s, servicePoint, input.mode));
});
