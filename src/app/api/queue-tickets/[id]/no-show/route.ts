import { EmptyInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { closeTicket } from '@/lib/services/queues';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('queue.call');
  const { id } = await parseParams(ctx.params, IdParams);
  await parseBody(req, EmptyInput);
  return json(await closeTicket(s, id, 'no_show'));
});
