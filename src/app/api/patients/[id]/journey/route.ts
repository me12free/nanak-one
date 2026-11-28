import { IdParams, JourneyQuery, VerifEntry } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams, parseQuery } from '@/lib/http/route';
import { getJourney } from '@/lib/services/journey';

const Query = JourneyQuery.extend({ entry: VerifEntry.optional() });

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('summary.view');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await getJourney(s, id, parseQuery(req, Query)));
});
