import { LinkQueueQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listLinkQueue } from '@/lib/services/links';

export const GET = handle(async (req) => {
  const s = await guard('link.decide');
  return json(await listLinkQueue(s, parseQuery(req, LinkQueueQuery)));
});
