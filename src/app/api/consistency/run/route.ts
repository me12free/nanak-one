import { ConsistencyRunInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { runConsistency } from '@/lib/services/consistency';

export const POST = handle(async (req) => {
  const s = await guard('flag.resolve');
  const input = await parseBody(req, ConsistencyRunInput);
  return json(await runConsistency(s, input));
});
