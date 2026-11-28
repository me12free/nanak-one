import { guard } from '@/lib/rbac';
import { handle, json } from '@/lib/http/route';
import { verifyAuditChain } from '@/lib/services/audit';

export const GET = handle(async () => {
  const s = await guard('audit.view');
  return json(await verifyAuditChain(s));
});
