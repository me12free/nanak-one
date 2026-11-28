import { AuditQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { listAudit } from '@/lib/services/audit';

export const GET = handle(async (req) => {
  const s = await guard('audit.view');
  return json(await listAudit(s, parseQuery(req, AuditQuery)));
});
