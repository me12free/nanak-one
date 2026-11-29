import { z } from 'zod';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { MonitoringFilters } from '@/lib/monitoring/model';
import { runInsights } from '@/lib/services/monitoring';

const Body = z.object({ filters: MonitoringFilters });

export const POST = handle(async (req) => {
  const s = await guard('monitoring.view');
  const body = await parseBody(req, Body, 4 * 1024);
  return json(await runInsights(s, body.filters));
});
