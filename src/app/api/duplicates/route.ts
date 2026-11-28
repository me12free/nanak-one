import { DuplicatesQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listDuplicates } from '@/lib/services/duplicates';

export const GET = handle(async (req) => {
  const s = await guard('duplicate.decide');
  return json(await listDuplicates(s, parseQuery(req, DuplicatesQuery)));
});
