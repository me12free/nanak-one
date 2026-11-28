import { SuggestLinkInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { suggestLink } from '@/lib/services/links';

export const POST = handle(async (req) => {
  const s = await guard('link.suggest');
  const input = await parseBody(req, SuggestLinkInput);
  return json(await suggestLink(s, input), 201);
});
