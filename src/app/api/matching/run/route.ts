import { MatchingRunInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { runMatching } from '@/lib/services/links';

export const POST = handle(async (req) => {
  const s = await guard('link.suggest');
  const input = await parseBody(req, MatchingRunInput);
  return json(await runMatching(s, input));
});
