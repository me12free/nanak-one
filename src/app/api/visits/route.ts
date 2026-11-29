import { StartVisitInput, VisitsQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseQuery } from '@/lib/http/route';
import { listVisits, startVisit } from '@/lib/services/visits';

export const GET = handle(async (req) => {
  const s = await guard('visit.view');
  return json(await listVisits(s, parseQuery(req, VisitsQuery)));
});

export const POST = handle(async (req) => {
  const s = await guard('queue.call');
  const input = await parseBody(req, StartVisitInput);
  return json(await startVisit(s, input), 201);
});
