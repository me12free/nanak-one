import { CreateTicketInput, ServicePointParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { HttpError } from '@/lib/http/errors';
import { db } from '@/lib/db/client';
import { createTicket, pointOf } from '@/lib/services/queues';
import { startVisit } from '@/lib/services/visits';

// Stage points belong to the visit flow: arriving at Registration opens today's visit; later stages are reached from the previous one.
export const POST = handle(async (req, ctx: { params: Promise<{ servicePoint: string }> }) => {
  const s = await guard('queue.call');
  const { servicePoint } = await parseParams(ctx.params, ServicePointParams);
  const input = await parseBody(req, CreateTicketInput);
  const point = await pointOf(db(), servicePoint);
  if (point?.stage === 'registration') return json((await startVisit(s, { patientId: input.patientId })).ticket, 201);
  if (point?.stage) throw new HttpError(409, 'invalid_state', 'Patients reach this stage from the previous one. Start the visit at Registration.');
  return json(await createTicket(s, servicePoint, input), 201);
});
