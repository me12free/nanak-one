import { CreateTicketInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { createTicket } from '@/lib/services/queues';

export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  const input = await parseBody(req, CreateTicketInput);
  return json(await createTicket(s, servicePoint, input), 201);
});
