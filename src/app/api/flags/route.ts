import { FlagsQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listFlags } from '@/lib/services/consistency';

export const GET = handle(async (req) => {
  const s = await guard('flag.view');
  return json(await listFlags(s, parseQuery(req, FlagsQuery)));
});
