import { z } from 'zod';
import { IdParams, VerifEntry } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams, parseQuery } from '@/lib/http/route';
import { getPatientRecords } from '@/lib/services/records';

const Query = z.object({ entry: VerifEntry.optional() });

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('summary.view');
  const { id } = await parseParams(ctx.params, IdParams);
  const { entry } = parseQuery(req, Query);
  return json(await getPatientRecords(s, id, { entry }));
});
