import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { listServicePoints } from '@/lib/services/queues';

export const GET = handle(async () => {
  const s = await guard('queue.call');
  return json(await listServicePoints(s));
});
