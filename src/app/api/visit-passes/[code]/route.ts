import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { resolveVisitPass } from '@/lib/services/visitPass';

export const GET = handle(async (_req, ctx: { params: Promise<{ code: string }> }) => {
  const s = await guard('patient.search');
  const { code } = await ctx.params;
  return json(await resolveVisitPass(s, decodeURIComponent(code)));
});
