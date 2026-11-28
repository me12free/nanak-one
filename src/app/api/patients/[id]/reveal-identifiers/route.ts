import { IdParams, RevealInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { revealIdentifiers } from '@/lib/services/patients';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('identifiers.reveal');
  const { id } = await parseParams(ctx.params, IdParams);
  const input = await parseBody(req, RevealInput);
  return json(await revealIdentifiers(s, id, input));
});
