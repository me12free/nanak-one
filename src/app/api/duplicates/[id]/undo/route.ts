import { DuplicateDecisionInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { undoDuplicateDecision } from '@/lib/services/duplicates';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('duplicate.decide');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, DuplicateDecisionInput);
  return json(await undoDuplicateDecision(s, id, input));
});
