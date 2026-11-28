import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { listFreeBeds } from '@/lib/services/patientFlow';

export const GET = handle(async () => {
  const s = await guard('admission.transfer');
  return json(await listFreeBeds(s));
});
