import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { listWards } from '@/lib/services/wards';

export const GET = handle(async () => {
  const s = await guard('ward.view');
  return json(await listWards(s));
});
