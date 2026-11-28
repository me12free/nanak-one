import { z } from 'zod';
import { IdParams, VerifEntry } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams, parseQuery } from '@/lib/http/route';
import { getPatient } from '@/lib/services/patients';

const Query = z.object({ entry: VerifEntry.optional() });

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('patient.search');
  const { id } = await parseParams(ctx.params, IdParams);
  const { entry } = parseQuery(req, Query);
  return json(await getPatient(s, id, { entry }));
});
